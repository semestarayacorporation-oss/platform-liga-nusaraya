import { requireAuth } from "../middleware/auth.js";

const PROVINCE_CODE_RE = /^[0-9]{2}$/;
const ALLOWED_PROFILE_ROLES = new Set([
  "warga",
  "pendidik",
  "profesional",
  "umkm",
  "korporasi",
  "komunitas",
  "pejabat_wilayah",
]);
const ALLOWED_CONTRIB_TYPES = new Set([
  "polling",
  "fasilitas",
  "edukasi",
  "harga_lokal",
  "bursa_kebutuhan",
  "agenda",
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

function safeJsonPayload(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return "{}";
  }
  return JSON.stringify(input).slice(0, 2000);
}

/**
 * GET /api/dashboard/overview
 * Ringkasan profil opt-in, kontribusi, order verifikasi, dan (khusus agen/admin) saldo fee.
 */
async function handleOverview(env, user) {
  const [profilesRes, contribRes, ordersRes] = await Promise.all([
    env.PUBLIC_DB.prepare(
      `SELECT id, province_code, region_id, kategori_peran, nama_usaha_atau_profesi, level_validasi, status_klaim, score, endorsement_count, dispute_count
       FROM profiles_status
       WHERE user_ref_id = ?
       ORDER BY updated_at DESC
       LIMIT 10`
    )
      .bind(user.id)
      .all(),
    env.PUBLIC_DB.prepare(
      `SELECT id, province_code, region_id, aspek_id, tipe_konten, judul, status_validasi, poin_akhir, created_at
       FROM contributions
       WHERE user_ref_id = ?
       ORDER BY created_at DESC
       LIMIT 15`
    )
      .bind(user.id)
      .all(),
    env.PRIVATE_DB.prepare(
      `SELECT id, reference_code, paket_layanan, status_pembayaran, status_verifikasi, status, created_at
       FROM verifications_orders
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 10`
    )
      .bind(user.id)
      .all(),
  ]);

  let agentWalletSummary = null;
  if (user.role === "agen" || user.role === "admin") {
    const stmt =
      user.role === "admin"
        ? env.PRIVATE_DB.prepare(
            `SELECT status, COUNT(*) AS jumlah_baris, COALESCE(SUM(nominal), 0) AS total_nominal
             FROM agent_wallets_payouts
             GROUP BY status`
          )
        : env.PRIVATE_DB.prepare(
            `SELECT status, COUNT(*) AS jumlah_baris, COALESCE(SUM(nominal), 0) AS total_nominal
             FROM agent_wallets_payouts
             WHERE agent_user_id = ?
             GROUP BY status`
          ).bind(user.id);
    const res = await stmt.all();
    agentWalletSummary = res.results ?? [];
  }

  return jsonNoStore({
    ok: true,
    user,
    profiles: profilesRes.results ?? [],
    contributions: contribRes.results ?? [],
    verifications_orders: ordersRes.results ?? [],
    agent_wallet_summary: agentWalletSummary,
  });
}

/**
 * POST /api/dashboard/claim-rw
 * Klaim RW / buat profil status opt-in (non-PII) di PUBLIC_DB.
 */
async function handleClaimRw(request, env, user) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ ok: false, error: "invalid_json" }, 400);
  }

  const provinceCode = String(body?.province_code ?? user.provinceCode ?? "").trim();
  const regionId = String(body?.region_id ?? "").trim();
  const kategoriPeran = String(body?.kategori_peran ?? "warga").trim();
  const namaUsaha = String(body?.nama_usaha_atau_profesi ?? "").trim();
  const deskripsi = String(body?.deskripsi_singkat ?? "").trim().slice(0, 280);
  const tautan = body?.tautan_portofolio ? String(body.tautan_portofolio).trim().slice(0, 200) : null;

  if (!PROVINCE_CODE_RE.test(provinceCode) || !regionId) {
    return jsonNoStore({ ok: false, error: "invalid_region", message: "Provinsi dan wilayah RW wajib dipilih." }, 400);
  }
  if (!ALLOWED_PROFILE_ROLES.has(kategoriPeran)) {
    return jsonNoStore({ ok: false, error: "invalid_role", message: "Kategori peran tidak valid." }, 400);
  }
  if (namaUsaha.length < 3 || namaUsaha.length > 100) {
    return jsonNoStore({ ok: false, error: "invalid_title", message: "Nama profil/usaha wajib 3–100 karakter." }, 400);
  }

  const regionRow = await env.PUBLIC_DB.prepare(
    `SELECT id, province_code FROM regions WHERE id = ? AND status = 'active' LIMIT 1`
  )
    .bind(regionId)
    .first();

  if (!regionRow) {
    return jsonNoStore({ ok: false, error: "region_not_found", message: "Kode wilayah tidak ditemukan di PUBLIC_DB." }, 404);
  }

  const profileId = `prf-${crypto.randomUUID().slice(0, 8)}`;
  await env.PUBLIC_DB.prepare(
    `INSERT INTO profiles_status
       (id, user_ref_id, province_code, region_id, kategori_peran, nama_usaha_atau_profesi, deskripsi_singkat, tautan_portofolio, level_validasi, status_klaim, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', 'aktif')`
  )
    .bind(
      profileId,
      user.id,
      regionRow.province_code,
      regionRow.id,
      kategoriPeran,
      namaUsaha,
      deskripsi || null,
      tautan,
      user.levelValidasi || 1
    )
    .run();

  return jsonNoStore(
    {
      ok: true,
      message: "Klaim RW & profil status berhasil disimpan.",
      profile: {
        id: profileId,
        province_code: regionRow.province_code,
        region_id: regionRow.id,
        kategori_peran: kategoriPeran,
        nama_usaha_atau_profesi: namaUsaha,
        level_validasi: user.levelValidasi || 1,
      },
    },
    201
  );
}

