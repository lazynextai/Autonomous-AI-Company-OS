-- One warning per affected random test reference in the isolated inbox.
-- No submitted address, rejected row, second reference, route or error body.
CREATE TABLE IF NOT EXISTS test_retry_conflicts (
  trace TEXT PRIMARY KEY NOT NULL CHECK(length(trace) = 32),
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS retry_conflict_expiry ON test_retry_conflicts(expires_at);
