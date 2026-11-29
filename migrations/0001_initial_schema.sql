PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry ON oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS sessions (
  session_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  reporter_user_id TEXT NOT NULL REFERENCES users(id),
  subject_role TEXT NOT NULL CHECK (subject_role IN ('seller', 'buyer')),
  category TEXT NOT NULL,
  description_ciphertext TEXT NOT NULL,
  public_summary TEXT,
  loss_amount INTEGER,
  occurred_on TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected', 'disputed', 'removed')),
  moderation_note TEXT,
  moderator_user_id TEXT REFERENCES users(id),
  moderated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reports_status_created ON reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_public_id ON reports(public_id);

CREATE TABLE IF NOT EXISTS report_subjects (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('bank_account', 'phone', 'promptpay', 'seller_name', 'social_url', 'website', 'other')),
  lookup_hash TEXT NOT NULL,
  value_ciphertext TEXT NOT NULL,
  masked_value TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_subject_lookup ON report_subjects(subject_type, lookup_hash);
CREATE INDEX IF NOT EXISTS idx_subject_report ON report_subjects(report_id);

CREATE TABLE IF NOT EXISTS evidence_files (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  object_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_evidence_report ON evidence_files(report_id);

CREATE TABLE IF NOT EXISTS appeals (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  appellant_user_id TEXT NOT NULL REFERENCES users(id),
  explanation_ciphertext TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'need_more_info')),
  admin_note TEXT,
  moderator_user_id TEXT REFERENCES users(id),
  moderated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_appeals_status_created ON appeals(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_appeals_user ON appeals(appellant_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS saved_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('bank_account', 'phone', 'promptpay', 'seller_name', 'social_url', 'website', 'other')),
  lookup_hash TEXT NOT NULL,
  masked_value TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, subject_type, lookup_hash)
);
CREATE INDEX IF NOT EXISTS idx_alerts_user ON saved_alerts(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  category TEXT NOT NULL,
  body_markdown TEXT NOT NULL,
  is_published INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0, 1)),
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_articles_published ON articles(is_published, published_at DESC);

CREATE TABLE IF NOT EXISTS admin_audit (
  id TEXT PRIMARY KEY,
  admin_user_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit(created_at DESC);

INSERT OR IGNORE INTO articles (id, slug, title, summary, category, body_markdown, is_published, published_at)
VALUES
('article-check-before-transfer', 'check-before-transfer', 'เช็กข้อมูลก่อนโอนเงินทุกครั้ง', 'แนวทางตรวจสอบผู้ขายและข้อมูลรับเงินก่อนทำธุรกรรมออนไลน์', 'การป้องกัน', 'ตรวจสอบชื่อบัญชีให้ตรงกับข้อมูลผู้ขาย ใช้ช่องทางติดต่อที่ตรวจสอบย้อนกลับได้ และหลีกเลี่ยงการโอนเงินเพิ่มโดยไม่มีเหตุผลที่ชัดเจน\n\nผลการค้นหาที่ไม่พบรายงานไม่ได้รับประกันว่าบุคคลหรือร้านค้านั้นปลอดภัย', 1, datetime('now')),
('article-evidence', 'keep-evidence', 'วิธีเก็บหลักฐานเมื่อเกิดปัญหาซื้อขาย', 'เก็บบทสนทนา รายละเอียดคำสั่งซื้อ และหลักฐานการชำระเงินอย่างเป็นระบบ', 'การรับมือ', 'เก็บภาพหน้าจอแชต รายละเอียดสินค้า ใบสั่งซื้อ สลิป และเลขพัสดุไว้ในรูปแบบต้นฉบับ หลีกเลี่ยงการแก้ไขภาพ และอย่าเผยแพร่ข้อมูลส่วนตัวของบุคคลอื่นต่อสาธารณะ', 1, datetime('now')),
('article-scam-signs', 'common-scam-signs', 'สัญญาณเตือนของการซื้อขายออนไลน์ที่ควรระวัง', 'ตัวอย่างพฤติกรรมที่ควรตรวจสอบเพิ่มเติมก่อนตัดสินใจ', 'กลโกงออนไลน์', 'ระวังการเร่งให้โอนเงิน การเสนอราคาต่ำผิดปกติ การขอค่าธรรมเนียมซ้ำ และการส่งหลักฐานที่ตรวจสอบที่มาไม่ได้ หากไม่แน่ใจให้หยุดธุรกรรมและตรวจสอบข้อมูลเพิ่มเติม', 1, datetime('now'));