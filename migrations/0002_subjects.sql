-- A subject key is the SHA-256 hex of the Google account id. It lets the upload
-- limit and bans outlive a deleted bench or a deleted account without keeping
-- the account id itself.
CREATE TABLE uploads (
  id           TEXT PRIMARY KEY,
  subject_key  TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX uploads_subject ON uploads (subject_key, created_at);

CREATE TABLE banned_subjects (
  subject_key  TEXT PRIMARY KEY,
  created_at   INTEGER NOT NULL
);
