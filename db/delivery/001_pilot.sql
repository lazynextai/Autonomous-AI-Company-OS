-- Pilot records live in a dedicated D1 database, separate from fleet writes.
-- A single insert creates an event and its bounded projection together.
CREATE TABLE IF NOT EXISTS delivery_events (
  space TEXT NOT NULL,
  ticket TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision > 0),
  operation TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  at_ms INTEGER NOT NULL,
  retain_until INTEGER NOT NULL,
  request_hash TEXT NOT NULL,
  previous_hash TEXT NOT NULL,
  digest TEXT NOT NULL,
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
  PRIMARY KEY(space, ticket, revision),
  UNIQUE(space, operation)
);
CREATE INDEX IF NOT EXISTS delivery_events_expiry ON delivery_events(space, retain_until);
CREATE INDEX IF NOT EXISTS delivery_events_board ON delivery_events(space, at_ms DESC, ticket);

-- Keep only a per-minute count in the rolling cost limiter. Revoking and
-- erasing an issue cannot silently buy additional runs. No job identifiers.
CREATE TABLE IF NOT EXISTS delivery_meter (
  space TEXT NOT NULL,
  minute INTEGER NOT NULL,
  claims INTEGER NOT NULL,
  PRIMARY KEY(space, minute)
);
CREATE TRIGGER IF NOT EXISTS delivery_count_claim AFTER INSERT ON delivery_events
WHEN NEW.action = 'claim'
BEGIN
  INSERT INTO delivery_meter(space, minute, claims) VALUES(NEW.space, NEW.at_ms / 60000, 1)
  ON CONFLICT(space, minute) DO UPDATE SET claims=claims+1;
END;
