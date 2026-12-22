-- Seed rows for migration 0004 (visits, missing_reports). scripts/check-migrations.mjs loads this right after
-- 0004 and proves the rows survive every later migration. Covers each allowed photo state: published, pending
-- with a reason, rejected with no key, and no photo. Values are fictional.

INSERT INTO visits (bench_id, user_id, visited_at, photo_key, photo_status, moderation_reason) VALUES
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 1764000000000, '60000000-0000-4000-8000-000000000001', 'published', NULL),
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 1764000001000, '60000000-0000-4000-8000-000000000002', 'pending', 'We could not see a bench in the photo, so it is waiting for review.'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', 1764000002000, NULL, 'rejected', 'The photo appears to contain inappropriate content.'),
  ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 1764000003000, NULL, NULL, NULL);

INSERT INTO missing_reports (id, bench_id, user_id, created_at) VALUES
  ('70000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 1764100000000),
  ('70000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 1764100001000);
