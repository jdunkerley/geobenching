# GeoBenching: bench visits and missing benches

Date: 2026-12-21
Status: approved in conversation; revised after external review and against the built v1 (`main` at `47296d8`); awaiting written review
Extends: v1 as built. See `docs/architecture.md` (the system as built) and `docs/decision-log.md`. The original v1 spec is `docs/superpowers/specs/2026-11-19-geobenching-design.md`. Everything in v1 still applies unless this document says otherwise.

## Purpose

Let a signed-in user mark that they have visited a bench, optionally with a photo of their own, and say that a bench appears to be missing. Visits are public, so the map shows which benches are still being enjoyed and which may have gone.

## Decisions

| Topic | Decision |
|---|---|
| Visibility | Visits are public: display name and month and year of the visit, plus the visit photo once published |
| Repeat visits | One visit per user per bench. Visiting again updates the date and may replace the photo |
| Visit photo | Optional, at most one per visit, through the same pipeline as v1 bench photos |
| Proof of visit | None. Honour system; no location is sent or stored |
| Missing | Community flag. 2 or more reports from different users mark the bench "May be missing". A user's visit submission clears all reports. An admin can mark the bench `gone` |
| Data model | Visit photo columns live on the visit row. The `benches` table is unchanged apart from the new `gone` status |
| Visit photo abuse | No per-photo reports. Admins can remove any visit photo; banning a user removes their visits |
| Photo cache | Published photos, bench and visit, are cached for one day instead of one year |

This reverses the v1 "one photo per bench" rule for visit photos only. A bench still has exactly one original photo.

## What v1 already provides

The built v1 already does several things the first draft of this spec asked for. Visits reuse them rather than adding their own:

- **Both images are moderated** and the stricter verdict wins; an unsafe verdict always rejects (decision log 30, 56). The private `moderate()` helper in `app/.server/upload.ts` moves to a shared module so visit uploads call the same code.
- **Upload limit.** `reserveUpload` and `releaseUpload` in `app/.server/ratelimit.ts` take a slot atomically before any storage or AI work, keyed by the hashed Google account so deletions do not free slots (decision log 44, 57). A visit photo upload takes a slot the same way and gives it back if it fails. Visits without a photo take no slot.
- **Failure order.** Destructive operations change the database first and storage second (decision log 36). Visits follow the same rule.
- **Suspended users** cannot act: `requireUser` refuses them, and inserts check `users.banned = 0` in the same statement (decision log 58). Visit and flag inserts do the same.
- **Stale admin actions** are refused by comparing a revision of what the admin saw (decision log 65, 66). Visit photo and missing-flag queue items use the same idea.

## Changes to v1 behaviour

1. **Photo cache lifetime is one day.** `servePhoto` sends `Cache-Control: public, max-age=86400` for published photos instead of `public, max-age=31536000, immutable`. This shortens the known limit in `architecture.md` that a taken-down photo stays in browser caches for a year.
2. **Bench status `gone`.** `BenchStatus` gains `gone`. Anything that switches on status (`canViewPhoto`, `/me`, the admin queue) handles it.
3. **Deleting a bench** (`removeBench`) also deletes the photo objects of every visit to it. The visit keys are read in the same batch as the delete.
4. **Deleting an account** (`deleteAccount`) also deletes the photo objects of the user's own visits and of other people's visits to the user's benches, read in the same batch as the delete.
5. **Banning a user** (`banSubject`) also deletes the user's visits and missing reports in its batch, then their visit photo objects. Visits by other people to the banned user's benches stay; those benches become `rejected`, so their visit photos are hidden by the access rules below.

## Data model (D1)

New migration `migrations/0004_visits.sql`:

```sql
CREATE TABLE visits (
  bench_id           TEXT NOT NULL REFERENCES benches(id) ON DELETE CASCADE,
  user_id            TEXT NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  visited_at         INTEGER NOT NULL,   -- ms since epoch; set on each visit submission
  photo_key          TEXT UNIQUE,        -- NULL when the visit has no current photo
  photo_status       TEXT,               -- 'pending' | 'published' | 'rejected' | NULL
  moderation_reason  TEXT,
  PRIMARY KEY (bench_id, user_id),
  CHECK (photo_status IS NULL OR photo_status IN ('pending', 'published', 'rejected')),
  -- a stored photo is pending or published; a rejected photo has no stored objects; no photo means no status
  CHECK ((photo_key IS NOT NULL AND photo_status IN ('pending', 'published'))
      OR (photo_key IS NULL AND (photo_status IS NULL OR photo_status = 'rejected')))
);
CREATE INDEX visits_bench   ON visits (bench_id, visited_at);
CREATE INDEX visits_user    ON visits (user_id);
CREATE INDEX visits_pending ON visits (photo_status);

CREATE TABLE missing_reports (
  bench_id    TEXT NOT NULL REFERENCES benches(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (bench_id, user_id)
);
CREATE INDEX missing_reports_user ON missing_reports (user_id);
```

