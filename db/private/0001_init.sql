-- Dual D1: Private Database (liga_private_db / binding: PRIVATE_DB)
-- Hanya boleh diakses oleh endpoint privat/admin yang sudah terautentikasi.
-- Identitas kontak disimpan dalam bentuk hash (tanpa email/WA plaintext).

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email_hash TEXT NOT NULL UNIQUE,
  wa_hash TEXT UNIQUE,
  password_hash TEXT,
  display_label TEXT,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'agent', 'moderator', 'admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'suspended', 'deleted')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_login_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status);
CREATE INDEX IF NOT EXISTS idx_users_wa_hash ON users (wa_hash);

CREATE TABLE IF NOT EXISTS verifications_orders (
  id TEXT PRIMARY KEY,
  reference_code TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  region_code TEXT,
  order_type TEXT NOT NULL CHECK (order_type IN ('kyc', 'profile_claim', 'badge_upgrade')),
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'IDR',
  payment_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded')),
  verification_status TEXT NOT NULL DEFAULT 'submitted'
    CHECK (verification_status IN ('submitted', 'in_review', 'approved', 'rejected')),
  reviewer_id TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
  FOREIGN KEY (reviewer_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_verifications_orders_user ON verifications_orders (user_id);
CREATE INDEX IF NOT EXISTS idx_verifications_orders_region ON verifications_orders (region_code);
CREATE INDEX IF NOT EXISTS idx_verifications_orders_status
  ON verifications_orders (verification_status, payment_status);

CREATE TABLE IF NOT EXISTS financial_ledger (
  id TEXT PRIMARY KEY,
  entry_ref TEXT NOT NULL UNIQUE,
  user_id TEXT,
  order_id TEXT,
  campaign_ref TEXT,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('credit', 'debit', 'fee', 'refund', 'payout', 'adjustment')),
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'IDR',
  balance_after INTEGER,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'posted', 'reversed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL,
  FOREIGN KEY (order_id) REFERENCES verifications_orders (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_financial_ledger_user ON financial_ledger (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_financial_ledger_order ON financial_ledger (order_id);
CREATE INDEX IF NOT EXISTS idx_financial_ledger_campaign ON financial_ledger (campaign_ref);
CREATE INDEX IF NOT EXISTS idx_financial_ledger_type_status ON financial_ledger (entry_type, status);

CREATE TABLE IF NOT EXISTS agent_wallets_payouts (
  id TEXT PRIMARY KEY,
  agent_user_id TEXT NOT NULL,
  record_type TEXT NOT NULL CHECK (record_type IN ('wallet_snapshot', 'commission', 'payout_request', 'payout_settled')),
  reference_code TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL,
  wallet_balance INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'IDR',
  destination_hash TEXT,
  payout_status TEXT NOT NULL DEFAULT 'n_a'
    CHECK (payout_status IN ('n_a', 'requested', 'processing', 'paid', 'rejected')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (agent_user_id) REFERENCES users (id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_agent_wallets_agent ON agent_wallets_payouts (agent_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_wallets_status ON agent_wallets_payouts (payout_status, record_type);
