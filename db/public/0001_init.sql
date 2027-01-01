-- Dual D1: Public Database (liga_public_db / binding: PUBLIC_DB)
-- Hanya menyimpan data publik non-PII. Jangan simpan email, nomor WA, atau data transaksi privat di database ini.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS regions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('province', 'city', 'district', 'village')),
  parent_code TEXT,
  slug TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_regions_level ON regions (level);
CREATE INDEX IF NOT EXISTS idx_regions_parent_code ON regions (parent_code);
CREATE INDEX IF NOT EXISTS idx_regions_active_level ON regions (is_active, level);

CREATE TABLE IF NOT EXISTS profiles_status (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  region_code TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('region', 'leader', 'organization', 'community')),
  entity_ref TEXT NOT NULL,
  display_name TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending', 'verified', 'suspended')),
  badge_tier TEXT NOT NULL DEFAULT 'none'
    CHECK (badge_tier IN ('none', 'bronze', 'silver', 'gold', 'platinum')),
  verified_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (entity_type, entity_ref),
  FOREIGN KEY (region_code) REFERENCES regions (code) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_profiles_status_region ON profiles_status (region_code);
CREATE INDEX IF NOT EXISTS idx_profiles_status_filter ON profiles_status (verification_status, entity_type);
CREATE INDEX IF NOT EXISTS idx_profiles_status_badge ON profiles_status (badge_tier, verification_status);

CREATE TABLE IF NOT EXISTS contributions (
  id TEXT PRIMARY KEY,
  region_code TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('data', 'report', 'event', 'funding', 'verification')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  contributor_label TEXT NOT NULL DEFAULT 'Kontributor Publik',
  evidence_url TEXT,
  impact_points REAL NOT NULL DEFAULT 0 CHECK (impact_points >= 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'archived')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (region_code) REFERENCES regions (code) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_contributions_region ON contributions (region_code);
CREATE INDEX IF NOT EXISTS idx_contributions_status_category ON contributions (status, category);
CREATE INDEX IF NOT EXISTS idx_contributions_region_status ON contributions (region_code, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contributions_impact ON contributions (impact_points DESC);

CREATE TABLE IF NOT EXISTS endorsements_disputes (
  id TEXT PRIMARY KEY,
  region_code TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('contribution', 'profile', 'campaign')),
  target_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('endorsement', 'dispute')),
  reason_code TEXT,
  public_note TEXT,
  weight REAL NOT NULL DEFAULT 1 CHECK (weight >= 0),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'under_review', 'accepted', 'dismissed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resolved_at TEXT,
  FOREIGN KEY (region_code) REFERENCES regions (code) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_endorsements_disputes_region ON endorsements_disputes (region_code);
CREATE INDEX IF NOT EXISTS idx_endorsements_disputes_target ON endorsements_disputes (target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_endorsements_disputes_filter ON endorsements_disputes (kind, status);

CREATE TABLE IF NOT EXISTS region_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  region_code TEXT NOT NULL,
  period TEXT NOT NULL,
  total_score REAL NOT NULL DEFAULT 0,
  contribution_score REAL NOT NULL DEFAULT 0,
  trust_score REAL NOT NULL DEFAULT 0,
  crowdfunding_score REAL NOT NULL DEFAULT 0,
  rank_position INTEGER,
  computed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (region_code, period),
  FOREIGN KEY (region_code) REFERENCES regions (code) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_region_scores_region ON region_scores (region_code);
CREATE INDEX IF NOT EXISTS idx_region_scores_period_score ON region_scores (period, total_score DESC);
CREATE INDEX IF NOT EXISTS idx_region_scores_rank ON region_scores (period, rank_position ASC);

CREATE TABLE IF NOT EXISTS crowdfunding_campaigns (
  id TEXT PRIMARY KEY,
  region_code TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  goal_amount INTEGER NOT NULL CHECK (goal_amount > 0),
  collected_amount INTEGER NOT NULL DEFAULT 0 CHECK (collected_amount >= 0),
  currency TEXT NOT NULL DEFAULT 'IDR',
  backer_count INTEGER NOT NULL DEFAULT 0 CHECK (backer_count >= 0),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'funded', 'closed', 'cancelled')),
  starts_at TEXT,
  ends_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (region_code) REFERENCES regions (code) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_crowdfunding_region ON crowdfunding_campaigns (region_code);
CREATE INDEX IF NOT EXISTS idx_crowdfunding_status_category ON crowdfunding_campaigns (status, category);
CREATE INDEX IF NOT EXISTS idx_crowdfunding_ends_at ON crowdfunding_campaigns (status, ends_at ASC);
