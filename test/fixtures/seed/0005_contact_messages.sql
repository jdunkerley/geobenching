-- Seed rows for migration 0005 (contact_messages). scripts/check-migrations.mjs loads this right after 0005 and
-- proves the rows survive every later migration. Covers a signed-in sender and an anonymous one. Values are fictional.

INSERT INTO contact_messages (id, topic, reply_to, message, user_id, created_at) VALUES
  ('80000000-0000-4000-8000-000000000001', 'privacy', 'ada@example.com', 'Please send me a copy of my data.', '00000000-0000-4000-8000-000000000001', 1766000000000),
  ('80000000-0000-4000-8000-000000000002', 'other', 'someone@example.org', 'Is there a bench near the river?', NULL, 1766000001000);
