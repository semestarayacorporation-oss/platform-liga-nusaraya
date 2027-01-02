import { requireTurnstile } from "../middleware/turnstile.js";

const EDGE_CACHE_HEADER = "public, max-age=60, s-maxage=300, stale-while-revalidate=600";
const PROVINCE_CODE_RE = /^[0-9]{2}$/;
const ALLOWED_ROLES = new Set([
  "warga",
  "pendidik",
  "profesional",
  "umkm",
  "korporasi",
  "komunitas",
  "pejabat_wilayah",
]);

// Daftar kunci sensitif/nominal yang wajib dibuang dari payload JSON publik (defense-in-depth).
const BLOCKED_PAYLOAD_KEY_RE =
  /(harga|nominal|biaya|tarif|fee|hpp|margin|saldo|dana|target_dana|uang|rupiah|price|amount|cost|email|phone|wa|whatsapp|nik|alamat_lengkap|koordinat|password|hash)/i;

function jsonCached(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": status === 200 ? EDGE_CACHE_HEADER : "no-store",
    },
  });
}

function jsonNoStore(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function parseProvinceCode(url) {
  const raw = url.searchParams.get("province_code");
  if (raw === null || raw.trim() === "") {
    return { value: null, error: null };
  }
  const trimmed = raw.trim();
  if (!PROVINCE_CODE_RE.test(trimmed)) {
    return {
      value: null,
      error: jsonNoStore(
        {
          ok: false,
          error: "invalid_province_code",
          message: "Parameter province_code harus 2 digit kode provinsi (mis. 31 atau 32).",
        },
        400
      ),
    };
  }
  return { value: trimmed, error: null };
}

function parseLimit(url, fallback = 30, max = 100) {
  const raw = Number(url.searchParams.get("limit"));
  if (!Number.isFinite(raw) || raw <= 0) {
    return fallback;
  }
  return Math.min(Math.floor(raw), max);
}

function sanitizePublicPayload(rawJson) {
  if (!rawJson || typeof rawJson !== "string") {
    return {};
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  const clean = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (BLOCKED_PAYLOAD_KEY_RE.test(key)) {
      continue;
    }
    if (typeof value === "string" && /\bRp\.?\s?\d/i.test(value)) {
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

/**
 * Lapisan 1: GET /api/public/stats?province_code=...
 * Peta Statistik Wilayah, 4 status publik, dan skor 8 aspek.
 * Wajib menghormati ambang privasi UU PDP (`memenuhi_ambang_privasi = 1`, min. 10 responden).
 */
async function handleStats(url, publicDb) {
  const { value: provinceCode, error } = parseProvinceCode(url);
  if (error) return error;

  const limit = parseLimit(url, 50, 100);
  const periode = (url.searchParams.get("periode") ?? "2027-01").trim();

  const summaryStmt = provinceCode
    ? publicDb
        .prepare(
          `SELECT status_publik, COUNT(*) AS total
           FROM regions
           WHERE status = 'active' AND province_code = ?
           GROUP BY status_publik`
        )
        .bind(provinceCode)
    : publicDb
        .prepare(
          `SELECT status_publik, COUNT(*) AS total
           FROM regions
           WHERE status = 'active'
           GROUP BY status_publik`
        );

  const scoresStmt = provinceCode
    ? publicDb
        .prepare(
          `SELECT
             rs.region_id,
             rs.province_code,
             r.nama AS region_nama,
             r.level AS region_level,
             r.kode_wilayah_resmi,
             r.status_publik,
             rs.periode,
             rs.skor_aspek_1,
             rs.skor_aspek_2,
             rs.skor_aspek_3,
             rs.skor_aspek_4,
             rs.skor_aspek_5,
             rs.skor_aspek_6,
             rs.skor_aspek_7,
             rs.skor_aspek_8,
             rs.indeks_keseimbangan,
             rs.score,
             rs.laju_pertumbuhan_7h,
             rs.jumlah_kontributor_aktif,
             rs.memenuhi_ambang_privasi,
             rs.status,
             rs.peringkat_nasional,
             rs.peringkat_provinsi,
             rs.computed_at
           FROM region_scores rs
           INNER JOIN regions r ON r.id = rs.region_id
           WHERE rs.province_code = ? AND rs.periode = ? AND r.status = 'active'
           ORDER BY rs.memenuhi_ambang_privasi DESC, rs.score DESC
           LIMIT ?`
        )
        .bind(provinceCode, periode, limit)
    : publicDb
        .prepare(
          `SELECT
             rs.region_id,
             rs.province_code,
             r.nama AS region_nama,
             r.level AS region_level,
             r.kode_wilayah_resmi,
             r.status_publik,
             rs.periode,
             rs.skor_aspek_1,
             rs.skor_aspek_2,
             rs.skor_aspek_3,
             rs.skor_aspek_4,
             rs.skor_aspek_5,
             rs.skor_aspek_6,
             rs.skor_aspek_7,
             rs.skor_aspek_8,
             rs.indeks_keseimbangan,
             rs.score,
             rs.laju_pertumbuhan_7h,
             rs.jumlah_kontributor_aktif,
             rs.memenuhi_ambang_privasi,
             rs.status,
             rs.peringkat_nasional,
             rs.peringkat_provinsi,
             rs.computed_at
           FROM region_scores rs
           INNER JOIN regions r ON r.id = rs.region_id
           WHERE rs.periode = ? AND r.status = 'active'
           ORDER BY rs.memenuhi_ambang_privasi DESC, rs.score DESC
           LIMIT ?`
        )
        .bind(periode, limit);

  const [summaryRes, scoresRes] = await publicDb.batch([summaryStmt, scoresStmt]);

  const statusCounts = {
    tertinggi: 0,
    mengejar: 0,
    aksi_persiapan: 0,
    terendah: 0,
    belum_lengkap: 0,
  };
  for (const row of summaryRes.results ?? []) {
    if (Object.hasOwn(statusCounts, row.status_publik)) {
      statusCounts[row.status_publik] = row.total;
    }
  }

  // Penegakan ambang anonimitas statistik UU PDP (minimal 10 responden aktif).
  const regions = (scoresRes.results ?? []).map((row) => {
    const meetsPrivacy = row.memenuhi_ambang_privasi === 1;
    return {
      region_id: row.region_id,
      province_code: row.province_code,
      region_nama: row.region_nama,
      region_level: row.region_level,
      kode_wilayah_resmi: row.kode_wilayah_resmi,
      periode: row.periode,
      memenuhi_ambang_privasi: meetsPrivacy,
      label_status: meetsPrivacy ? row.status : "belum_lengkap",
      jumlah_kontributor_aktif: row.jumlah_kontributor_aktif,
      indeks_keseimbangan: meetsPrivacy ? row.indeks_keseimbangan : null,
      score: meetsPrivacy ? row.score : null,
      laju_pertumbuhan_7h: meetsPrivacy ? row.laju_pertumbuhan_7h : null,
      peringkat_nasional: meetsPrivacy ? row.peringkat_nasional : null,
      peringkat_provinsi: meetsPrivacy ? row.peringkat_provinsi : null,
      skor_aspek: meetsPrivacy
        ? {
            ekonomi_kerja: row.skor_aspek_1,
            pendidikan_literasi: row.skor_aspek_2,
            kesehatan_vitalitas: row.skor_aspek_3,
            sosial_solidaritas: row.skor_aspek_4,
            infrastruktur_mobilitas: row.skor_aspek_5,
            lingkungan_ruang_hidup: row.skor_aspek_6,
            budaya_waktu_gaya_hidup: row.skor_aspek_7,
            legalitas_usaha_kepatuhan: row.skor_aspek_8,
          }
        : null,
      computed_at: row.computed_at,
    };
  });

  return jsonCached({
    ok: true,
    layer: "statistik_wilayah",
    scope: provinceCode ? "provinsi" : "nasional",
    province_code: provinceCode,
    periode,
    status_counts: statusCounts,
    data: regions,
  });
}

/**
 * Lapisan 2: GET /api/public/directory?province_code=...
 * Direktori Status & Peran opt-in (strictly non-PII, tanpa user_ref_id / hash kontak).
 */
async function handleDirectory(url, publicDb) {
  const { value: provinceCode, error } = parseProvinceCode(url);
  if (error) return error;

  const limit = parseLimit(url, 30, 100);
  const roleFilter = url.searchParams.get("kategori_peran")?.trim() ?? null;
  if (roleFilter && !ALLOWED_ROLES.has(roleFilter)) {
    return jsonNoStore({ ok: false, error: "invalid_kategori_peran" }, 400);
  }

  const levelParam = url.searchParams.get("level_validasi");
  const levelFilter =
    levelParam !== null && ["1", "2", "3"].includes(levelParam.trim())
      ? Number(levelParam.trim())
      : null;

  const conditions = ["ps.status = 'aktif'"];
  const binds = [];

  if (provinceCode) {
    conditions.push("ps.province_code = ?");
    binds.push(provinceCode);
  }
  if (roleFilter) {
    conditions.push("ps.kategori_peran = ?");
    binds.push(roleFilter);
  }
  if (levelFilter !== null) {
    conditions.push("ps.level_validasi = ?");
    binds.push(levelFilter);
  }
  binds.push(limit);

  const stmt = publicDb
    .prepare(
      `SELECT
         ps.id,
         ps.province_code,
         ps.region_id,
         r.nama AS region_nama,
         r.kode_wilayah_resmi,
         ps.kategori_peran,
         ps.nama_usaha_atau_profesi,
         ps.deskripsi_singkat,
         ps.tautan_portofolio,
         ps.level_validasi,
         ps.status_klaim,
         ps.is_featured,
         ps.score,
         ps.endorsement_count,
         ps.dispute_count,
         ps.verified_at,
         ps.updated_at
       FROM profiles_status ps
       INNER JOIN regions r ON r.id = ps.region_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY ps.is_featured DESC, ps.level_validasi DESC, ps.score DESC
       LIMIT ?`
    )
    .bind(...binds);

  const { results } = await stmt.all();

  return jsonCached({
    ok: true,
    layer: "direktori_status_peran",
    scope: provinceCode ? "provinsi" : "nasional",
    province_code: provinceCode,
    data: results ?? [],
  });
}

/**
 * Lapisan 3: GET /api/public/info?province_code=...
 * Media Info, Pendidikan Mikro, Agenda Warga & Polling Publik.
 */
async function handleInfo(url, publicDb) {
  const { value: provinceCode, error } = parseProvinceCode(url);
  if (error) return error;

  const limit = parseLimit(url, 30, 100);
  const aspekParam = Number(url.searchParams.get("aspek_id"));
  const aspekFilter =
    Number.isInteger(aspekParam) && aspekParam >= 1 && aspekParam <= 8 ? aspekParam : null;

  const conditions = [
    "c.status = 'aktif'",
    "c.tipe_konten IN ('edukasi', 'agenda', 'polling')",
  ];
  const binds = [];

  if (provinceCode) {
    conditions.push("c.province_code = ?");
    binds.push(provinceCode);
  }
  if (aspekFilter !== null) {
    conditions.push("c.aspek_id = ?");
    binds.push(aspekFilter);
  }
  binds.push(limit);

  const stmt = publicDb
    .prepare(
      `SELECT
         c.id,
         c.province_code,
         c.region_id,
         r.nama AS region_nama,
         c.aspek_id,
         c.tipe_konten,
         c.judul,
         c.payload_json,
         c.bukti_url,
         c.status_validasi,
         c.poin_akhir,
         c.score,
         c.created_at
       FROM contributions c
       INNER JOIN regions r ON r.id = c.region_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY c.score DESC, c.created_at DESC
       LIMIT ?`
    )
    .bind(...binds);

  const { results } = await stmt.all();

  const items = (results ?? []).map((row) => ({
    id: row.id,
    province_code: row.province_code,
    region_id: row.region_id,
    region_nama: row.region_nama,
    aspek_id: row.aspek_id,
    tipe_konten: row.tipe_konten,
    judul: row.judul,
    payload: sanitizePublicPayload(row.payload_json),
    bukti_url: row.bukti_url,
    status_validasi: row.status_validasi,
    poin_akhir: row.poin_akhir,
    score: row.score,
    created_at: row.created_at,
  }));

  return jsonCached({
    ok: true,
    layer: "media_info_pendidikan",
    scope: provinceCode ? "provinsi" : "nasional",
    province_code: provinceCode,
    data: items,
  });
}

/**
 * Lapisan 4: GET /api/public/market?province_code=...
 * Media Market Hiper-Lokal (bursa kebutuhan, fasilitas, sorotan usaha & misi Aksi Nusa non-nominal).
 * ATURAN KERAS: Nol nilai uang (tidak ada Rp, harga, target_dana, dana_terkumpul, fee, HPP).
 */
async function handleMarket(url, publicDb) {
  const { value: provinceCode, error } = parseProvinceCode(url);
  if (error) return error;

  const limit = parseLimit(url, 20, 50);

  const listingsStmt = provinceCode
    ? publicDb
        .prepare(
          `SELECT
             c.id,
             c.province_code,
             c.region_id,
             r.nama AS region_nama,
             c.aspek_id,
             c.tipe_konten,
             c.judul,
             c.payload_json,
             c.status_validasi,
             c.score,
             c.created_at
           FROM contributions c
           INNER JOIN regions r ON r.id = c.region_id
           WHERE c.status = 'aktif'
             AND c.tipe_konten IN ('bursa_kebutuhan', 'fasilitas')
             AND c.province_code = ?
           ORDER BY c.score DESC, c.created_at DESC
           LIMIT ?`
        )
        .bind(provinceCode, limit)
    : publicDb
        .prepare(
          `SELECT
             c.id,
             c.province_code,
             c.region_id,
             r.nama AS region_nama,
             c.aspek_id,
             c.tipe_konten,
             c.judul,
             c.payload_json,
             c.status_validasi,
             c.score,
             c.created_at
           FROM contributions c
           INNER JOIN regions r ON r.id = c.region_id
           WHERE c.status = 'aktif'
             AND c.tipe_konten IN ('bursa_kebutuhan', 'fasilitas')
           ORDER BY c.score DESC, c.created_at DESC
           LIMIT ?`
        )
        .bind(limit);

  const missionsStmt = provinceCode
    ? publicDb
        .prepare(
          `SELECT
             cc.id,
             cc.province_code,
             cc.region_id,
             r.nama AS region_nama,
             cc.slug,
             cc.judul_misi,
             cc.kategori_misi,
             cc.ringkasan_publik,
             cc.progres_persen,
             cc.sponsor_count,
             cc.deadline,
             cc.status
           FROM crowdfunding_campaigns cc
           INNER JOIN regions r ON r.id = cc.region_id
           WHERE cc.status IN ('aktif', 'tercapai')
             AND cc.province_code = ?
           ORDER BY cc.score DESC, cc.deadline ASC
           LIMIT ?`
        )
        .bind(provinceCode, limit)
    : publicDb
        .prepare(
          `SELECT
             cc.id,
             cc.province_code,
             cc.region_id,
             r.nama AS region_nama,
             cc.slug,
             cc.judul_misi,
             cc.kategori_misi,
             cc.ringkasan_publik,
             cc.progres_persen,
             cc.sponsor_count,
             cc.deadline,
             cc.status
           FROM crowdfunding_campaigns cc
           INNER JOIN regions r ON r.id = cc.region_id
           WHERE cc.status IN ('aktif', 'tercapai')
           ORDER BY cc.score DESC, cc.deadline ASC
           LIMIT ?`
        )
        .bind(limit);

  const [listingsRes, missionsRes] = await publicDb.batch([listingsStmt, missionsStmt]);

  const listings = (listingsRes.results ?? []).map((row) => ({
    id: row.id,
    province_code: row.province_code,
    region_id: row.region_id,
    region_nama: row.region_nama,
    aspek_id: row.aspek_id,
    tipe_konten: row.tipe_konten,
    judul: row.judul,
    payload: sanitizePublicPayload(row.payload_json),
    status_validasi: row.status_validasi,
    score: row.score,
    created_at: row.created_at,
  }));

  return jsonCached({
    ok: true,
    layer: "media_market_hiperlokal",
    scope: provinceCode ? "provinsi" : "nasional",
    province_code: provinceCode,
    bursa_kebutuhan: listings,
    aksi_nusa_misi: missionsRes.results ?? [],
  });
}

/**
 * Router /api/public/* — HANYA menerima binding `publicDb` (env.PUBLIC_DB)
 * dan konfigurasi Turnstile untuk aksi tulis publik.
 * Tidak pernah menerima env.PRIVATE_DB ataupun secret auth/ledger.
 */
export async function handlePublicRoutes(request, url, publicDb, turnstileEnv = {}) {
  if (!publicDb) {
    return jsonNoStore({ ok: false, error: "public_db_not_bound" }, 503);
  }

  if (request.method === "GET" && url.pathname === "/api/public/stats") {
    return handleStats(url, publicDb);
  }

  if (request.method === "GET" && url.pathname === "/api/public/directory") {
    return handleDirectory(url, publicDb);
  }

  if (request.method === "GET" && url.pathname === "/api/public/info") {
    return handleInfo(url, publicDb);
  }

  if (request.method === "GET" && url.pathname === "/api/public/market") {
    return handleMarket(url, publicDb);
  }

  if (request.method === "POST" && url.pathname === "/api/public/contributions") {
    const turnstileRejection = await requireTurnstile(request, turnstileEnv);
    if (turnstileRejection) {
      return turnstileRejection;
    }

    return jsonNoStore(
      {
        ok: false,
        error: "not_implemented",
        message: "Aksi tulis kontribusi publik terlindungi Turnstile; logika insert dijadwalkan pada tahap berikutnya.",
      },
      501
    );
  }

  return jsonNoStore({ ok: false, error: "not_found" }, 404);
}
