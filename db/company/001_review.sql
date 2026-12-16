-- Only for a new, isolated owner review database. No fleet or customer tables.
CREATE TABLE IF NOT EXISTS review_installation (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  identity TEXT NOT NULL,
  configuration_hash TEXT NOT NULL,
  approved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS episodic_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
