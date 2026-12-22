-- One row per contact message sent, kept for 24 hours, so the daily limits count sends rather than the messages
-- still in the inbox. Deleting a message, or deleting and recreating an account, therefore frees nothing.
-- sender_key is the subject key (SHA-256 of the Google account id) for a signed-in sender, or 'anonymous'.

CREATE TABLE contact_sends (
  id          TEXT PRIMARY KEY,
  sender_key  TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX contact_sends_sender ON contact_sends (sender_key, created_at);
