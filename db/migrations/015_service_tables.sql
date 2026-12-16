-- The service routes can run before the first scheduled tick or webhook.
-- Bring new installations up to the schema used by the existing services.
CREATE TABLE IF NOT EXISTS scan_stats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  score INTEGER NOT NULL,
  pages INTEGER NOT NULL DEFAULT 1,
  pro INTEGER NOT NULL DEFAULT 0,
  host TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS email_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  email TEXT,
  tag TEXT,
  ts_epoch INTEGER,
  link TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_email_events_tag ON email_events(tag, event);

CREATE TABLE IF NOT EXISTS social_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  connector TEXT NOT NULL,
  payload TEXT NOT NULL,
  run_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  posted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_social_posts_due ON social_posts(status, run_at);

-- The current /sign routes use sign_requests. Migration 009 removed a
-- separate legacy table named signature_requests.
CREATE TABLE IF NOT EXISTS sign_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT UNIQUE NOT NULL,
  token TEXT NOT NULL,
  signer_email TEXT NOT NULL,
  signer_name TEXT,
  requester_email TEXT,
  title TEXT NOT NULL,
  doc_ref TEXT,
  doc_hash TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  signed_name TEXT,
  signed_at INTEGER,
  signer_ip TEXT,
  signer_ua TEXT,
  decline_reason TEXT,
  audit TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