/**
 * POST /api/dashboard/contributions
 * Kirim Polling, Fasilitas, Edukasi, Bursa Kebutuhan, atau Agenda.
 */
async function handleCreateContribution(request, env, user) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ ok: false, error: "invalid_json" }, 400);
  }

  const regionId = String(body?.region_id ?? "").trim();
  const aspekId = Number(body?.aspek_id ?? 1);
  const tipeKonten = String(body?.tipe_konten ?? "polling").trim();
  const judul = String(body?.judul ?? "").trim();
  const payloadJson = safeJsonPayload(body?.payload);
  const buktiUrl = body?.bukti_url ? String(body.bukti_url).trim().slice(0, 240) : null;

  if (!regionId) {
    return jsonNoStore({ ok: false, error: "invalid_region", message: "Wilayah wajib dipilih." }, 400);
  }
  if (!Number.isInteger(aspekId) || aspekId < 1 || aspekId > 8) {
    return jsonNoStore({ ok: false, error: "invalid_aspek", message: "Aspek harus 1–8." }, 400);
  }
  if (!ALLOWED_CONTRIB_TYPES.has(tipeKonten)) {
    return jsonNoStore({ ok: false, error: "invalid_type", message: "Tipe konten tidak valid." }, 400);
  }
  if (judul.length < 5 || judul.length > 140) {
    return jsonNoStore({ ok: false, error: "invalid_title", message: "Judul wajib 5–140 karakter." }, 400);
  }

  const regionRow = await env.PUBLIC_DB.prepare(
    `SELECT id, province_code FROM regions WHERE id = ? AND status = 'active' LIMIT 1`
  )
    .bind(regionId)
    .first();

  if (!regionRow) {
    return jsonNoStore({ ok: false, error: "region_not_found", message: "Wilayah tidak ditemukan." }, 404);
  }

  const id = `ctr-${crypto.randomUUID().slice(0, 8)}`;
  await env.PUBLIC_DB.prepare(
    `INSERT INTO contributions
       (id, user_ref_id, province_code, region_id, aspek_id, tipe_konten, judul, payload_json, bukti_url, status_validasi, status, poin_akhir, score)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'aktif', 0, 50)`
  )
    .bind(id, user.id, regionRow.province_code, regionRow.id, aspekId, tipeKonten, judul, payloadJson, buktiUrl)
    .run();

  return jsonNoStore(
    {
      ok: true,
      message: "Kontribusi berhasil dikirim dan menunggu validasi sosial.",
      contribution: { id, region_id: regionRow.id, tipe_konten: tipeKonten, judul, status_validasi: "pending" },
    },
    201
  );
}

