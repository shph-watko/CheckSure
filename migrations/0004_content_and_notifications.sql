PRAGMA foreign_keys = ON;

ALTER TABLE reports ADD COLUMN details_ciphertext TEXT;
ALTER TABLE articles ADD COLUMN body_json TEXT;

CREATE TABLE IF NOT EXISTS editorial_media (
  id TEXT PRIMARY KEY,
  object_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 10485760),
  sha256 TEXT NOT NULL,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_editorial_media_uploader ON editorial_media(uploaded_by, created_at DESC);

CREATE TABLE IF NOT EXISTS content_media (
  id TEXT PRIMARY KEY,
  media_id TEXT NOT NULL REFERENCES editorial_media(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL CHECK (content_type IN ('article', 'announcement', 'notification')),
  content_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(media_id, content_type, content_id)
);
CREATE INDEX IF NOT EXISTS idx_content_media_content ON content_media(content_type, content_id);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  body_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  starts_at TEXT,
  ends_at TEXT,
  show_on_home INTEGER NOT NULL DEFAULT 1 CHECK (show_on_home IN (0, 1)),
  created_by TEXT NOT NULL REFERENCES users(id),
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_announcements_public ON announcements(status, show_on_home, starts_at, ends_at, published_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  notification_type TEXT NOT NULL CHECK (notification_type IN ('custom', 'report_status', 'appeal_status', 'news', 'announcement')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  url_path TEXT,
  image_media_id TEXT REFERENCES editorial_media(id) ON DELETE SET NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('all', 'selected')),
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('draft', 'sent')),
  created_by TEXT REFERENCES users(id),
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC);

CREATE TABLE IF NOT EXISTS notification_recipients (
  notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(notification_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_notification_recipients_user ON notification_recipients(user_id, read_at, created_at DESC);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint_hash TEXT NOT NULL UNIQUE,
  endpoint_ciphertext TEXT NOT NULL,
  p256dh_ciphertext TEXT NOT NULL,
  auth_ciphertext TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id, created_at DESC);
