import { requireAdminAuth } from "../middleware/auth.js";

const VALID_SUMBER_TIPE = new Set([
  "crowdfunding",
  "verifikasi_lvl3",
  "iklan",
  "b2b_project",
  "sponsor_wilayah",
]);
const VALID_LEDGER_PAY = new Set(["pending", "lunas", "refund", "gagal"]);
const VALID_LEDGER_STATUS = new Set(["pending", "posted", "reversed"]);
const VALID_ORDER_VERIF = new Set(["submitted", "in_review", "approved", "rejected"]);
const VALID_ORDER_PAY = new Set(["pending", "paid", "failed", "refunded"]);
const VALID_ORDER_STATUS = new Set(["open", "paid", "in_progress", "completed", "cancelled", "refunded"]);
const VALID_PAYOUT_STATUS = new Set([
  "pending_verifikasi",
  "available",
  "requested",
  "processing",
  "paid",
  "rejected",
]);

function jsonNoStore(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/**
 * Hitung pembagian "4 Kantong" secara server-side dari net_margin:
 * Founder 40% | Pool Agen 30% | Kas Wilayah 20% | Cadangan Pajak/Risiko 10%
 */
function calculateFourPockets(grossAmount, hppVendor) {
  const netMargin = grossAmount - hppVendor;
  const founder = Math.round(netMargin * 0.4);
  const agentPool = Math.round(netMargin * 0.3);
  const regionFund = Math.round(netMargin * 0.2);
  // Pastikan total split selalu persis sama dengan netMargin (tanpa selisih pembulatan).
  const taxReserve = netMargin - founder - agentPool - regionFund;
  return { netMargin, founder, agentPool, regionFund, taxReserve };
}

/**
 * GET /api/admin/overview
 */
async function handleOverview(env, user) {
  const [users, sessions, orders, ledgerCount, payouts, totals] = await env.PRIVATE_DB.batch([
    env.PRIVATE_DB.prepare("SELECT COUNT(*) AS count FROM users"),
    env.PRIVATE_DB.prepare("SELECT COUNT(*) AS count FROM sessions WHERE status = 'active'"),
    env.PRIVATE_DB.prepare("SELECT COUNT(*) AS count FROM verifications_orders"),
    env.PRIVATE_DB.prepare("SELECT COUNT(*) AS count FROM financial_ledger"),
    env.PRIVATE_DB.prepare("SELECT COUNT(*) AS count FROM agent_wallets_payouts"),
    env.PRIVATE_DB.prepare(
      `SELECT
         COALESCE(SUM(gross_amount), 0) AS total_gross,
         COALESCE(SUM(hpp_vendor_internal), 0) AS total_hpp,
         COALESCE(SUM(net_margin), 0) AS total_net_margin,
         COALESCE(SUM(split_founder), 0) AS total_founder,
         COALESCE(SUM(split_agent_pool), 0) AS total_agent_pool,
         COALESCE(SUM(split_region_fund), 0) AS total_region_fund,
         COALESCE(SUM(split_tax_reserve), 0) AS total_tax_reserve
       FROM financial_ledger
       WHERE status = 'posted'`
    ),
  ]);

  return jsonNoStore({
    ok: true,
    actor: user.id,
    role: user.role,
    counts: {
      users: users.results?.[0]?.count ?? 0,
      active_sessions: sessions.results?.[0]?.count ?? 0,
      verifications_orders: orders.results?.[0]?.count ?? 0,
      financial_ledger: ledgerCount.results?.[0]?.count ?? 0,
      agent_wallets_payouts: payouts.results?.[0]?.count ?? 0,
    },
    ledger_totals: totals.results?.[0] ?? {
      total_gross: 0,
      total_hpp: 0,
      total_net_margin: 0,
      total_founder: 0,
      total_agent_pool: 0,
      total_region_fund: 0,
      total_tax_reserve: 0,
    },
  });
}

/**
 * GET /api/admin/ledger
 */
async function handleGetLedger(env) {
  const { results } = await env.PRIVATE_DB.prepare(
    `SELECT
       id, entry_ref, order_id, user_id, province_code, region_id, sumber_tipe,
       gross_amount, hpp_vendor_internal, net_margin,
       split_founder, split_agent_pool, split_region_fund, split_tax_reserve,
       currency, status_pembayaran, status, deskripsi, created_at
     FROM financial_ledger
     ORDER BY created_at DESC
     LIMIT 100`
  ).all();

  return jsonNoStore({ ok: true, entries: results ?? [] });
}

/**
 * POST /api/admin/ledger — tambah entri buku kas & split 4 kantong otomatis.
 */
async function handleCreateLedger(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ ok: false, error: "invalid_json" }, 400);
  }

  const sumberTipe = String(body?.sumber_tipe ?? "").trim();
  const grossAmount = Math.round(Number(body?.gross_amount ?? 0));
  const hppVendor = Math.round(Number(body?.hpp_vendor_internal ?? 0));
  const provinceCode = body?.province_code ? String(body.province_code).trim() : null;
  const regionId = body?.region_id ? String(body.region_id).trim() : null;
  const orderId = body?.order_id ? String(body.order_id).trim() : null;
  const statusPembayaran = String(body?.status_pembayaran ?? "lunas").trim();
  const status = String(body?.status ?? "posted").trim();
  const deskripsi = String(body?.deskripsi ?? "").trim().slice(0, 240);

  if (!VALID_SUMBER_TIPE.has(sumberTipe)) {
    return jsonNoStore({ ok: false, error: "invalid_sumber_tipe", message: "Sumber tipe tidak valid." }, 400);
  }
  if (!Number.isFinite(grossAmount) || grossAmount < 0 || !Number.isFinite(hppVendor) || hppVendor < 0) {
    return jsonNoStore({ ok: false, error: "invalid_amount", message: "Nominal gross dan HPP harus >= 0." }, 400);
  }
  if (!VALID_LEDGER_PAY.has(statusPembayaran) || !VALID_LEDGER_STATUS.has(status)) {
    return jsonNoStore({ ok: false, error: "invalid_status" }, 400);
  }

  const { netMargin, founder, agentPool, regionFund, taxReserve } = calculateFourPockets(grossAmount, hppVendor);
  const id = `ldg-${crypto.randomUUID().slice(0, 8)}`;
  const entryRef = `NR-LDG-${new Date().getUTCFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

  await env.PRIVATE_DB.prepare(
    `INSERT INTO financial_ledger
       (id, entry_ref, order_id, province_code, region_id, sumber_tipe, gross_amount, hpp_vendor_internal, net_margin, split_founder, split_agent_pool, split_region_fund, split_tax_reserve, currency, status_pembayaran, status, deskripsi)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IDR', ?, ?, ?)`
  )
    .bind(
      id,
      entryRef,
      orderId,
      provinceCode,
      regionId,
      sumberTipe,
      grossAmount,
      hppVendor,
      netMargin,
      founder,
      agentPool,
      regionFund,
      taxReserve,
      statusPembayaran,
      status,
      deskripsi || null
    )
    .run();

  return jsonNoStore(
    {
      ok: true,
      message: "Entri buku kas & pembagian 4 kantong berhasil disimpan.",
      entry: {
        id,
        entry_ref: entryRef,
        sumber_tipe: sumberTipe,
        gross_amount: grossAmount,
        hpp_vendor_internal: hppVendor,
        net_margin: netMargin,
        split_founder: founder,
        split_agent_pool: agentPool,
        split_region_fund: regionFund,
        split_tax_reserve: taxReserve,
      },
    },
    201
  );
}

