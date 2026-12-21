-- Seed rows for the schema as of migration 0003 (users, sessions, benches, reports, uploads, banned_subjects).
-- scripts/check-migrations.mjs loads each test/fixtures/seed/<migration>.sql right after that migration, then
-- proves the rows survive every later migration. A migration that adds a table or column adds its own seed
-- file, named after it, in the same pull request. Values are fictional.

INSERT INTO users (id, google_sub, display_name, role, banned, created_at) VALUES
  ('00000000-0000-4000-8000-000000000001', 'seed-sub-ada', 'Ada', 'user', 0, 1763500000000),
  ('00000000-0000-4000-8000-000000000002', 'seed-sub-grace', 'Grace', 'admin', 0, 1763500001000),
  ('00000000-0000-4000-8000-000000000003', 'seed-sub-tom', 'Tom', 'user', 1, 1763500002000);

INSERT INTO sessions (id_hash, user_id, expires_at) VALUES
  ('seed-session-hash-ada', '00000000-0000-4000-8000-000000000001', 1766100000000),
  ('seed-session-hash-grace', '00000000-0000-4000-8000-000000000002', 1766100001000);

INSERT INTO benches (id, user_id, lat, lng, note, photo_key, status, moderation_reason, created_at, queue_token) VALUES
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 51.5079, -0.1657, 'Looks over the Serpentine.', '20000000-0000-4000-8000-000000000001', 'published', NULL, 1763600000000, NULL),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 51.5033, -0.1195, NULL, '20000000-0000-4000-8000-000000000002', 'pending', 'Reported by users.', 1763600001000, '30000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000002', 51.5313, -0.1570, 'Quiet corner.', '20000000-0000-4000-8000-000000000003', 'pending', NULL, 1763600002000, NULL),
  ('10000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000003', 51.5609, -0.1633, NULL, '20000000-0000-4000-8000-000000000004', 'rejected', 'Account suspended.', 1763600003000, NULL);

INSERT INTO reports (id, bench_id, user_id, reason, created_at) VALUES
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', 'Not a public bench', 1763700000000),
  ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003', 'Someone''s garden', 1763700001000),
  ('40000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'Blurry', 1763700002000);

INSERT INTO uploads (id, subject_key, created_at) VALUES
  ('50000000-0000-4000-8000-000000000001', 'seed-subject-key-ada', 1763600000000),
  ('50000000-0000-4000-8000-000000000002', 'seed-subject-key-ada', 1763600001000);

INSERT INTO banned_subjects (subject_key, created_at) VALUES
  ('seed-subject-key-tom', 1763800000000);