/**
 * POST /api/dashboard/endorsements
 * Dukungan atau sanggahan (Challenge Window 7 hari).
 */
async function handleEndorsement(request, env, user) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ ok: false, error: "invalid_json" }, 400);
  }

  const targetType = String(body?.target_type ?? "profile").trim();
  const targetId = String(body?.target_id ?? "").trim();
  const regionId = String(body?.region_id ?? "").trim();
  const tipe = String(body?.tipe ?? "dukungan").trim();
  const alasanKode = String(body?.alasan_kode ?? "sesama_wilayah").trim().slice(0, 60);
  const catatan = String(body?.catatan_publik ?? "").trim().slice(0, 280);

  if (!["profile", "contribution", "campaign"].includes(targetType)) {
    return jsonNoStore({ ok: false, error: "invalid_target_type" }, 400);
  }
  if (!["dukungan", "sanggahan"].includes(tipe)) {
    return jsonNoStore({ ok: false, error: "invalid_vote_type" }, 400);
  }
  if (!targetId || !regionId) {
    return jsonNoStore({ ok: false, error: "missing_target", message: "Target dan wilayah wajib diisi." }, 400);
  }

  const regionRow = await env.PUBLIC_DB.prepare(
    `SELECT id, province_code FROM regions WHERE id = ? LIMIT 1`
  )
    .bind(regionId)
    .first();

  if (!regionRow) {
    return jsonNoStore({ ok: false, error: "region_not_found" }, 404);
  }

  const id = `end-${crypto.randomUUID().slice(0, 8)}`;
  const challengeDeadline =
    tipe === "sanggahan"
      ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
      : null;
  const targetProfileId = targetType === "profile" ? targetId : null;
  const bobot = user.levelValidasi >= 3 ? 1.0 : user.levelValidasi === 2 ? 0.6 : 0.3;

  try {
    await env.PUBLIC_DB.prepare(
      `INSERT INTO endorsements_disputes
         (id, province_code, region_id, target_type, target_profile_id, target_id, voter_ref_id, tipe, bobot_suara, alasan_kode, catatan_publik, status, challenge_deadline)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'terbuka', ?)`
    )
      .bind(
        id,
        regionRow.province_code,
        regionRow.id,
        targetType,
        targetProfileId,
        targetId,
        user.id,
        tipe,
        bobot,
        alasanKode,
        catatan || null,
        challengeDeadline
      )
      .run();
  } catch {
    return jsonNoStore(
      { ok: false, error: "duplicate_vote", message: "Anda sudah pernah mengirim dukungan/sanggahan pada target ini." },
      409
    );
  }

  return jsonNoStore(
    {
      ok: true,
      message: tipe === "sanggahan" ? "Sanggahan tercatat (Challenge Window 7 hari)." : "Dukungan berhasil dicatat.",
      endorsement: { id, target_type: targetType, target_id: targetId, tipe, bobot_suara: bobot, challenge_deadline: challengeDeadline },
    },
    201
  );
}

/**
 * POST /api/dashboard/verifications
 * Pengajuan order Verifikasi Resmi Level 3 ke PRIVATE_DB.verifications_orders.
 */
