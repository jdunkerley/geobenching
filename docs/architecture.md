# GeoBenching: architecture

Last updated: 2026-12-21, while adding bench visits (spec: `superpowers/specs/2026-12-21-bench-visits-design.md`).

This describes the system as built. The original design is in `superpowers/specs/2026-11-19-geobenching-design.md`; the reasons behind the choices are in `decision-log.md`.

## What it is

A mobile-first web app. A signed-in user photographs a bench, confirms where it is, and uploads it. An automated check decides whether the photo is published, held for an admin, or rejected. Anyone can browse published benches on a map without signing in.

## Shape of the system

```mermaid
flowchart LR
  B[Browser<br/>React, MapLibre] -->|pages, API, photos| W[Cloudflare Worker<br/>React Router app]
  B -->|map tiles, fonts| T[OpenFreeMap]
  B -->|sign-in redirect| G[Google OAuth]
  W -->|token exchange| G
  W --> D[(D1<br/>SQLite)]
  W --> R[(R2<br/>private bucket)]
  W --> A[Workers AI<br/>vision model]
```

Everything server-side is one Cloudflare Worker. It server-renders the pages, runs the loaders and actions, serves the API, and streams photos out of R2. There is no separate backend and no public bucket.

| Part | Technology | Notes |
|---|---|---|
| App framework | React Router 8, framework mode, React 19 | Built with `@cloudflare/vite-plugin`; entry is `workers/app.ts` |
| UI | coss ui components (copied into `app/components/ui/`), Tailwind v4 | The screens began as approved mockups; see `mockups/` |
| Map | MapLibre GL JS 6, OpenFreeMap `positron` style | Loaded only in the browser, through `app/lib/maplibre.ts` |
| Database | Cloudflare D1 | Binding `DB`; schema in `migrations/` |
| Photo storage | Cloudflare R2 | Binding `PHOTOS`; private; two objects per bench |
| Moderation | Workers AI vision model, for photos and text | Binding `AI`; behind the `Moderator` and `TextChecker` interfaces |
| Sign-in | Google OAuth through the `arctic` library | Scopes `openid profile`; secrets `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Tests | Vitest inside the Workers runtime | `@cloudflare/vitest-plugin`, real local D1 and R2 |

The free Workers plan allows about 10ms of CPU per request. That is why images are resized in the browser and the server only checks their structure. Calls to D1, R2 and Workers AI are waiting time, not CPU time.

## Code layout

```
workers/app.ts              Worker entry: hands every request to React Router
app/root.tsx                Root middleware (session to user, nonce, headers), root loader, HTML shell
app/entry.server.tsx        Server render; sets the Content Security Policy in production builds
app/routes.ts               Route table
app/routes/                 Pages and resource routes (thin: authenticate, parse, delegate)
app/.server/                All business logic; never bundled for the browser
app/lib/                    Browser-side helpers and small shared pure functions
app/components/             bench-map, bench-drawer, confirm-dialog, pin-picker, app-header, and ui/ (coss)
migrations/                 D1 schema
test/                       One test file per server module
scripts/moderation-trial.mjs  Manual trial of the vision model
```

### Server modules (`app/.server/`)

Each module has one job and takes what it needs (`D1Database`, `R2Bucket`, `Moderator`) as arguments, so the tests call it directly with the real local bindings.

| Module | Responsibility |
|---|---|
| `types.ts` | `User`, `Bench`, `Verdict`, `Moderator` and related types |
| `auth/session.ts` | Create, validate and invalidate sessions; only a SHA-256 hash of the token is stored |
| `auth/users.ts` | Create or find the user for a Google account; set the display name |
| `auth/google.ts` | Google OAuth client; check that sign-in is configured |
| `auth/cookies.ts` | The session cookie and the two short-lived OAuth cookies |
| `context.ts` | Request-scoped values: the current user and the CSP nonce |
| `guard.ts` | `bindings`, `currentUser`, `requireUser`, `requireAdmin`, `requireSignedIn`, `requireSameOrigin`; built on `http.ts` |
| `http.ts` | Framework-free request checks (same origin, signed in, admin), the 405 response and the capped multipart read |
| `bench-api.ts` | The bench detail, visit and missing-flag resource routes, as plain functions of a `Request` |
| `input.ts` | Pure parsing: numbers, bounding boxes, the same-origin comparison, the capped body reader |
| `jpeg.ts` | JPEG sanitiser: validates structure, keeps only an allowlist of segments, drops all metadata |
| `photos.ts` | Put, get and delete objects in R2 |
| `benches.ts` | All bench SQL: the bounding-box query with visit and missing counts, and the bench detail (`getBenchDetail`) |
| `visits.ts` | All visit SQL: guarded visit writes that clear missing reports in the same batch, removal, stale-guarded photo status updates, lists for a user and for the review queue |
| `missing.ts` | Missing flags: the guarded flag, the queue revision, revision-guarded "Mark as gone" and "Clear flag", the flagged-bench queue |
| `subject.ts` | The "subject key": a SHA-256 hash of the Google account id |
| `ratelimit.ts` | 20 uploads per subject per 24 hours: a slot is reserved in the `uploads` table in one statement before any storage or AI work |
| `moderation/` | `decide` (verdict to a `ModerationStatus`), `combineVerdicts`, `checkImages` (both images of one upload; used by bench uploads, and by visit photo uploads in `visit-upload.ts`), `parseVerdict`, the Workers AI moderator, the fake moderator, `getModerator`. For text: `checkText` (bench notes and display names: the fixed rules in `text-rules.ts`, then the AI), `parseTextVerdict`, the Workers AI text checker, the fake text checker, `getTextChecker` |
| `upload.ts` | `createBench`: the whole upload pipeline |
| `visit-upload.ts` | `submitVisit`: a visit submission, with the whole visit photo pipeline when a photo is sent |
| `my-visits.ts` | The /me Visited rows: never sends the photo key or note of a bench the user may not view |
| `access.ts` | Who may see a photo (bench photos, then visit photos), and serving it with the right cache headers |
| `reports.ts` | Reporting a bench; the admin queue query |
| `lifecycle.ts` | Remove a bench, approve, reject, ban, delete account; remove a visit; approve, reject and remove visit photos; ban a visitor. Every deletion lists the visit photos it makes unreachable in the same transaction and deletes them afterwards |

Only `guard.ts`, `context.ts` and `auth/cookies.ts` import the framework or `cloudflare:workers`. Everything else is framework-free.

### Routes

| Route | Access | What it does |
|---|---|---|
| `/` | public | Full-screen map of published benches (grey and faded when reported missing); `?bench=<id>` opens a bench's drawer (admins can open a gone bench); drawer with the photo, visit photos, who added it and how many visits it has; signed-in users record or remove a visit, add a photo, flag the bench as missing or report it; admins can remove a visit photo |
| `/add` | signed in | Photo, location pin, optional note; uploads and shows the outcome |
| `/me` | signed in (suspended users too) | Display name; Added and Visited tabs (bench status, visit month, visit photo status); delete a bench, remove a visit, delete the account |
| `/admin` | admin | Review queue: held and reported benches (with their published visit photos), held visit photos, benches flagged missing; approve, reject, remove, mark as gone, clear flag, ban; contact messages (reply by email, then delete) |
| `/privacy`, `/terms` | public | Privacy policy and terms of use (static pages, linked under the button on the map; signed out, the link says signing in accepts the terms); written for UK GDPR |
| `/contact` | public | Private contact form for privacy requests, complaints and anything else; messages are stored in `contact_messages`, shown and deleted on `/admin`, pruned after a year; 3 attempts a minute per account, or per IP when signed out (rate limiting binding), 10 a day per Google account and 500 a day across anonymous senders, counted from `contact_sends`; the inbox pages 50 at a time |
| `/auth/google`, `/auth/google/callback` | public | OAuth start and finish |
| `/auth/logout` | POST | Ends the session |
| `GET /api/benches?bbox=w,s,e,n` | public | GeoJSON of published benches in the box, at most 2,000, with visit count, last visit month and the missing flag |
| `POST /api/benches` | signed in, not suspended | Multipart upload |
| `POST /api/benches/:id/report` | signed in, not suspended | Report with a reason |
| `GET /api/benches/:id` | public (admins also see gone benches) | Drawer data: counts, the 20 latest visits, and the caller's own visit and flag; never cached |
| `POST /api/benches/:id/visit` | signed in, not suspended | Visit submission, with both photo sizes or neither |
| `DELETE /api/benches/:id/visit` | signed in (suspended users too) | Removes the caller's visit and its photo |
| `POST /api/benches/:id/missing` | signed in, not suspended | Flags the bench as missing |
| `GET /photos/:key/:size` | by status | Streams `main` or `thumb` from R2 |

## Data model

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ benches : adds
  users ||--o{ reports : files
  benches ||--o{ reports : receives
  users ||--o{ visits : makes
  benches ||--o{ visits : receives
  users ||--o{ missing_reports : files
  benches ||--o{ missing_reports : receives
  users |o--o{ contact_messages : sends
  users { text id PK
          text google_sub UK
          text display_name
          text role
          int banned }
  sessions { text id_hash PK
             text user_id FK
             int expires_at }
  benches { text id PK
            text user_id FK
            real lat
            real lng
            text note
            text photo_key UK
            text status
            text moderation_reason
            text queue_token
            int created_at }
  reports { text id PK
            text bench_id FK
            text user_id FK
            text reason }
  uploads { text id PK
            text subject_key
            int created_at }
  banned_subjects { text subject_key PK
                    int created_at }
  visits { text bench_id PK
           text user_id PK
           int visited_at
           text photo_key UK
           text photo_status
           text moderation_reason }
  missing_reports { text id UK
                    text bench_id PK
                    text user_id PK
                    int created_at }
  contact_messages { text id PK
                     text topic
                     text reply_to
                     text message
                     text user_id FK
                     int created_at }
  contact_sends { text id PK
                  text sender_key
                  int created_at }
```

