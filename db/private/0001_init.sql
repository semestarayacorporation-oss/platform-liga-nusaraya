-- ============================================================================
-- NusaRaya (nusaraya.id) — PRIVATE_DB (liga_private_db)
-- Tahap 1 Schema Awal: 0001_init.sql
--
-- ATURAN KEAMANAN & RBAC KETAT:
-- 1. Database ini TERISOLASI penuh dari endpoint publik (/).
--    Hanya boleh diakses melalui endpoint terautentikasi sesuai RBAC.
-- 2. Seluruh kredensial/kontak (email, WA, password, rekening tujuan payout)
--    wajib disimpan dalam bentuk hash Web Crypto API (tanpa plaintext).
-- 3. `hpp_vendor_internal`, `net_margin`, dan pembagian "4 Kantong"
--    khusus Admin RBAC — tidak pernah dikembalikan ke publik maupun agen biasa.
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Akun Pengguna & Agen (Identitas hash Web Crypto + Persetujuan UU PDP)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  nama TEXT NOT NULL,
  email_hash TEXT NOT NULL UNIQUE,           -- SHA-256 hex (blind index, lowercase trimmed)
  wa_hash TEXT UNIQUE,                       -- SHA-256 hex (blind index, E.164 normalized)
  password_hash TEXT NOT NULL,               -- PBKDF2-SHA256 via Web Crypto: pbkdf2-sha256$<iter>$<salt_hex>$<hash_hex>
  role_akses TEXT NOT NULL DEFAULT 'user'
    CHECK (role_akses IN ('user', 'agen', 'moderator_lokal', 'admin')),
  level_validasi INTEGER NOT NULL DEFAULT 1 CHECK (level_validasi IN (1, 2, 3)),
  reputasi_poin REAL NOT NULL DEFAULT 0 CHECK (reputasi_poin >= 0),
  province_code TEXT,
  region_id_rw TEXT,
  status TEXT NOT NULL DEFAULT 'aktif'
    CHECK (status IN ('pending', 'aktif', 'ditangguhkan', 'dihapus')),
  consent_uu_pdp INTEGER NOT NULL DEFAULT 0 CHECK (consent_uu_pdp IN (0, 1)),
  consent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_login_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role_akses, status);
CREATE INDEX IF NOT EXISTS idx_users_province_code ON users (province_code);
CREATE INDEX IF NOT EXISTS idx_users_region_id_rw ON users (region_id_rw);
CREATE INDEX IF NOT EXISTS idx_users_status ON users (status);
CREATE INDEX IF NOT EXISTS idx_users_wa_hash ON users (wa_hash);

-- 2. Sesi Login RBAC (Revocable server-side session token hash via Web Crypto)
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,           -- SHA-256 hex dari opaque session token
  ip_hash TEXT,                              -- SHA-256 hex (tanpa IP mentah)
  user_agent TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked', 'expired')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions (status);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);

