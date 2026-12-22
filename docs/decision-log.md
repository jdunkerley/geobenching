# GeoBenching: decision log

Last updated: 2026-12-21, while adding bench visits.

Decisions are in the order they were made. Sections 1 and 2 are decisions you made or approved. Sections 3 and 4 are decisions made on your behalf while the build ran unattended; each says what it costs if it is wrong, so you can reverse any of them.

## 1. Product and platform decisions (yours)

| # | Decision | Alternatives considered | Why |
|---|---|---|---|
| 1 | "Safe photos" means content moderation, uploader privacy and upload security | Durability and backups as well | These three were the ones you chose |
| 2 | Anyone can view the map; sign-in is needed to add | Private, members only | Makes the map useful to share |
| 3 | Sized for friends and a hobby: tens of users, up to low thousands of benches, £0 target | Planning for public scale | Keeps everything on free tiers |
| 4 | Automated check, then publish; doubtful photos go to an admin queue | Approve everything by hand; publish everything and rely on reports | Fast for honest uploads without leaving the map unguarded |
| 5 | Google sign-in only | Email and password; several providers | No passwords to store and no email to send |
| 6 | Cloudflare for everything: Workers, D1, R2, Workers AI | Supabase; a small VPS | One free platform, one deploy |
| 7 | MapLibre with free OpenFreeMap tiles | Mapbox | No usage fees or API key |
| 8 | Design mockups before building, using coss ui | Build first, style later | You asked to see the screens first |
| 9 | Switch the app from SvelteKit to React Router | Keep SvelteKit and redo the mockups in another kit | coss ui is React-only, so the mockups could become the real UI |
| 10 | Screens approved as shown in `docs/mockups/`, with the pale `positron` map | Full-colour `liberty` map | You approved the screens as they were |
| 11 | Build with one subagent per task, each reviewed | Build inline in one session | You chose option 1 |

## 2. Design decisions in the approved spec

| # | Decision | Why |
|---|---|---|
| 12 | Resize photos in the browser; the server never decodes images | The free Workers plan allows about 10ms CPU per request |
| 13 | Strip metadata twice: browser canvas, then a server sanitiser | The browser step can be bypassed by a hostile client |
| 14 | Private R2 bucket; photos served through the Worker | Lets pending and rejected photos stay hidden |
| 15 | Sessions are random tokens with only a hash stored; 30 days | A database leak does not expose usable sessions |
| 16 | No email address or profile picture stored; scopes `openid profile` | Least personal data |
| 17 | Moderation sits behind a `Moderator` interface | The model can be swapped (for example for Claude Haiku) without touching the upload code |
| 18 | An upload is never published without a verdict; errors leave it pending | Fail safe |
| 19 | Two reports return a bench to the queue | One report alone is too easy to abuse |
| 20 | Public data: photo, location, note, display name, month and year | Exact times and user ids are not needed |
| 21 | Admins are made by editing the database | No admin-management UI to secure |
| 22 | Deletes and admin operations are page actions, not a REST `DELETE` | Fewer endpoints to protect |
| 23 | Tests exercise the server modules against real local D1 and R2, not the route files | The routes hold no logic |

## 3. Decisions made during the build

These came from the per-task reviews. In each case the plan's code was changed.

