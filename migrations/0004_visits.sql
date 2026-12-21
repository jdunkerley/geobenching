-- Bench visits and missing flags. Adds two tables and changes nothing that already exists.
-- A visit is one user's visit to one bench, with at most one current photo. A fresh random photo_key per
-- upload names its two R2 objects and identifies that upload for stale-update checks.
CREATE TABLE visits (
  bench_id           TEXT NOT NULL REFERENCES benches(id) ON DELETE CASCADE,
  user_id            TEXT NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  visited_at         INTEGER NOT NULL,   -- ms since epoch, set on each visit submission
  photo_key          TEXT UNIQUE,        -- NULL when the visit has no current photo
  photo_status       TEXT,               -- pending, published, rejected or NULL
  moderation_reason  TEXT,
  PRIMARY KEY (bench_id, user_id),
  CHECK (photo_status IS NULL OR photo_status IN ('pending', 'published', 'rejected')),
  -- a stored photo is pending or published, a rejected photo has no stored objects, no photo means no status
  -- (SQLite passes a CHECK that evaluates to NULL, hence the explicit IS NOT NULL)
  CHECK ((photo_key IS NOT NULL AND photo_status IS NOT NULL AND photo_status IN ('pending', 'published'))
      OR (photo_key IS NULL AND (photo_status IS NULL OR photo_status = 'rejected')))
);
CREATE INDEX visits_bench   ON visits (bench_id, visited_at);
CREATE INDEX visits_user    ON visits (user_id);
CREATE INDEX visits_pending ON visits (photo_status);

-- One flag per user per bench saying the bench seems to be missing. A visit to the bench clears them all.
CREATE TABLE missing_reports (
  id          TEXT NOT NULL UNIQUE,     -- random UUID per flag, the queue revision is built from these
  bench_id    TEXT NOT NULL REFERENCES benches(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (bench_id, user_id)
);
CREATE INDEX missing_reports_user ON missing_reports (user_id);
