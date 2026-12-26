-- Database tables. The site creates these by itself the first time it runs.
-- Safe to run by hand too, as often as you like.
-- All times are Unix seconds (UTC).

CREATE TABLE IF NOT EXISTS notes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  message     TEXT    NOT NULL CHECK (length(message) BETWEEN 1 AND 160),
  author      TEXT    NOT NULL CHECK (length(author)  BETWEEN 1 AND 24),
  color       TEXT    NOT NULL DEFAULT 'purple',
  x           REAL    NOT NULL CHECK (x BETWEEN 0 AND 100),
  y           REAL    NOT NULL CHECK (y BETWEEN 0 AND 100),
  client_hash TEXT,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notes_created ON notes (created_at);
CREATE INDEX IF NOT EXISTS idx_notes_client ON notes (client_hash, created_at) WHERE client_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS visits (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  country    TEXT    NOT NULL CHECK (length(country) = 2),
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_visits_created ON visits (created_at, country);