| # | Task | Decision | Why | Cost if wrong |
|---|---|---|---|---|
| 24 | Setup | Work on branch `build-v1` in the main folder, not a separate worktree | Dependencies and local Cloudflare state live there | The folder's files changed while the build ran |
| 25 | 6 | The live Workers AI trial was skipped; the moderator is written to the documented shape | Your Cloudflare credentials and sample photos were not available | The image format or the model's judgement may be wrong; see "Outstanding" |
| 26 | 3, 8–11 | Checks needing a real Google sign-in were replaced by a session inserted into the local database | No OAuth client existed | Sign-in bugs would only show at your check |
| 27 | 12 | Deploy was not attempted | It acts on your Cloudflare and Google accounts | None; it is waiting for you |
| 28 | 2 | The JPEG sanitiser keeps only an allowlist of segment types and rejects the rest | The planned version removed known metadata but let unknown segments carry hidden data | An unusual but valid JPEG is refused; browser-made JPEGs are unaffected |
| 29 | 3 | Failed Google sign-ins are logged (never codes or tokens); the account id claim is validated | A silent failure on an untried path would be hard to diagnose | None significant |
| 30 | 5 | Both the main photo and the thumbnail are moderated; the stricter verdict wins | The thumbnail is uploaded separately and shown publicly, so it could differ from the main photo | Two AI calls per upload, so twice the daily allowance used |
| 31 | 5 | Failure paths in the upload were guarded (a failed delete, a failed insert) | They could leave unsafe photos stored or photos with no record | None significant |
| 32 | 6 | Use the platform's native base64 encoding | A hand-written version risked the CPU limit on large photos | None |
| 33 | 7 | Missing or blank coordinates are refused | They were being read as 0, placing a bench at 0°, 0° | None |
| 34 | 7 | Oversized files are refused before being read; photo "not found" responses are not cached | Saves memory; a cached 404 would hide a photo after it is published | None |
| 35 | 8 | Approve only works on a bench that is still pending | Two admins acting at once could republish a rejected bench | None |
| 36 | 8 | Deletions change the database first, storage second | A failure the other way round leaves a live bench with no photo | A failed delete leaves an unreachable file in R2 that nothing cleans up |
| 37 | 8 | The ban target comes from the bench, and admins cannot be banned from the UI | The form field could be tampered with | Banning an admin needs a database edit |
| 38 | 9 | Map requests cancel their predecessors; a report is tied to the bench it was sent for | Late responses could show the wrong markers or the wrong "reported" message | None |
| 39 | 9 | The "base map unavailable" banner only shows if the map style fails to load | One failed tile was enough to show it permanently | If tiles fail later there is no banner |
| 40 | 10 | Picking a new photo clears the pin, and stale location lookups are ignored | Photo B could be uploaded at photo A's location | Retaking a photo means placing the pin again |
| 41 | 10 | Browser error text is replaced by plain messages; double taps cannot upload twice | Raw errors meant nothing to users | None |
| 42 | 11 | `/me` deletes only your own benches, even for an admin | An admin could delete anyone's bench there, bypassing the queue | See 46, which adds the proper take-down route |
| 43 | 11 | Suspended users cannot change their display name, but can still delete their account | The name is public | None |

## 4. Decisions made after the final whole-build review

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| 44 | The upload limit is counted in its own table, keyed by a one-way hash of the Google account id, kept for 24 hours | Deleting a bench, or deleting the account and signing in again, reset the limit; one script could use up the daily AI allowance | A hash of a deleted user's Google id is kept for up to 24 hours |
| 45 | A ban is recorded against the same hash and survives account deletion | A banned person could delete their account and return unbanned | The hash of a banned account is kept indefinitely. This changes "deleting your account removes everything" and the spec now says so |
| 46 | A report from an admin takes a bench down at once | After 42 there was no way for an admin to remove a published bench | An admin cannot file an ordinary single report |
| 47 | The admin queue shows the thumbnail as a small inset on the photo | Admins were approving a thumbnail they could not see | A small change to an approved screen |
| 48 | The map loads a larger area than the screen and does not reload inside it | Every pan ran a database query; a few dozen visitors could exhaust the free daily read allowance | Someone else's new bench inside the loaded area does not appear until you move or reload |
| 49 | The photo input no longer forces the camera | The approved text says "or choose one from your library", and library photos carry the location data | One extra tap to open the camera. This departs from the original spec wording |
| 50 | Coordinates are stored rounded to 5 decimal places (about 1 metre) | Full device precision is unnecessary | None meaningful |
| 51 | The fake moderator is ignored in production builds | A mis-set variable would publish every photo unchecked | Production cannot be smoke-tested with the fake |
| 52 | After uploading, "Back to the map" opens the map at the new bench | At the default UK view the new bench was not visible | None |
| 53 | The live moderation trial, with photos that must be refused, is a hard gate before sharing the site | If the model ignored the image it would still answer, probably "fine", for every photo | Launch waits on the trial |
| 54 | Smaller hardening: clearer failure when sign-in is not configured, cancelled sign-in returns to the map, malformed uploads get a 400, the ban is applied in one database batch, an extra CSP directive, the same-origin check has tests | Review findings | None |

## 5. Decisions made after the council review of pull request 1