-- 3. Order Verifikasi Level 3 & Layanan 4 Profesi Inti
CREATE TABLE IF NOT EXISTS verifications_orders (
  id TEXT PRIMARY KEY,
  reference_code TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  profile_id TEXT,                           -- Referensi logis ke PUBLIC_DB.profiles_status.id
  province_code TEXT,
  region_id TEXT,
  paket_layanan TEXT NOT NULL CHECK (
    paket_layanan IN (
      'verifikasi_lvl3',
      'iklan_slot',
      'legalitas_pajak',
      'desain_printing',
      'it',
      'logistik_cargo',
      'sponsor_wilayah'
    )
  ),
  status_pembayaran TEXT NOT NULL DEFAULT 'pending'
    CHECK (status_pembayaran IN ('pending', 'paid', 'failed', 'refunded')),
  status_verifikasi TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status_verifikasi IN ('submitted', 'in_review', 'approved', 'rejected')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'paid', 'in_progress', 'completed', 'cancelled', 'refunded')),
  reviewer_id TEXT,
  catatan_internal_admin TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
  FOREIGN KEY (reviewer_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_verifications_orders_user_id ON verifications_orders (user_id);
CREATE INDEX IF NOT EXISTS idx_verifications_orders_profile_id ON verifications_orders (profile_id);
CREATE INDEX IF NOT EXISTS idx_verifications_orders_province_code ON verifications_orders (province_code);
CREATE INDEX IF NOT EXISTS idx_verifications_orders_region_id ON verifications_orders (region_id);
CREATE INDEX IF NOT EXISTS idx_verifications_orders_status ON verifications_orders (status);
CREATE INDEX IF NOT EXISTS idx_verifications_orders_pay_verif
  ON verifications_orders (status_pembayaran, status_verifikasi);

-- 4. Buku Kas "4 Kantong" & HPP Vendor (ADMIN-ONLY RBAC)
--    Split contoh dari net_margin: Founder 40% | Pool Agen 30% | Kas Wilayah 20% | Cadangan Pajak/Risiko 10%
CREATE TABLE IF NOT EXISTS financial_ledger (
  id TEXT PRIMARY KEY,
  entry_ref TEXT NOT NULL UNIQUE,
  order_id TEXT,
  user_id TEXT,
  province_code TEXT,
  region_id TEXT,
  sumber_tipe TEXT NOT NULL CHECK (
    sumber_tipe IN ('crowdfunding', 'verifikasi_lvl3', 'iklan', 'b2b_project', 'sponsor_wilayah')
  ),
  gross_amount INTEGER NOT NULL CHECK (gross_amount >= 0),
  hpp_vendor_internal INTEGER NOT NULL DEFAULT 0 CHECK (hpp_vendor_internal >= 0),
  net_margin INTEGER NOT NULL DEFAULT 0,
  split_founder INTEGER NOT NULL DEFAULT 0,
  split_agent_pool INTEGER NOT NULL DEFAULT 0,
  split_region_fund INTEGER NOT NULL DEFAULT 0,
  split_tax_reserve INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'IDR',
  status_pembayaran TEXT NOT NULL DEFAULT 'pending'
    CHECK (status_pembayaran IN ('pending', 'lunas', 'refund', 'gagal')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'posted', 'reversed')),
  deskripsi TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (order_id) REFERENCES verifications_orders (id) ON DELETE SET NULL,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_financial_ledger_order_id ON financial_ledger (order_id);
CREATE INDEX IF NOT EXISTS idx_financial_ledger_user_id ON financial_ledger (user_id);
CREATE INDEX IF NOT EXISTS idx_financial_ledger_province_code ON financial_ledger (province_code);
CREATE INDEX IF NOT EXISTS idx_financial_ledger_region_id ON financial_ledger (region_id);
CREATE INDEX IF NOT EXISTS idx_financial_ledger_sumber ON financial_ledger (sumber_tipe, status_pembayaran);
CREATE INDEX IF NOT EXISTS idx_financial_ledger_status ON financial_ledger (status, created_at DESC);

-- 5. Dompet Digital & Pencairan Fee Agen Pertumbuhan Wilayah
--    Fee dihitung berbasis milestone terverifikasi & net margin (bukan klik mentah).
CREATE TABLE IF NOT EXISTS agent_wallets_payouts (
  id TEXT PRIMARY KEY,
  reference_code TEXT NOT NULL UNIQUE,
  agent_user_id TEXT NOT NULL,
  ledger_id TEXT,
  province_code TEXT,
  region_id TEXT,
  jenis_fee TEXT NOT NULL CHECK (
    jenis_fee IN (
      'aktivasi_rw',
      'naik_kelas',
      'closing_sponsor',
      'komisi_b2b',
      'bounty_terendah',
      'penarikan'
    )
  ),
  multiplier REAL NOT NULL DEFAULT 1.0 CHECK (multiplier > 0),
  nominal INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'IDR',
  destination_hash TEXT,                     -- SHA-256 hex rekening/e-wallet tujuan
  status TEXT NOT NULL DEFAULT 'pending_verifikasi' CHECK (
    status IN ('pending_verifikasi', 'available', 'requested', 'processing', 'paid', 'rejected')
  ),
  tgl_cair TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (agent_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  FOREIGN KEY (ledger_id) REFERENCES financial_ledger (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_wallets_agent_user_id ON agent_wallets_payouts (agent_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_wallets_ledger_id ON agent_wallets_payouts (ledger_id);
CREATE INDEX IF NOT EXISTS idx_agent_wallets_province_code ON agent_wallets_payouts (province_code);
CREATE INDEX IF NOT EXISTS idx_agent_wallets_region_id ON agent_wallets_payouts (region_id);
CREATE INDEX IF NOT EXISTS idx_agent_wallets_status ON agent_wallets_payouts (status, jenis_fee);