- Deleting a user removes their sessions, benches, reports, visits and missing reports; deleting a bench removes its reports, visits and missing reports (`ON DELETE CASCADE`).
- `contact_sends` logs one row per contact message sent, keyed by subject key or `anonymous`, and is pruned after 24 hours (on each send and each `/admin` load). The contact caps count it rather than the inbox, so deleting a message, or deleting and recreating an account, frees no quota.
- `uploads` and `banned_subjects` deliberately have no link to `users`. They are keyed by a one-way hash of the Google account id so that the upload limit survives deleting a bench or an account, and a ban survives deleting the account. Upload rows are pruned after 24 hours.
- No email address from Google or profile picture is stored. The only email addresses held are the reply addresses people type into the contact form.
- `contact_messages.user_id` is set to NULL when the sender deletes their account (`ON DELETE SET NULL`), so a request can still be answered. Messages are deleted by an admin once dealt with, and any older than a year are pruned on the next send or when `/admin` loads.
- R2 holds `<photo_key>/main.jpg` and `<photo_key>/thumb.jpg` for bench photos, and will hold visit photos the same way once users can upload them (Task 5 of the visits plan). The key is random, fresh per upload, and unrelated to the bench id.
- Bench status is `pending`, `published`, `rejected` or `gone`. Only an admin sets `gone`, for a bench that is no longer there: it leaves the map but keeps its photos. A visit photo has its own status, `pending`, `published` or `rejected`, typed `ModerationStatus`, which never includes `gone`. A `CHECK` keeps a visit's `photo_key` and `photo_status` consistent: a stored photo is pending or published, and a rejected photo has no key.