/**
 * GET /api/admin/orders — daftar order verifikasi Level 3 & order layanan B2B.
 */
async function handleGetOrders(env) {
  const { results } = await env.PRIVATE_DB.prepare(
    `SELECT
       o.id, o.reference_code, o.user_id, u.nama AS user_nama,
       o.profile_id, o.province_code, o.region_id, o.paket_layanan,
       o.status_pembayaran, o.status_verifikasi, o.status,
       o.reviewer_id, o.catatan_internal_admin, o.created_at, o.updated_at
     FROM verifications_orders o
     LEFT JOIN users u ON u.id = o.user_id
     ORDER BY o.created_at DESC
     LIMIT 100`
  ).all();

  return jsonNoStore({ ok: true, orders: results ?? [] });
}

/**
 * PATCH /api/admin/orders/:id — perbarui status verifikasi Level 3 / order B2B.
 */
async function handleUpdateOrder(orderId, request, env, adminUser) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ ok: false, error: "invalid_json" }, 400);
  }

  const existing = await env.PRIVATE_DB.prepare(
    `SELECT id, user_id, profile_id, paket_layanan, status_pembayaran, status_verifikasi, status
     FROM verifications_orders WHERE id = ? LIMIT 1`
  )
    .bind(orderId)
    .first();

  if (!existing) {
    return jsonNoStore({ ok: false, error: "order_not_found" }, 404);
  }

  const nextVerif = body?.status_verifikasi ? String(body.status_verifikasi).trim() : existing.status_verifikasi;
  const nextPay = body?.status_pembayaran ? String(body.status_pembayaran).trim() : existing.status_pembayaran;
  const nextStatus = body?.status ? String(body.status).trim() : existing.status;
  const note = body?.catatan_internal_admin !== undefined ? String(body.catatan_internal_admin).trim().slice(0, 300) : null;

  if (!VALID_ORDER_VERIF.has(nextVerif) || !VALID_ORDER_PAY.has(nextPay) || !VALID_ORDER_STATUS.has(nextStatus)) {
    return jsonNoStore({ ok: false, error: "invalid_status_transition" }, 400);
  }

  const nowIso = new Date().toISOString();
  await env.PRIVATE_DB.prepare(
    `UPDATE verifications_orders
     SET status_verifikasi = ?, status_pembayaran = ?, status = ?,
         reviewer_id = ?, catatan_internal_admin = COALESCE(?, catatan_internal_admin), updated_at = ?
     WHERE id = ?`
  )
    .bind(nextVerif, nextPay, nextStatus, adminUser.id, note, nowIso, orderId)
    .run();

  // Bila Verifikasi Level 3 disetujui, otomatis naikkan level_validasi user & profil opt-in.
  if (existing.paket_layanan === "verifikasi_lvl3" && nextVerif === "approved") {
    await env.PRIVATE_DB.prepare(
      `UPDATE users SET level_validasi = 3, updated_at = ? WHERE id = ?`
    )
      .bind(nowIso, existing.user_id)
      .run();

    if (existing.profile_id && env.PUBLIC_DB) {
      await env.PUBLIC_DB.prepare(
        `UPDATE profiles_status SET level_validasi = 3, verified_at = ?, updated_at = ? WHERE id = ?`
      )
        .bind(nowIso, nowIso, existing.profile_id)
        .run();
    }
  }

  return jsonNoStore({
    ok: true,
    message: "Status order berhasil diperbarui.",
    order_id: orderId,
    status_verifikasi: nextVerif,
    status_pembayaran: nextPay,
    status: nextStatus,
  });
}

