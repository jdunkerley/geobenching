-- A fresh value each time a bench is taken down into the review queue. It is part of the revision an
-- approval must match, so an approval from a page loaded during an earlier stay in the queue is refused
-- even when the reason and the reports look the same.
ALTER TABLE benches ADD COLUMN queue_token TEXT;