Two independent reviewers (Claude Opus and GPT Sol) read the whole branch. These are the changes made in response.

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| 55 | The automated check's result is written only if the bench is still undecided | The check takes up to a minute; a rejection or ban made meanwhile was being overwritten, which could publish a bench whose photos were already deleted | None |
| 56 | An unsafe verdict always rejects, even over an approval made during the check, and even if the other image's check failed | Safety verdicts should never be lost to a race or a timeout | An admin who approved an in-flight photo is overruled by the model |
| 57 | An upload slot is reserved in one database statement before any storage or AI work, and given back if the upload fails | Parallel requests could all pass the limit check and use up the AI allowance | A failed release leaves one slot used for up to 24 hours |
| 58 | A bench can only be inserted while its owner is not suspended; bans target the Google account, not the row id; account creation checks the ban list in the same statement | Uploads already in flight, or an account deleted and recreated mid-ban, could slip past a ban | None |
| 59 | The 2 MB upload cap is enforced on the bytes actually read | A request without `Content-Length` skipped the cap | None |
| 60 | Expired upload-limit rows are pruned for everyone on each upload, not only for the uploader | A deleted user's hash could otherwise stay past the promised 24 hours | Rows of a site with no uploads at all stay until the next upload |
| 61 | The sanitiser checks the scan header and requires image data after it | A JPEG with an empty scan passed and would show as a broken image | None |
| 62 | Approving clears old reports and publishes in one transaction | A report filed just after approval could be erased | None |
| 63 | The deploy job gives the Cloudflare token only to the wrangler steps (two at the time; three since 67), and skips if `main` has moved on | Install scripts could read the token; an older run could deploy over a newer one | None |
| 64 | Round 2: the ban resolves the bench, its owner and the Google account in one query and tells the admin if there was nobody to ban; account deletion lists photos and deletes in one transaction; a report and its takedown are one transaction | Three remaining races between a slow request and a deletion, an upload or an approval | None |
| 65 | Round 3: Approve carries a revision of what the admin saw and fails with "reload" if the bench has since changed; waiting deploys all keep their place in the queue | An old queue tab could republish a bench and hide new reports; a burst of pushes could drop the newest deploy | An admin with a stale page has to reload before approving |
| 66 | After round 4: each takedown gives the bench a fresh token that Approve must match (migration `0003`); the queue is read in one transaction; the pin is locked while an upload is in progress; a browser that cannot draw the map gets a message | The four Minor findings left open by the final review round | None |

Left as designed: a library photo with no location data still takes its pin from the device's current position, shown with a "From your device" badge for the user to confirm.

Review findings that were looked at and left for later are listed, with reasons, in the final review. The main ones: route files have no tests of their own, old sessions are not pruned, and the map's 2,000-bench cap has no defined order.

## 6. Decisions made after pull request 1

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| 67 | `main` is protected, admins included: pull requests only, up to date, four required checks. CI now runs the tests and a migration safety check, and the deploy records a D1 Time Travel restore point before migrating (pull request 2) | CI never ran the tests, and migrations went straight to production unchecked | Every change, however small, needs a pull request and a green CI run |
| 68 | The migration check replays each file in one transaction, exactly as Wrangler sends it, against per-migration seed data, and refuses `PRAGMA foreign_keys = OFF` | The council review of pull request 2 showed that replaying outside a transaction missed the cascade a table rebuild causes on D1, and that seed data read from `main` would lock `main` once a table was added | The check models D1 in SQLite rather than running on D1 itself |
| 69 | Council rounds 2 and 3 on pull request 2: seeds of migrations on `main` are read from `main`, and every new migration is checked against a snapshot taken just before it, before its seed loads, with only its own allowances; a second replay validates the branch's seeds as `main` will have them; seeds may only insert. A migration may be edited only to a `SELECT 1;` "neutralised after restore" no-op, for recovery. `DEPLOY_PAUSED` stops deploys during a restore | Seed data and allowances could otherwise hide a migration's data loss, a broken seed could block every later pull request, and a restore needs a way to stop the bad migration running again | Recovering from a bad migration takes a pull request and a manual restore, in a set order |

## 7. Bench visits and missing benches

