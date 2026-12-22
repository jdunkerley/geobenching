-- Seed rows for migration 0006 (contact_sends). scripts/check-migrations.mjs loads this right after 0006 and proves
-- the rows survive every later migration. Covers a signed-in sender (a subject key) and the anonymous bucket.
-- Values are fictional.

INSERT INTO contact_sends (id, sender_key, created_at) VALUES
  ('90000000-0000-4000-8000-000000000001', '0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c', 1766000000000),
  ('90000000-0000-4000-8000-000000000002', 'anonymous', 1766000001000);