## Main flows

### Sign-in

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Worker
  participant G as Google
  B->>W: GET /auth/google
  W-->>B: redirect to Google, set state and PKCE cookies (10 min)
  B->>G: consent
  G-->>B: redirect to /auth/google/callback?code&state
  B->>W: callback
  W->>G: exchange code (PKCE)
  W->>W: find or create user, create session
  W-->>B: set session cookie (30 days), redirect
```

On every request the root middleware reads the session cookie, looks up the hashed token in D1, and puts the user (or null) in request context. Role and suspension are therefore re-read on each request.

### Upload

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Worker
  participant R as R2
  participant D as D1
  participant A as Workers AI
  B->>B: read EXIF GPS or device location, user confirms pin
  B->>B: canvas resize to main (1600px) and thumb (400px), which drops metadata
  B->>W: POST /api/benches (main, thumb, lat, lng, note)
  W->>W: same-origin, signed in, sizes, coordinates, note length
  W->>W: sanitise both JPEGs
  W->>A: check the note, if there is one (refused: 400, nothing stored)
  W->>D: reserve an upload slot (atomic)
  W->>R: store both objects
  W->>D: insert bench as pending, if the owner is not suspended
  W->>A: moderate main and thumb
  W->>D: set status from the stricter verdict, unless someone decided meanwhile
  W-->>B: published, pending or rejected
```

