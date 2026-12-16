-- Entirely separate synthetic destination. No CRM credentials, email or text.
CREATE TABLE IF NOT EXISTS test_records (
  event_id TEXT PRIMARY KEY,
  trace TEXT NOT NULL CHECK(length(trace) = 32),
  destination TEXT NOT NULL,
  release TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS record_trace ON test_records(trace, expires_at);
CREATE INDEX IF NOT EXISTS record_expiry ON test_records(expires_at);
