-- Dedicated workspace database. Never apply to the company OS or delivery DB.
CREATE TABLE work_spaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  template TEXT NOT NULL,
  goal TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created INTEGER NOT NULL
) STRICT;

-- Each update replaces one bounded aggregate. The revision and live access
-- check are in the same write, including when two browsers race a decision.
CREATE TABLE work_projects (
  id TEXT PRIMARY KEY,
  space TEXT NOT NULL REFERENCES work_spaces(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL,
  title TEXT NOT NULL,
  stage TEXT NOT NULL,
  kind TEXT NOT NULL,
  due TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  cents INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  record TEXT NOT NULL CHECK (json_valid(record)),
  checksum TEXT NOT NULL,
  UNIQUE (space, id)
) STRICT;
CREATE INDEX work_board ON work_projects (space, updated DESC, id);
CREATE INDEX work_updates ON work_projects (updated DESC, id);

-- An invite is exchanged for one session atomically. Rotating or removing the
-- seat invalidates both a pending code and any session from the old seat.
CREATE TABLE work_access (
  id TEXT PRIMARY KEY,
  project TEXT REFERENCES work_projects(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','client','maker','reviewer')),
  phase TEXT NOT NULL CHECK (phase IN ('code','session')),
  token_hash TEXT UNIQUE NOT NULL,
  issued INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  CHECK ((role='owner') = (project IS NULL)),
  UNIQUE (project, role)
) STRICT;
CREATE INDEX work_expires ON work_access (expires);

-- Quota survives project erasure. No prompts, replies or customer identifiers.
CREATE TABLE work_usage (
  day TEXT PRIMARY KEY,
  uses INTEGER NOT NULL CHECK (uses BETWEEN 1 AND 10)
) STRICT;
