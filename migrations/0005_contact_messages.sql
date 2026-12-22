-- Messages sent through the /contact form: privacy requests, complaints and anything else. Read and deleted by
-- admins on /admin. Kept until dealt with; app/.server/contact.ts prunes year-old messages on each send and each /admin load.

CREATE TABLE contact_messages (
  id          TEXT PRIMARY KEY,
  topic       TEXT NOT NULL CHECK (topic IN ('privacy', 'complaint', 'other')),
  reply_to    TEXT NOT NULL,                                       -- the email address the sender asked us to reply to
  message     TEXT NOT NULL,
  user_id     TEXT REFERENCES users(id) ON DELETE SET NULL,       -- the sender's account, if they were signed in
  created_at  INTEGER NOT NULL
);
CREATE INDEX contact_messages_created ON contact_messages (created_at);
