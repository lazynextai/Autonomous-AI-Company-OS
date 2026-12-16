-- Shared per-minute budget for REST, MCP and A2A. Each key reuses one
-- counter. No credential material or request content is recorded here.
CREATE TABLE IF NOT EXISTS api_key_windows (
  api_key_id INTEGER PRIMARY KEY REFERENCES api_keys(id) ON DELETE CASCADE,
  minute INTEGER NOT NULL,
  requests INTEGER NOT NULL CHECK (requests > 0)
);
