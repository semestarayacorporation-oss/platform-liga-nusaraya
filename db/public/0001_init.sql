-- ============================================================================
-- NusaRaya (nusaraya.id) — PUBLIC_DB (liga_public_db)
-- Tahap 1 Schema Awal: 0001_init.sql
--
-- ATURAN GLOBAL:
-- 1. Database ini HANYA berisi data publik agregat/non-PII.
--    DILARANG menyimpan email, nomor WA, NIK, koordinat rumah spesifik,
--    password hash, HPP vendor, fee agen, atau buku kas internal di sini.
-- 2. Nilai uang pada crowdfunding_campaigns TIDAK BOLEH ditampilkan
--    di Landing Page publik (/). Hanya tampilkan persentase/status misi
--    jika diperlukan; nominal lengkap khusus Dashboard RBAC.
-- 3. Patuhi Ambang Anonimitas Statistik UU PDP (minimal 10 responden aktif)
--    melalui kolom `memenuhi_ambang_privasi` pada `region_scores`.
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Hirarki Wilayah Resmi & Dynamic Slot RW
CREATE TABLE IF NOT EXISTS regions (
  id TEXT PRIMARY KEY,
  province_code TEXT NOT NULL,
  parent_id TEXT,
  level TEXT NOT NULL CHECK (level IN ('provinsi', 'kota', 'kecamatan', 'kelurahan', 'rw')),
  kode_wilayah_resmi TEXT NOT NULL UNIQUE,
  nama TEXT NOT NULL,
  slug TEXT NOT NULL,
  is_dynamic_rw INTEGER NOT NULL DEFAULT 0 CHECK (is_dynamic_rw IN (0, 1)),
  status_publik TEXT NOT NULL DEFAULT 'belum_lengkap'
    CHECK (status_publik IN ('tertinggi', 'mengejar', 'aksi_persiapan', 'terendah', 'belum_lengkap')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive')),
  score REAL NOT NULL DEFAULT 0 CHECK (score >= 0 AND score <= 100),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (parent_id) REFERENCES regions (id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_regions_province_code ON regions (province_code);
CREATE INDEX IF NOT EXISTS idx_regions_parent_id ON regions (parent_id);
CREATE INDEX IF NOT EXISTS idx_regions_status ON regions (status);
CREATE INDEX IF NOT EXISTS idx_regions_status_publik ON regions (status_publik);
CREATE INDEX IF NOT EXISTS idx_regions_score ON regions (score DESC);
CREATE INDEX IF NOT EXISTS idx_regions_province_level_score
  ON regions (province_code, level, score DESC);

-- 2. Direktori Status & Peran (Tanpa PII — tautan opak ke PRIVATE_DB.users.id)
CREATE TABLE IF NOT EXISTS profiles_status (
  id TEXT PRIMARY KEY,
  user_ref_id TEXT NOT NULL,
  province_code TEXT NOT NULL,
  region_id TEXT NOT NULL,
  kategori_peran TEXT NOT NULL CHECK (
    kategori_peran IN (
      'warga',
      'pendidik',
      'profesional',
      'umkm',
      'korporasi',
      'komunitas',
      'pejabat_wilayah'
    )
  ),
  nama_usaha_atau_profesi TEXT NOT NULL,
  deskripsi_singkat TEXT,
  tautan_portofolio TEXT,
  level_validasi INTEGER NOT NULL DEFAULT 1 CHECK (level_validasi IN (1, 2, 3)),
  status_klaim TEXT NOT NULL DEFAULT 'aktif'
    CHECK (status_klaim IN ('aktif', 'sengketa', 'ditangguhkan')),
  status TEXT NOT NULL DEFAULT 'aktif'
    CHECK (status IN ('aktif', 'pending', 'sengketa', 'nonaktif')),
  is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
  score REAL NOT NULL DEFAULT 0 CHECK (score >= 0),
  endorsement_count INTEGER NOT NULL DEFAULT 0 CHECK (endorsement_count >= 0),
  dispute_count INTEGER NOT NULL DEFAULT 0 CHECK (dispute_count >= 0),
  verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (region_id) REFERENCES regions (id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_profiles_status_province_code ON profiles_status (province_code);
CREATE INDEX IF NOT EXISTS idx_profiles_status_region_id ON profiles_status (region_id);
CREATE INDEX IF NOT EXISTS idx_profiles_status_status ON profiles_status (status);
CREATE INDEX IF NOT EXISTS idx_profiles_status_score ON profiles_status (score DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_status_filter
  ON profiles_status (province_code, kategori_peran, level_validasi, status_klaim);
CREATE INDEX IF NOT EXISTS idx_profiles_status_featured
  ON profiles_status (province_code, is_featured, score DESC);

-- 3. Kontribusi 100% dari User (8 Aspek Kehidupan & 4 Lapisan Publik)
CREATE TABLE IF NOT EXISTS contributions (
  id TEXT PRIMARY KEY,
  user_ref_id TEXT NOT NULL,
  province_code TEXT NOT NULL,
  region_id TEXT NOT NULL,
  aspek_id INTEGER NOT NULL CHECK (aspek_id BETWEEN 1 AND 8),
  tipe_konten TEXT NOT NULL CHECK (
    tipe_konten IN (
      'polling',
      'fasilitas',
      'edukasi',
      'harga_lokal',
      'bursa_kebutuhan',
      'agenda'
    )
  ),
  judul TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  bukti_url TEXT,
  status_validasi TEXT NOT NULL DEFAULT 'pending'
    CHECK (status_validasi IN ('pending', 'tervalidasi', 'disanggah', 'ditolak')),
  status TEXT NOT NULL DEFAULT 'aktif'
    CHECK (status IN ('pending', 'aktif', 'arsip', 'ditolak')),
  poin_akhir REAL NOT NULL DEFAULT 0 CHECK (poin_akhir >= 0),
  score REAL NOT NULL DEFAULT 0 CHECK (score >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (region_id) REFERENCES regions (id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_contributions_province_code ON contributions (province_code);
CREATE INDEX IF NOT EXISTS idx_contributions_region_id ON contributions (region_id);
CREATE INDEX IF NOT EXISTS idx_contributions_status ON contributions (status);
CREATE INDEX IF NOT EXISTS idx_contributions_score ON contributions (score DESC);
CREATE INDEX IF NOT EXISTS idx_contributions_aspek_tipe
  ON contributions (province_code, aspek_id, tipe_konten, status_validasi);
CREATE INDEX IF NOT EXISTS idx_contributions_region_recent
  ON contributions (region_id, status, created_at DESC);

-- 4. Validasi Demokrasi Online (Dukungan & Sanggahan / Challenge Window 7 Hari)
CREATE TABLE IF NOT EXISTS endorsements_disputes (
  id TEXT PRIMARY KEY,
  province_code TEXT NOT NULL,
  region_id TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('profile', 'contribution', 'campaign')),
  target_profile_id TEXT,
  target_id TEXT NOT NULL,
  voter_ref_id TEXT NOT NULL,
  tipe TEXT NOT NULL CHECK (tipe IN ('dukungan', 'sanggahan')),
  bobot_suara REAL NOT NULL DEFAULT 0.1 CHECK (bobot_suara >= 0),
  alasan_kode TEXT,
  catatan_publik TEXT,
  bukti_url TEXT,
  status TEXT NOT NULL DEFAULT 'terbuka'
    CHECK (status IN ('terbuka', 'ditinjau', 'diterima', 'ditolak')),
  challenge_deadline TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resolved_at TEXT,
  UNIQUE (voter_ref_id, target_type, target_id, tipe),
  FOREIGN KEY (region_id) REFERENCES regions (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  FOREIGN KEY (target_profile_id) REFERENCES profiles_status (id) ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_endorsements_province_code ON endorsements_disputes (province_code);
CREATE INDEX IF NOT EXISTS idx_endorsements_region_id ON endorsements_disputes (region_id);
CREATE INDEX IF NOT EXISTS idx_endorsements_status ON endorsements_disputes (status);
CREATE INDEX IF NOT EXISTS idx_endorsements_target
  ON endorsements_disputes (target_type, target_id, tipe);
CREATE INDEX IF NOT EXISTS idx_endorsements_deadline
  ON endorsements_disputes (tipe, status, challenge_deadline ASC);

-- 5. Agregat Skor 8 Aspek Kehidupan & Indeks Keseimbangan (0–100)
CREATE TABLE IF NOT EXISTS region_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  province_code TEXT NOT NULL,
  region_id TEXT NOT NULL,
  periode TEXT NOT NULL,
  skor_aspek_1 REAL NOT NULL DEFAULT 0 CHECK (skor_aspek_1 BETWEEN 0 AND 100), -- Ekonomi & Kerja
  skor_aspek_2 REAL NOT NULL DEFAULT 0 CHECK (skor_aspek_2 BETWEEN 0 AND 100), -- Pendidikan & Literasi
  skor_aspek_3 REAL NOT NULL DEFAULT 0 CHECK (skor_aspek_3 BETWEEN 0 AND 100), -- Kesehatan & Vitalitas
  skor_aspek_4 REAL NOT NULL DEFAULT 0 CHECK (skor_aspek_4 BETWEEN 0 AND 100), -- Sosial & Solidaritas
  skor_aspek_5 REAL NOT NULL DEFAULT 0 CHECK (skor_aspek_5 BETWEEN 0 AND 100), -- Infrastruktur & Mobilitas
  skor_aspek_6 REAL NOT NULL DEFAULT 0 CHECK (skor_aspek_6 BETWEEN 0 AND 100), -- Lingkungan & Ruang Hidup
  skor_aspek_7 REAL NOT NULL DEFAULT 0 CHECK (skor_aspek_7 BETWEEN 0 AND 100), -- Budaya, Waktu & Gaya Hidup
  skor_aspek_8 REAL NOT NULL DEFAULT 0 CHECK (skor_aspek_8 BETWEEN 0 AND 100), -- Legalitas, Usaha & Kepatuhan
  indeks_keseimbangan REAL NOT NULL DEFAULT 0 CHECK (indeks_keseimbangan BETWEEN 0 AND 100),
  score REAL NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
  laju_pertumbuhan_7h REAL NOT NULL DEFAULT 0,
  jumlah_kontributor_aktif INTEGER NOT NULL DEFAULT 0 CHECK (jumlah_kontributor_aktif >= 0),
  memenuhi_ambang_privasi INTEGER NOT NULL DEFAULT 0 CHECK (memenuhi_ambang_privasi IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'belum_lengkap'
    CHECK (status IN ('tertinggi', 'mengejar', 'aksi_persiapan', 'terendah', 'belum_lengkap')),
  peringkat_nasional INTEGER,
  peringkat_provinsi INTEGER,
  computed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (region_id, periode),
  FOREIGN KEY (region_id) REFERENCES regions (id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_region_scores_province_code ON region_scores (province_code);
CREATE INDEX IF NOT EXISTS idx_region_scores_region_id ON region_scores (region_id);
CREATE INDEX IF NOT EXISTS idx_region_scores_status ON region_scores (status);
CREATE INDEX IF NOT EXISTS idx_region_scores_score ON region_scores (score DESC);
CREATE INDEX IF NOT EXISTS idx_region_scores_leaderboard
  ON region_scores (province_code, periode, score DESC);
CREATE INDEX IF NOT EXISTS idx_region_scores_national_rank
  ON region_scores (periode, peringkat_nasional ASC);

-- 6. Aksi Nusa — Commercial Sponsorship & Reward-Based Crowdfunding (Non-Investasi)
-- PENTING: Kolom nominal (target_dana, dana_terkumpul) DILARANG dikirim ke Landing Page publik (/).
CREATE TABLE IF NOT EXISTS crowdfunding_campaigns (
  id TEXT PRIMARY KEY,
  province_code TEXT NOT NULL,
  region_id TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  judul_misi TEXT NOT NULL,
  kategori_misi TEXT NOT NULL,
  ringkasan_publik TEXT,
  target_dana INTEGER NOT NULL CHECK (target_dana > 0),
  dana_terkumpul INTEGER NOT NULL DEFAULT 0 CHECK (dana_terkumpul >= 0),
  progres_persen REAL NOT NULL DEFAULT 0 CHECK (progres_persen >= 0 AND progres_persen <= 100),
  sponsor_count INTEGER NOT NULL DEFAULT 0 CHECK (sponsor_count >= 0),
  score REAL NOT NULL DEFAULT 0 CHECK (score >= 0),
  deadline TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'aktif', 'tercapai', 'selesai', 'refund')),
  bukti_laporan_url TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (region_id) REFERENCES regions (id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_crowdfunding_province_code ON crowdfunding_campaigns (province_code);
CREATE INDEX IF NOT EXISTS idx_crowdfunding_region_id ON crowdfunding_campaigns (region_id);
CREATE INDEX IF NOT EXISTS idx_crowdfunding_status ON crowdfunding_campaigns (status);
CREATE INDEX IF NOT EXISTS idx_crowdfunding_score ON crowdfunding_campaigns (score DESC);
CREATE INDEX IF NOT EXISTS idx_crowdfunding_deadline
  ON crowdfunding_campaigns (status, deadline ASC);