| Verdict | Result |
|---|---|
| unsafe (either image) | `rejected`; photos deleted |
| not a bench, or people or number plates visible | stays `pending`; goes to the admin queue |
| a check errors or times out, and neither image came back unsafe | stays `pending` |
| the note check errors or times out, and the photo would be published | stays `pending` |
| otherwise | `published` |

The bench is inserted as `pending` and only an explicit clean verdict publishes it, so any failure leaves it unpublished.

The check can take up to a minute, and the bench is already in the admin queue during that time. Its result is only written if the bench is still undecided: a rejection, ban or deletion made meanwhile stands. The one exception is an unsafe verdict, which always rejects. A failed upload (storage error, suspended owner) gives its slot back.

### Visit

A visit submission is `POST /api/benches/:id/visit`, with or without a photo. The visit is written by one guarded statement (bench published, visitor not suspended) and, in the same batch, clears the bench's missing reports. Without a photo nothing else happens: no upload slot, no storage, no AI. With a photo:

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Worker
  participant R as R2
  participant D as D1
  participant A as Workers AI
  B->>B: resize to main and thumb (no location step)
  B->>W: POST /api/benches/:id/visit (main, thumb)
  W->>W: sizes, both or neither, sanitise both JPEGs
  W->>D: reserve an upload slot (shared with bench photos)
  W->>R: store both objects under a new key
  W->>D: one batch: read the old key, upsert the visit as pending, clear missing reports
  W->>R: delete the old photo's objects
  W->>A: moderate main and thumb
  W->>D: record the verdict for this key only
  W-->>B: the photo's outcome and the bench's new counts