async function handleRequestVerification(request, env, user) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ ok: false, error: "invalid_json" }, 400);
  }

  const profileId = body?.profile_id ? String(body.profile_id).trim() : null;
  const regionId = body?.region_id ? String(body.region_id).trim() : user.regionIdRw;
  const provinceCode = String(body?.province_code ?? user.provinceCode ?? "31").trim();

  const orderId = `ord-${crypto.randomUUID().slice(0, 8)}`;
  const refCode = `NR-ORD-${new Date().getUTCFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

  await env.PRIVATE_DB.prepare(
    `INSERT INTO verifications_orders
       (id, reference_code, user_id, profile_id, province_code, region_id, paket_layanan, status_pembayaran, status_verifikasi, status)
     VALUES (?, ?, ?, ?, ?, ?, 'verifikasi_lvl3', 'pending', 'submitted', 'open')`
  )
    .bind(orderId, refCode, user.id, profileId, provinceCode, regionId || null)
    .run();

  return jsonNoStore(
    {
      ok: true,
      message: "Pengajuan Verifikasi Level 3 berhasil dibuat.",
      order: { id: orderId, reference_code: refCode, paket_layanan: "verifikasi_lvl3", status_verifikasi: "submitted" },
    },
    201
  );
}

/**
 * GET /api/dashboard/agent-wallet
 * KHUSUS role `agen` dan `admin` (RBAC ketat). Tanpa destination_hash mentah.
 */
async function handleAgentWallet(env, user) {
  const isAdmin = user.role === "admin";
  const rowsStmt = isAdmin
    ? env.PRIVATE_DB.prepare(
        `SELECT id, reference_code, agent_user_id, province_code, region_id, jenis_fee, multiplier, nominal, currency, status, tgl_cair, created_at
         FROM agent_wallets_payouts
         ORDER BY created_at DESC
         LIMIT 50`
      )
    : env.PRIVATE_DB.prepare(
        `SELECT id, reference_code, province_code, region_id, jenis_fee, multiplier, nominal, currency, status, tgl_cair, created_at
         FROM agent_wallets_payouts
         WHERE agent_user_id = ?
         ORDER BY created_at DESC
         LIMIT 50`
      ).bind(user.id);

  const summaryStmt = isAdmin
    ? env.PRIVATE_DB.prepare(
        `SELECT status, COALESCE(SUM(nominal), 0) AS total_nominal, COUNT(*) AS count
         FROM agent_wallets_payouts
         GROUP BY status`
      )
    : env.PRIVATE_DB.prepare(
        `SELECT status, COALESCE(SUM(nominal), 0) AS total_nominal, COUNT(*) AS count
         FROM agent_wallets_payouts
         WHERE agent_user_id = ?
         GROUP BY status`
      ).bind(user.id);

  const [rowsRes, summaryRes] = await env.PRIVATE_DB.batch([rowsStmt, summaryStmt]);

  return jsonNoStore({
    ok: true,
    role: user.role,
    summary: summaryRes.results ?? [],
    entries: rowsRes.results ?? [],
  });
}

export async function handleDashboardRoutes(request, url, env) {
  if (!env.PRIVATE_DB || !env.PUBLIC_DB) {
    return jsonNoStore({ ok: false, error: "db_not_bound" }, 503);
  }

  // RBAC khusus Dompet Fee Agen
  if (request.method === "GET" && url.pathname === "/api/dashboard/agent-wallet") {
    const auth = await requireAuth(request, env, ["agen", "admin"]);
    if (!auth.ok) return auth.response;
    return handleAgentWallet(env, auth.user);
  }

  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;

  if (request.method === "GET" && url.pathname === "/api/dashboard/overview") {
    return handleOverview(env, auth.user);
  }
  if (request.method === "POST" && url.pathname === "/api/dashboard/claim-rw") {
    return handleClaimRw(request, env, auth.user);
  }
  if (request.method === "POST" && url.pathname === "/api/dashboard/contributions") {
    return handleCreateContribution(request, env, auth.user);
  }
  if (request.method === "POST" && url.pathname === "/api/dashboard/endorsements") {
    return handleEndorsement(request, env, auth.user);
  }
  if (request.method === "POST" && url.pathname === "/api/dashboard/verifications") {
    return handleRequestVerification(request, env, auth.user);
  }

  return jsonNoStore({ ok: false, error: "not_found" }, 404);
}