Spec: `superpowers/specs/2026-12-21-bench-visits-design.md`. Plan: `superpowers/plans/2026-12-21-bench-visits.md`.

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| 70 | Users can record one public visit per bench, optionally with one photo of their own, on the honour system; two "missing" flags from different users mark a bench "May be missing"; a visit clears the flags; an admin can mark a bench `gone` | Shows which benches are still enjoyed and which may have gone, without location checks | A visit proves nothing; anyone signed in can raise or clear flags |
| 71 | Published photos are cached for one day instead of one year | A photo that was taken down stayed in browser caches for a year | More photo requests reach the Worker |
| 72 | Bench status gains `gone`; the outcome of a check has its own type, `ModerationStatus`, so `gone` can never become a photo status | Visit photos reuse the bench moderation code | None |
| 73 | A bench upload whose bench is marked gone while its check runs is reported as not accepted: "This bench is no longer on the map." | Needs an approval, two flags and an admin decision within one check, but the type must still say something | The add page shows "Photo not accepted" in that case |
| 74 | A visit clears missing reports in the same batch with a `DELETE` that repeats the visit write's eligibility check; the missing revision is the bench's flag ids in order | Inside one transaction the repeated check is true exactly when the write happened, with no reliance on `changes()`; random flag ids make a cleared-and-reflagged bench look different even with the same count and times | None |
| 75 | If a visit photo's verdict cannot be written, the visit, objects and slot are kept and the photo waits in the queue with no reason; a verdict that arrives for a replaced or removed photo tells the visitor "This photo has since been replaced or removed." | The visit already counts once its batch commits; the queue lists undecided photos, as it does undecided benches | An admin may see a few undecided photos to approve by hand |
| 76 | Admin visit photo actions are keyed by the photo's key (fresh per upload) plus the state the admin saw; a visitor is banned only through a photo that is still pending, with the same subject-based ban and the same refusal to ban an admin. The actions and the queue cards ship before any route accepts a visit photo | One key names one upload, so a stale tab can never act on a newer photo or ban someone over a photo already decided; and no visit photo can exist that an admin cannot review or that a deletion or ban would leave behind | An admin who acts on an old page must reload |
| 77 | The queue's Reject, like Approve, carries the revision of the queue entry the admin saw and only rejects a bench that is still `pending` with that revision, compared in the rejecting statement; it deletes the photos only if it rejected, and otherwise changes nothing and asks the admin to reload | Since an admin can mark a bench `gone`, a Reject from an old page could otherwise overwrite that and delete the photos of a bench another admin had kept; and a bench approved and then reported again is pending again, so a card from its earlier stay could reject a queue entry nobody had reviewed | An admin who rejects from an old page must reload |
| 78 | A ban reads the keys of the user's bench photos and visit photos in the same batch that suspends the account and deletes the visits, then deletes both sets of objects, each failure logged and ignored | The bench photo keys were read in a separate query after the batch; if it failed, the visit photo objects whose keys were already known were never deleted | None |
| 79 | The new resource routes delegate the whole request to framework-free handlers in `bench-api.ts`; the request checks live in `http.ts`, which `guard.ts` now uses too | The tests cannot load React Router, so this is how route guards (origin, sign-in, suspension, methods, body cap) get tested | Two layers where v1 routes had one |
| 80 | The drawer lives in its own component and loads `GET /api/benches/:id` on open; actions update the marker in place through a handle on the map | The map keeps its loaded-area cache (decision 48), so without this a visit would not clear the faded marker until the view moved | A visitor's own map can briefly disagree with a fresh load for up to the area cache's minute |
| 81 | `/me` sends the note and photo key of a visited bench only when the user may view that bench; otherwise the row says "No longer on the map" | A visit outlives the bench's publication, and a taken-down bench's note or photo must not leak through someone's visit list | None |


## Outstanding: needs you

1. **Google OAuth client.** Done: created, and a real sign-in worked on the deployed site.
2. **Moderation trial.** Partly done: a photo with a face and a non-bench photo were both held for review on the live site. Still to do: confirm a real bench photo publishes.
3. **Deploy.** Done by hand: database, bucket, secrets and Worker are live. Still to do: confirm the automatic deploy on the first push to `main`.
4. **Phone test.** Still to do: camera, location, a real upload, and the console checks listed in the README.
5. **Merge.** The build is pull request 1, `build-v1` into `main`. Merging it triggers the first automatic deploy.

## Open questions for you

- Decision 45 keeps a hash for banned accounts indefinitely. Say if you would rather a ban ended with the account.
- Decision 49 removed the forced camera. Say if you would rather the camera opened directly.
- Decision 30 doubles AI use per upload. It can be dropped to the thumbnail only if the daily allowance becomes a problem.