```

| Verdict | Photo |
|---|---|
| unsafe (either image) | Objects deleted, key forgotten, status `rejected` with the reason; applies even over an approval made during the check |
| not a bench, people or number plates, or a check failed | Stays `pending` with the reason; goes to the admin queue |
| otherwise | `published` |

The visit counts whatever the verdict. A verdict for a photo that has since been replaced, removed or decided changes nothing. If the verdict cannot be written, the photo stays `pending` with no reason and appears in the admin queue. A failed storage or database write deletes the new objects, gives the slot back and leaves the visit and its earlier photo as they were. Removing a visit deletes the row and then its photo, whatever the bench's status.

### Browsing

The map asks `/api/benches` for a box somewhat larger than the screen, rounded so nearby views share a URL, and does not ask again while the view stays inside that box. Markers cluster in the browser. A newer request cancels an older one. Opening a bench fetches its detail, trying once more on failure; only a 404 closes the drawer. A response for a bench the user has since left is not shown, but still updates its marker. After a visit, a flag or an admin action the marker is updated in place from the response (counts, missing) or removed, without reloading the area, and the change is laid over every area response for two minutes, so a slow or cached response cannot bring back the old marker. Other people see the change on their next load; the area response is cached for a minute.

### Moderation after publishing

- A signed-in user can report a published bench once. Two reports return it to `pending`.
- A report from an admin returns it to `pending` at once. This is the admin take-down route.
- In the queue an admin sees the main photo and the thumbnail, then approves, rejects (photos deleted) or bans the uploader (all their benches rejected).
- Approval only works on a bench that is still `pending` and unchanged since the admin's page loaded (same reason, same reports). A stale approve cannot republish something another admin just rejected, or something that has been reported again since.
- Rejection, like approval, only works on a bench that is still `pending` and unchanged since the admin's page loaded. A stale reject cannot overwrite a bench another admin has just approved or marked gone, or reject a bench that has since been approved and reported again, or delete its photos; it asks the admin to reload.
- Visit photos have no reports. Held and undecided visit photos appear in the queue, where an admin approves or rejects them or bans the visitor. Any published visit photo can be removed by an admin from the bench drawer or from a reported bench's card. After "Mark as gone" the queue links to the bench (`/?bench=<id>`), whose drawer admins can still open. Each action requires the state the admin saw (pending to approve or reject, published to remove) and otherwise asks the admin to reload.
- A bench flagged missing by two or more people appears in the queue. "Mark as gone" takes it off the map (status `gone`, photos kept); "Clear flag" deletes the flags. Both require the flags the admin saw, identified by their ids.
- Deleting a bench deletes its visitors' photos. Deleting an account deletes the user's visit photos and the visit photos on the user's benches. A ban deletes the user's visits, visit photos and flags; other people's visits to the banned user's benches stay, hidden with the now-rejected bench. The keys of the user's bench and visit photos are read in the ban's own batch, so the objects are deleted even if the database fails afterwards.

## Security and privacy

| Concern | How it is handled |
|---|---|
| Sessions | Random 32-byte token in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie; only its hash is stored; 30 days |
| Cross-site requests | Every action first checks that the `Origin` header matches the site |
| Authorisation | Every loader and action calls a guard; `/me` acts only on the signed-in user's own data; the ban target is derived from the bench, not from the form |
| Photo metadata | Removed twice: canvas re-encoding in the browser, then the server sanitiser, which keeps only an allowlist of JPEG segments and rejects anything unknown |
| Photo access | `/photos` looks the key up as a bench photo, then as a visit photo. Bench photo: published or gone is public and cached for a day; pending is the owner or an admin, never cached; rejected or unknown is 404. Visit photo: published on a published or gone bench is public; published on a pending or rejected bench, or pending, is the visitor or an admin, never cached; anything else is 404 |
| Public data | Photo, location (rounded to about 1 metre), note, display name, month and year. Never user ids or exact times |
| Content Security Policy | Scripts limited to the site plus a per-request nonce; images and connections limited to the site and the tile host. Applied in production builds |
| Abuse | 20 uploads a day per person, reserved atomically so parallel requests cannot exceed it; the request body is capped at 2 MB as it is read, with or without a `Content-Length`; suspended users cannot upload or report; the fake moderator cannot be enabled in a production build |
| Failure order | Destructive operations change the database first and storage second, so a failure can leave an unreachable R2 object but never a live record pointing at a deleted photo |

## Testing

- `npm test` runs 266 tests in the Workers runtime against local D1 and R2, including injected failures (R2 delete failing, insert failing, moderator throwing).
- The pages were checked in a real browser during the build, using a session inserted into the local database and the fake moderator.
- Page route modules have no automated tests of their own; they only parse input and call the tested server modules. The bench API resource routes hand the request to `bench-api.ts`, whose tests send real requests, including cross-site, signed-out, suspended and unsupported-method ones.

## Known limits

- **Moderation is slow and only lightly tried.** On the live model a photo with a face and a non-bench photo were both judged correctly, but full-size photos took 40 to 65 seconds. The limit is 60 seconds, so some clean uploads will time out and be held for review. No real bench has yet been published end to end.
- **Sign-in has had one real round trip**, by the owner, on the deployed site.
- **CPU time on the free plan is unmeasured.** An upload parses a multipart body, sanitises two images and base64-encodes them.
- **The automatic deploy has not run yet.** The site was deployed by hand; the first push to `main` is the deploy job's first run.
- A published photo stays in the browser cache of anyone who has already seen it for up to a day after it is taken down. Copies fetched before the one-day change was deployed keep their one-year lifetime.
- A bench added by someone else inside the area the map has already loaded does not appear until the view moves or the page reloads.
- Notes and display names are not moderated automatically.
- Local `npm run dev` needs `npx wrangler login`, because the Workers AI binding only exists remotely.
- Visits are on the honour system: nothing checks that the visitor was there, and anyone signed in can flag a bench missing or clear the flags by visiting.

## Protecting data

- `main` is protected: changes arrive through pull requests (admins included), the branch must be up to date, and four checks must pass: Biome and types (including a build), Tests, Migration safety and Secret scan.
- **Tests** run the whole suite in the Workers runtime on every push, including the deletion, cascade and failure-injection tests.
- **Migration safety** (`scripts/check-migrations.mjs`, `npm run check:migrations`). On a branch it compares with `main`; on a push to `main` it compares with the commit before the push.
  - Migrations already on `main` may not change. New ones are named `NNNN_name.sql` and sort after them, so the order matches Wrangler's.
  - Each file ends its last statement with `;` (Wrangler appends its own `INSERT`) and does not open or close transactions (D1 runs each file as one).
  - Anything that drops, deletes, updates, replaces or renames needs a `-- data-safety: <reason>` comment. `PRAGMA foreign_keys = OFF` is refused: inside D1's transaction it does nothing.
  - The upgrade is replayed in SQLite with foreign keys on, each file in one transaction exactly as Wrangler sends it. After each migration its seed file `test/fixtures/seed/<migration>.sql` is loaded. Every table, column and seeded row from `main`'s schema must survive the new migrations, and every table must end with seed rows.
  - **Never rebuild a table that others reference with `ON DELETE CASCADE`** (create new, copy, drop, rename). On D1, `DROP TABLE` deletes the child rows even with `defer_foreign_keys`. Add columns instead. The replay catches this.
  - A migration that adds a table or column adds its seed file, named after the migration, in the same pull request. Seed files may only contain `INSERT INTO` statements.
  - Seeds of migrations already on `main` are read from `main` for the survival check, so an edit to one only takes effect once merged. A second replay loads every seed exactly as the branch has it, so a broken seed fails its own pull request rather than every later one.
  - Intended removals: `-- data-safety-allow: <table>` or `<table>.<column>` exempts exactly those from the survival check; everything else is still checked.
- **Restore point.** When migrations are pending, the deploy job records a D1 Time Travel bookmark and writes the restore command into the job summary before migrating; if it cannot, nothing is migrated. Deploys with nothing to migrate skip this. Time Travel keeps 7 days of history on the free plan, 30 on paid.
- **Undoing a bad migration.** Work in this order, so no deploy can re-run the bad migration while you restore.
  1. Pause deploys: set the repository variable `DEPLOY_PAUSED` to `true` (Settings > Secrets and variables > Actions > Variables). Then cancel every unfinished CI run on `main`, including runs still in their checks, and wait until none is queued or in progress.
  2. Prepare the recovery pull request. Replace the bad migration's whole body with `SELECT 1;` and the comment `-- data-safety: neutralised after restore <bookmark>`; this is the only edit to an existing migration the check accepts, and the check then replays the no-op as production will. In the same pull request, delete that migration's seed file, moving any rows that fit the earlier schema into an earlier seed, and revert code that depends on the schema being undone. Get it green.
  3. Restore: run the command from the bad deploy's job summary. This returns the whole database to that moment: every write since then is lost, not only the migration's. The live Worker must work with the restored schema; if it does not, deploy the recovery pull request's code by hand first.
  4. Unset `DEPLOY_PAUSED`, then merge the recovery pull request; its push deploys, applying the no-op. If you merged while still paused, open the CI run for that push and choose "Re-run all jobs"; the deploy job only runs for pushes, so starting the workflow by hand does not deploy. Write the corrected migration as a new file afterwards.
- **A migration that fails on D1.** D1 rolls the file back, so there is nothing to restore, but every later deploy would retry it before deploying code. Neutralise it as in step 2 (the bookmark can be the failed run's id) and merge; no pause or restore is needed. If several migrations were pending, the files before the failing one may already have been applied: check the deploy log and `npx wrangler d1 migrations list geobenching --remote`, and treat any of those that did harm as a bad migration above.
