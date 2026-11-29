PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS api_applications (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_type TEXT NOT NULL CHECK (organization_type IN ('company', 'store', 'marketplace', 'financial', 'government', 'nonprofit', 'developer', 'other')),
  organization_name TEXT NOT NULL,
  registration_number_ciphertext TEXT,
  website_url TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_title TEXT NOT NULL,
  contact_email_ciphertext TEXT NOT NULL,
  contact_phone_ciphertext TEXT NOT NULL,
  purpose_type TEXT NOT NULL CHECK (purpose_type IN ('checkout', 'marketplace', 'risk_review', 'internal_ops', 'research', 'other')),
  use_case TEXT NOT NULL,
  integration_plan TEXT NOT NULL,
  estimated_daily_requests INTEGER NOT NULL CHECK (estimated_daily_requests BETWEEN 1 AND 1000000),
  requested_scopes_json TEXT NOT NULL DEFAULT '["check:subjects"]',
  allowed_origin TEXT,
  allowed_ips_json TEXT NOT NULL DEFAULT '[]',
  privacy_policy_url TEXT NOT NULL,
  terms_url TEXT,
  retention_days INTEGER NOT NULL CHECK (retention_days BETWEEN 0 AND 365),
  has_access_controls INTEGER NOT NULL CHECK (has_access_controls IN (0, 1)),
  no_sole_automated_decision INTEGER NOT NULL CHECK (no_sole_automated_decision IN (0, 1)),
  data_protection_notes TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'need_more_info')),
  admin_note TEXT,
  reviewer_user_id TEXT REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_api_applications_status_created ON api_applications(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_applications_user_created ON api_applications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL UNIQUE REFERENCES api_applications(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  secret_ciphertext TEXT,
  secret_reveal_claimed_at TEXT,
  scopes_json TEXT NOT NULL,
  allowed_origin TEXT,
  allowed_ips_json TEXT NOT NULL DEFAULT '[]',
  rate_limit_per_minute INTEGER NOT NULL DEFAULT 30 CHECK (rate_limit_per_minute BETWEEN 1 AND 600),
  daily_limit INTEGER NOT NULL DEFAULT 1000 CHECK (daily_limit BETWEEN 1 AND 1000000),
  minute_window TEXT NOT NULL DEFAULT '',
  minute_count INTEGER NOT NULL DEFAULT 0,
  day_window TEXT NOT NULL DEFAULT '',
  day_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_keys_status ON api_keys(revoked_at, expires_at);