/**
 * GET /api/admin/payouts — daftar payout agen (tanpa destination_hash mentah).
 */
async function handleGetPayouts(env) {
  const { results } = await env.PRIVATE_DB.prepare(
    `SELECT
       a.id, a.reference_code, a.agent_user_id, u.nama AS agent_nama,
       a.ledger_id, a.province_code, a.region_id, a.jenis_fee,
       a.multiplier, a.nominal, a.currency, a.status, a.tgl_cair, a.created_at
     FROM agent_wallets_payouts a
     LEFT JOIN users u ON u.id = a.agent_user_id
     ORDER BY a.created_at DESC
     LIMIT 100`
  ).all();

  return jsonNoStore({ ok: true, payouts: results ?? [] });
}

/**
 * PATCH /api/admin/payouts/:id
 */
async function handleUpdatePayout(payoutId, request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ ok: false, error: "invalid_json" }, 400);
  }

  const nextStatus = String(body?.status ?? "").trim();
  if (!VALID_PAYOUT_STATUS.has(nextStatus)) {
    return jsonNoStore({ ok: false, error: "invalid_payout_status" }, 400);
  }

  const nowIso = new Date().toISOString();
  const tglCair = nextStatus === "paid" ? nowIso : null;

  const result = await env.PRIVATE_DB.prepare(
    `UPDATE agent_wallets_payouts
     SET status = ?, tgl_cair = COALESCE(?, tgl_cair), updated_at = ?
     WHERE id = ?`
  )
    .bind(nextStatus, tglCair, nowIso, payoutId)
    .run();

  if (!result.meta?.changes) {
    return jsonNoStore({ ok: false, error: "payout_not_found" }, 404);
  }

  return jsonNoStore({ ok: true, message: "Status payout diperbarui.", payout_id: payoutId, status: nextStatus });
}

/**
 * Router /api/admin/* — WAJIB role `admin` (sesi revocable PRIVATE_DB).
 */
export async function handleAdminRoutes(request, url, env) {
  if (!env.PRIVATE_DB) {
    return jsonNoStore({ ok: false, error: "private_db_not_bound" }, 503);
  }

  const auth = await requireAdminAuth(request, env);
  if (!auth.ok) {
    return auth.response;
  }

  if (request.method === "GET" && url.pathname === "/api/admin/overview") {
    return handleOverview(env, auth.user);
  }
  if (request.method === "GET" && url.pathname === "/api/admin/ledger") {
    return handleGetLedger(env);
  }
  if (request.method === "POST" && url.pathname === "/api/admin/ledger") {
    return handleCreateLedger(request, env);
  }
  if (request.method === "GET" && url.pathname === "/api/admin/orders") {
    return handleGetOrders(env);
  }
  const orderMatch = /^\/api\/admin\/orders\/([^/]+)$/.exec(url.pathname);
  if (request.method === "PATCH" && orderMatch) {
    return handleUpdateOrder(decodeURIComponent(orderMatch[1]), request, env, auth.user);
  }
  if (request.method === "GET" && url.pathname === "/api/admin/payouts") {
    return handleGetPayouts(env);
  }
  const payoutMatch = /^\/api\/admin\/payouts\/([^/]+)$/.exec(url.pathname);
  if (request.method === "PATCH" && payoutMatch) {
    return handleUpdatePayout(decodeURIComponent(payoutMatch[1]), request, env);
  }

  return jsonNoStore({ ok: false, error: "not_found" }, 404);
}