`benches.status` has no `CHECK` constraint, so `gone` needs no schema change. Only an admin sets it. The bounding-box query already filters on `published`, so gone benches leave the map; they stay listed on `/me` for their owner and visitors as history. Gone benches keep their photos.

When a visit photo is rejected (by moderation as unsafe, or by an admin), its R2 objects are deleted, `photo_key` becomes NULL and `photo_status` becomes `rejected` with the reason, so the visitor can see what happened. When an admin removes a published visit photo, the same happens with the reason "Removed by a moderator."

R2 holds visit photos under the same layout as bench photos, `<photo_key>/main.jpg` and `<photo_key>/thumb.jpg`, with a fresh random UUID per upload. Because the key is fresh per upload, it also identifies one upload for stale-update checks.

### Derived values

Computed with subqueries in the bench queries. At this scale there are no counter columns.

- `visitCount`: number of `visits` rows for the bench (distinct people).
- `lastVisited`: `YYYY-MM` of the latest `visited_at`, or null.
- `missingCount`: number of `missing_reports` rows for the bench.
- `missing`: `missingCount >= 2` (constant `MISSING_THRESHOLD = 2`).

## Rules

- **Who.** Any signed-in, non-suspended user can visit or flag a `published` bench, including its owner. The eligibility check (bench is `published`, user exists and `banned = 0`) is part of the SQL statement that writes the row. If the statement writes nothing, the request is a 404.
- **Visit submission.** A visit submission is a user's `POST /api/benches/:id/visit`, with or without a photo. It sets `visited_at` to now and, in the same D1 `batch`, deletes all `missing_reports` for the bench, but only if the visit write succeeded. Nothing else clears missing reports: moderation verdicts and admin photo actions never do.
- **Revisit without a photo.** Updates `visited_at` only. The existing photo and its status are kept.
- **Revisit with a photo.** Replaces the photo. The new objects are written to R2 and the row updated first; then the previous photo's objects are deleted.
- **Remove visit.** Deletes the row, then its R2 objects. Allowed for any bench status, so a user can remove a visit to a gone bench.
- **Missing flag.** A guarded `INSERT OR IGNORE` into `missing_reports`. There is no way to withdraw a flag; a visit clears it.
- **Stale updates.** Every update that applies a moderation verdict or an admin photo decision includes `WHERE bench_id = ? AND user_id = ? AND photo_key = ?`. Clean or hold verdicts and admin approvals also require `photo_status = 'pending'`, and the automated verdict additionally requires `moderation_reason IS NULL` (as v1's `applyModeration` does). If the row no longer matches, because the photo was replaced, removed or decided meanwhile, the update does nothing. An unsafe verdict always rejects its own `photo_key`, even over an approval made during the check, matching v1 decision 56. R2 deletions triggered by a verdict delete only that `photo_key`'s objects.
- **Admin, missing.** Benches with `missing` true appear in the review queue with:
  - "Mark as gone": sets status to `gone` and deletes the bench's missing reports, only if the bench is still `published` and its missing revision (count of missing reports and newest `created_at`) still matches what the admin saw. Otherwise nothing changes and the admin is told to reload.
  - "Clear flag": deletes the bench's missing reports, with the same revision check.
- **Admin, visit photos.** Held visit photos (`photo_status = 'pending'` with a `moderation_reason`) can be approved or rejected. Any published visit photo can be removed by an admin from the bench drawer, and from reported benches in the queue.
- **Privacy.** Public visit data is the visitor's display name, the month and year of the visit, and the published photo. Exact timestamps, user ids, other users' moderation reasons and keys of unpublished photos are never exposed.

## Endpoints

All writes call `requireSameOrigin` and `requireUser`, as v1's routes do.

| Route | File | Access | Purpose |
|---|---|---|---|
| `GET /api/benches?bbox=w,s,e,n` | `api.benches.ts` | public | As v1, with `visitCount`, `lastVisited` and `missing` added to each feature. Caching unchanged |
| `GET /api/benches/:id` | `api.benches.detail.ts` (new) | public | Drawer data, described below. `Cache-Control: private, no-store`. 404 unless the bench is published |
| `POST /api/benches/:id/visit` | `api.benches.visit.ts` (new) | signed in, not suspended | Visit submission. Multipart with optional `main` and `thumb`; both or neither. Same 2 MB capped body read as v1 uploads |
| `DELETE /api/benches/:id/visit` | same file | signed in | Remove the caller's visit and its photo. Suspended users may remove their own visits, as they may delete their own account |
| `POST /api/benches/:id/missing` | `api.benches.missing.ts` (new) | signed in, not suspended | Flag the bench as missing |
| `GET /photos/:key/:size` | `photos.ts` | see below | As v1, but the key is looked up in `benches` and then in `visits` |

Admin operations (approve, reject or remove a visit photo; mark gone; clear flag) are actions on `/admin`, like v1's. The drawer's "Remove photo" posts to the `/admin` action too.

**Bench detail response.** Public fields: note, owner display name, month added, original photo key, `visitCount`, `lastVisited`, `missingCount`, and `visits`: the 20 most recent visits by `visited_at`, each with the visitor's display name, the visit month, and the photo key only if the photo is `published`. Older visits are not returned. For a signed-in caller, two more fields: `myVisit` (month, photo key if any, photo status and moderation reason) or null, and `iFlaggedMissing` (bool). For an admin, each returned visit with a published photo also carries an opaque `visitRef` (bench id and visitor id are not exposed to others; the ref is only sent to admins). No user ids are sent to non-admins.

**Photo access** (`canViewPhoto` grows a visit branch):

| Photo | Parent bench | Who can fetch | Caching |
|---|---|---|---|
| Bench photo | as v1, plus `gone` treated like `published` | as v1 | `public, max-age=86400` when public, else `private, no-store` |
| Visit photo, `published` | `published` or `gone` | anyone | `public, max-age=86400` |
| Visit photo, `published` | `pending` or `rejected` | visitor and admins | `private, no-store` |
| Visit photo, `pending` | any | visitor and admins | `private, no-store` |

Unknown keys stay a 404 with `no-store`, as v1. All responses keep `Content-Type: image/jpeg` and `X-Content-Type-Options: nosniff`.

## Visit photo flow

1. **Client.** The user picks or takes a photo. It is resized to main and thumbnail JPEGs with `app/lib/image.ts`. There is no location step.
2. **Server: validate.** Sizes against v1's `LIMITS`, both or neither file, then `sanitiseJpeg` on both. Failure is a 400 and nothing is written.
3. **Server: reserve.** `reserveUpload`. Limit reached is a 429 with the reset time; nothing is written.
4. **Server: store.** Write both objects under a new random `photo_key`. If either write fails, delete what was written, release the slot and return 500. Then, in one D1 batch: upsert the visit (`visited_at = now`, new `photo_key`, `photo_status = 'pending'`, `moderation_reason = NULL`) guarded by the eligibility check, and delete the bench's missing reports only if the upsert took effect. If the batch fails or the guard writes nothing, delete the new objects, release the slot and return 500 or 404. Otherwise delete the previous photo's objects, if any.
5. **Server: moderate.** The shared moderation helper checks both images. Apply the result with a stale-update guard:

| Result | Photo |
|---|---|
| unsafe (either image) | Objects deleted, `photo_key` NULL, `photo_status` `rejected`, reason shown to the visitor |
| not a bench, people or number plates, or a check failed | Stays `pending` with the reason; appears in the admin queue |
| otherwise | `published` |

The visit counts from step 4, whatever the verdict. A visit submission without a photo skips steps 2, 3, 5 and the object writes: it upserts the visit (`visited_at = now`, photo fields untouched) and clears missing reports in one guarded batch.

## UI

- **Map** (`home.tsx`, `bench-map.tsx`). Benches with `missing` true get a grey, slightly faded marker.
- **Bench drawer** (`home.tsx`). Opening a bench fetches `GET /api/benches/:id`.
  - Under the main photo, a row of thumbnails of published visit photos. Tapping one shows it in place of the main photo.
  - Meta line: "Added by Ada, November 2026 · Visited by 4, last in March 2026" (the visit part is omitted when there are none).
  - When `missing`: a warning alert, "Reported missing by N people".
  - Signed in, not visited: primary button **"I've been here"**, opening a sheet with an optional "Add a photo" and **"Save visit"**.
  - Signed in, visited: "Visited, December 2026" with a menu: *Visited again* (photo-less submission), *Update photo* (opens the sheet), *Remove visit*. If the user's own photo is pending or rejected, its status and reason are shown here.
  - Signed in: ghost button **"Bench missing?"** with a confirmation dialog; afterwards it reads "Thanks, flagged as missing". The v1 report form stays; it covers the bench's visit photos too, and users can mention a photo in the reason.
  - Admin: each visit photo, when shown large, has "Remove photo" with confirmation.
- **`/me`.** Tabs: **Added** (the v1 list, with a `gone` badge "No longer there") and **Visited** (bench thumbnail, visit month, and a photo status badge when the visit has a photo). Each visited row can remove the visit.
- **`/admin`.** New card kinds alongside v1's held and reported benches:
  - **Held visit photo**: photo with thumbnail inset (as v1), visitor name, reason. Approve or Reject the photo; Ban the visitor.
  - **Flagged as missing**: bench photo, number of reports, month of last visit. Mark as gone, or Clear flag.
  - Reported benches also show the bench's published visit photos, each with "Remove photo".
- **Copy.** UK English, as v1.

## Units

Server modules take their dependencies as arguments, as in v1, and are framework-free.

| Unit | File | Responsibility |
|---|---|---|
| Moderation check (moved) | `app/.server/moderation/check.ts` | `checkImages(moderator, main, thumb)`: the helper moved out of `upload.ts`, unchanged in behaviour; used by bench and visit uploads |
| Visit repository (new) | `app/.server/visits.ts` | Guarded upserts with and without a photo (each clearing missing reports in the same batch), delete, list for a bench, list for a user, stale-guarded photo status updates, held-photo queue items |
| Missing repository (new) | `app/.server/missing.ts` | Guarded flag, missing revision, revision-guarded mark-as-gone and clear, flagged-bench queue items |
| Visit service (new) | `app/.server/visit-upload.ts` | The visit photo flow above |
| Bench repository (changed) | `app/.server/benches.ts` | Derived fields in the bbox query; bench detail projection |
| Photo access (changed) | `app/.server/access.ts` | Visit lookup and the access table; one-day cache |
| Lifecycle (changed) | `app/.server/lifecycle.ts` | Changes to v1 items 3 to 5; visit photo approve, reject and remove |
| Types (changed) | `app/.server/types.ts` | `gone` status; `Visit`, `VisitPhotoStatus` |

## Error handling

| Situation | Behaviour |
|---|---|
| Visit or flag on a bench that is not published, or by a user who is suspended or deleted mid-request | 404 (suspended users are already refused with 403 by `requireUser`) |
| Only one of `main` and `thumb` sent | 400 |
| Photo fails validation | 400 with a readable message; nothing written, the visit is not recorded |
| Rate limit hit | 429 with reset time; the user can still save the visit without a photo |
| R2 write fails | Written objects deleted, slot released; 500; visit unchanged; existing photo kept |
| D1 batch fails after R2 write | New objects deleted, slot released; 500; visit unchanged |
| Deleting old or removed photo objects from R2 fails | Logged and ignored, as v1; the objects are unreachable because no row references their key |
| Moderation errors or times out | Photo stays `pending` for review; visit counts |
| Verdict arrives for a replaced or decided photo | Guarded update matches nothing; verdict discarded (except unsafe on its own key) |
| Admin acts on a queue item that has changed | No change; admin told to reload |
| Remove a visit that does not exist | 204 |
| Flag a bench already flagged by this user | 200 with `already_flagged` |

## Testing

Integration tests in the Workers runtime (local D1 and R2, fake moderator), one test file per new module, following the existing `test/` patterns and helpers:

- visit without a photo; visit with a photo; revisit without a photo keeps the photo
- revisit with a photo replaces it and the old R2 objects are gone
- each moderation result affects the photo only, and the visit still counts
- a stale verdict for a replaced photo changes nothing; unsafe on its own key rejects even after an approval
- a visit submission clears missing reports; a rejected visit submission (bench not published) does not; approving a held visit photo does not
- one missing report does not flag a bench; two do; a duplicate flag is idempotent
- visit and flag on `pending`, `rejected` and `gone` benches write nothing; removing a visit to a gone bench works
- a visit by a user suspended mid-request writes nothing
- photo access follows the access table, including a published visit photo on a pending bench and cache headers
- a visit photo takes an upload slot, failure gives it back, photo-less visits take none
- R2 or D1 failure during a visit upload leaves no new objects and an unchanged visit
- deleting a bench removes visitors' photo objects; deleting an account removes the user's visit photos and visit photos on the user's benches
- ban removes the user's visits, visit photo objects and missing reports, and leaves other people's visits
- mark-as-gone hides the bench from the bbox query; mark-as-gone with a stale revision changes nothing
- bench detail exposes no user ids, timestamps or unpublished photo keys of other users
- derived fields (`visitCount`, `lastVisited`, `missingCount`, `missing`) against seeded rows

Existing tests must keep passing; tests whose expectations change (cache header, `BenchStatus`) are updated. The pages are checked in a real browser with a locally inserted session and the fake moderator, as v1 was. `docs/architecture.md` and `docs/decision-log.md` are updated to describe visits.

## Out of scope

Location checks on visits, multiple visits per user per bench, multiple photos per visit, reports on individual visit photos, withdrawing a missing flag, comments on visits, per-user throttles on photo-less visits or missing flags, a retry queue for R2 deletions, and an admin UI to restore a gone bench (an admin can set the status in D1).
