-- Only the test destination. Do not apply to any customer or fleet database.
-- No record content, email, destination, release or original trace is retained.
CREATE TABLE IF NOT EXISTS closed_test_traces (
  trace_digest TEXT PRIMARY KEY CHECK(length(trace_digest) = 64),
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS closed_test_expiry ON closed_test_traces(expires_at);
