# GeoBenching: design

Date: 2026-11-19
Status: approved. Revised on 2026-11-19 after the design mockups: the app framework changed from SvelteKit to React Router so that the coss ui mockups become the real UI. Revised again at the end of the build to record decisions made during implementation; these are marked "(build decision)" and explained in `docs/decision-log.md`. The system as built is described in `docs/architecture.md`.

## Purpose

GeoBenching is a mobile-first web app. A signed-in user photographs a bench with their phone and uploads it with a location. Everyone, signed in or not, can browse a map of all published benches.

## Decisions and constraints

| Topic | Decision |
|---|---|
| Scale | Friends and hobby: tens of users, hundreds to low thousands of benches |
| Cost | £0 on free tiers; optional custom domain (about £10 a year) |
| Visibility | Public read; sign-in required to add |
| Login | Google sign-in only; no passwords, no email sending |
| Moderation | Automated check on upload; clean photos publish at once, uncertain ones go to an admin queue |
| Photo safety | Content moderation, uploader privacy and upload security all in scope |
| Platform | Cloudflare: Workers, D1, R2, Workers AI |
| Map | MapLibre GL JS with OpenFreeMap tiles (`positron` style) |
| UI | React Router (framework mode) with coss ui components and Tailwind |

## Architecture

One React Router application in framework mode, built with `@cloudflare/vite-plugin` and deployed as a single Cloudflare Worker with static assets. Pages are server-rendered; loaders and actions run in the Worker. Bindings:

- `DB`: D1 database (SQLite).
- `PHOTOS`: R2 bucket, private (no public bucket URL).
- `AI`: Workers AI.
- Secrets: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.

The free Workers plan allows roughly 10ms of CPU per request. This rules out decoding or re-encoding images in the Worker, so resizing happens in the browser and the server does only cheap structural checks. Calls to D1, R2 and Workers AI are I/O and do not count against CPU time.

### Units

Each unit has one job and is testable on its own.

| Unit | Location | Responsibility | Depends on |
|---|---|---|---|
| Auth | `app/.server/auth/` | Google OAuth flow (using the `arctic` library), session create/validate/destroy | `DB` |
| JPEG sanitiser | `app/.server/jpeg.ts` | Pure function: validate JPEG structure, strip metadata segments, return clean bytes or an error | nothing |
| Moderator | `app/.server/moderation/` | Interface `moderate(image) -> verdict`; Workers AI implementation; fake for tests | `AI` |
| Bench repository | `app/.server/benches.ts` | All bench SQL: create, set status, bounding-box query, delete | `DB` |
| Photo store | `app/.server/photos.ts` | Put, get and delete objects in R2 | `PHOTOS` |
| Rate limiter | `app/.server/ratelimit.ts` | Per-user daily upload count | `DB` |
| Client image prep | `app/lib/image.ts` | Read EXIF GPS, resize to main and thumbnail JPEGs via canvas | browser only |
| Bench map | `app/components/bench-map.tsx` | MapLibre map of published benches with clustering; reports which bench was tapped | MapLibre |
| Pin picker | `app/components/pin-picker.tsx` | Small MapLibre map with one draggable pin | MapLibre |

## Screens

The screen designs were approved as working mockups built with coss ui, and those mockups are the starting point for the real UI. Screenshots are in `docs/mockups/`.

- **Map (`/`).** Full-screen map with a floating header (logo and account menu) and a large "Add a bench" button at the bottom, which reads "Sign in to add a bench" for signed-out visitors. Tapping a marker opens a bottom drawer with the photo, the note, who added it and when, and a report button for signed-in users. Reporting asks for a short reason.
- **Add a bench (`/add`).** Three numbered steps on one page: photo, location (a small map with a draggable pin and a badge saying where the location came from), and an optional note with a character counter. A fixed button submits. The result is shown as one of four panels: on the map, waiting for review, not accepted, or daily limit reached.
- **My benches (`/me`).** Display name, the user's benches with a status badge and the reason for any that are held or rejected, delete buttons with confirmation, and account deletion.
- **Review queue (`/admin`).** One card per pending bench with the photo, why it is held or what was reported, approve and reject buttons, and a ban option in an overflow menu.

## Data model (D1)

```sql
CREATE TABLE users (
  id            TEXT PRIMARY KEY,          -- random UUID
  google_sub    TEXT NOT NULL UNIQUE,      -- Google account id
  display_name  TEXT NOT NULL,             -- chosen by the user, shown publicly
  role          TEXT NOT NULL DEFAULT 'user',   -- 'user' | 'admin'
  banned        INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

CREATE TABLE sessions (
  id_hash     TEXT PRIMARY KEY,            -- SHA-256 of the session token
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);

CREATE TABLE benches (
  id                 TEXT PRIMARY KEY,     -- random UUID
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lat                REAL NOT NULL,
  lng                REAL NOT NULL,
  note               TEXT,                 -- optional, max 280 chars
  photo_key          TEXT NOT NULL,        -- random, unrelated to bench id
  status             TEXT NOT NULL,        -- 'pending' | 'published' | 'rejected'
  moderation_reason  TEXT,
  created_at         INTEGER NOT NULL
);
CREATE INDEX benches_geo ON benches (status, lat, lng);
CREATE INDEX benches_user ON benches (user_id);

CREATE TABLE reports (
  id          TEXT PRIMARY KEY,
  bench_id    TEXT NOT NULL REFERENCES benches(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  UNIQUE (bench_id, user_id)
);
```

Two further tables have no link to `users` (build decision). `uploads (id, subject_key, created_at)` counts uploads for the daily limit, and `banned_subjects (subject_key, created_at)` records bans. Both are keyed by a SHA-256 hash of the Google account id, so the limit survives deleting a bench or an account and a ban survives deleting the account. Upload rows are removed after 24 hours.

We do not store the user's email address or Google profile picture. One photo per bench. R2 holds two objects per bench: `<photo_key>/main.jpg` and `<photo_key>/thumb.jpg`.

Admins are created by setting `role = 'admin'` directly in D1; there is no UI for it.

## Routes

| Route | Access | Purpose |
|---|---|---|
| `/` | public | Full-screen map of published benches |
| `/add` | signed in | Take or pick a photo, confirm the pin, add a note, submit |
| `/me` | signed in | Own benches with status; delete a bench; change display name; delete account |
| `/admin` | admin | Pending queue, reports, approve/reject, ban user |
| `/auth/google`, `/auth/google/callback`, `/auth/logout` | public | OAuth flow |
| `GET /api/benches?bbox=w,s,e,n` | public | GeoJSON of published benches in the box, capped at 2,000 features, `Cache-Control: public, max-age=60` |
| `POST /api/benches` | signed in | Upload (multipart: `main`, `thumb`, `lat`, `lng`, `note`) |
| `POST /api/benches/:id/report` | signed in | Report a bench |
| `GET /photos/:key/:size` | see below | Serve a photo from R2 |

Deleting a bench, renaming, deleting the account and all admin operations are React Router actions on `/me` and `/admin`.

## Upload flow

1. **Client.** The user picks a photo with `<input type="file" accept="image/*">`, so phones offer both the camera and the photo library (build decision: the `capture` attribute was removed, because library photos are the ones that carry location data). The client reads EXIF GPS if present; otherwise it asks for browser geolocation. The user confirms or drags the pin on a map.
2. **Client.** The image is drawn to a canvas and exported twice as JPEG: main (longest edge 1600px, quality 0.8) and thumbnail (longest edge 400px). Canvas export drops EXIF.
3. **Server: gatekeeping.** Reject unless: valid session, user not banned, `Origin` header matches the site, fewer than 20 uploads by this person in the last 24 hours (counted in `uploads`, so deleted benches still count), main at most 1.5 MB, thumbnail at most 150 KB, latitude and longitude in range, note at most 280 characters.
4. **Server: sanitise.** Both files go through the JPEG sanitiser. It requires the SOI marker, walks the segment structure, drops every `APPn` and `COM` segment (EXIF, XMP, ICC, comments), rejects any segment type that is not on a short allowlist of image-data segments (build decision), requires a frame header with dimensions within limits, and requires the file to end at EOI with no trailing bytes. Anything that fails is rejected with 400.
5. **Server: store.** Write both objects to R2 under a new random `photo_key` and insert the bench with status `pending`.
6. **Server: moderate.** Call the moderator with both the main image and the thumbnail and combine the two answers into the stricter verdict (build decision: the thumbnail is uploaded separately and shown publicly). Apply the verdict (below) and update the row. Coordinates are stored rounded to 5 decimal places.
7. **Response.** The client is told the outcome: published, held for review, or rejected with the reason.

If moderation errors or times out, the bench stays `pending` and appears in the admin queue. Uploads never publish without a verdict.

## Moderation

The moderator interface:

```ts
type Verdict = {
  isBench: boolean;
  unsafe: boolean;          // nudity, violence, hateful or otherwise inappropriate content
  hasPeopleOrPlates: boolean; // identifiable faces or vehicle number plates
};
interface Moderator { moderate(jpeg: Uint8Array): Promise<Verdict>; }
```

The Workers AI implementation sends the image to a vision model with a prompt asking for exactly this JSON. Unparseable output is treated as an error.

| Verdict | Result |
|---|---|
| `unsafe` | Status `rejected`; photos deleted from R2; reason shown to uploader |
| not `isBench`, or `hasPeopleOrPlates` | Stays `pending`; goes to admin queue; uploader told it is awaiting review |
| otherwise | Status `published` |

**Reports.** Any signed-in user can report a published bench once. A bench with 2 or more reports returns to `pending` until an admin reviews it. A report from an admin returns it to `pending` at once (build decision: this is the admin take-down route). The review queue shows both the main photo and the thumbnail. Admin can approve, reject (which deletes the photos) or ban the uploader (which sets all their benches to `rejected`).

**Known risk.** The quality of the Workers AI vision model on this task is untested, and the live trial was not run during the build. If the model ignored the image it would still return an answer, so the trial must include photos that should be refused, and must pass before the site is shared. The first implementation step for this unit is a manual trial against a small set of sample images. If it is unreliable, the interface lets us swap in another provider (for example Claude Haiku) without touching the upload flow.

## Privacy

- Metadata is removed twice: by canvas re-encoding in the browser and by the server sanitiser.
- Public data per bench: photo, location, note, display name, and the month and year added. Exact timestamps are not exposed.
- The `/add` page shows a short notice: avoid photographing people, and think twice before pinning a bench at your own home.
- Users can delete any of their benches, and delete their account, which removes their benches, photos, sessions and reports. Two things outlive that (build decision): the hashed account id in `uploads` for up to 24 hours, and, if the account was banned, the hashed account id in `banned_subjects`, so that deleting the account does not lift the ban.

## Security

- **Sessions.** A random 32-byte token in a cookie that is `HttpOnly`, `Secure`, `SameSite=Lax`; only its SHA-256 hash is stored. Sessions last 30 days. OAuth uses `state` and PKCE.
- **CSRF.** Every action, on pages and on API routes, starts with an explicit check that the `Origin` header matches the site. This does not rely on any framework default. Session cookies are `SameSite=Lax` as a second layer.
- **Photo serving.** `/photos/:key/:size` looks up the bench by `photo_key`. Published photos are served to anyone with `Cache-Control: public, max-age=31536000, immutable`. Pending photos are served only to the owner or an admin, with `Cache-Control: private, no-store`. Rejected photos no longer exist. All responses set `Content-Type: image/jpeg` and `X-Content-Type-Options: nosniff`.
- **Headers.** A Content Security Policy restricting scripts to the site itself plus a per-request nonce for the framework's inline hydration scripts, with image and connect sources limited to the site and the tile provider.
- **Abuse.** The per-user daily upload limit and the size caps above. Banned users cannot upload or report.

## Error handling

| Situation | Behaviour |
|---|---|
| No location available | The user must place the pin by hand; submit is disabled until they do |
| Upload fails validation | 400 with a specific, user-readable message |
| Rate limit hit | 429 with the time the limit resets |
| R2 write fails | 500; no bench row is created |
| Moderation fails | Bench stays `pending`; user told it is awaiting review |
| Map tiles fail to load | Bench markers still render; a banner says the base map is unavailable |

## Testing

- **Unit (Vitest):** JPEG sanitiser against fixtures (clean JPEG, JPEG with EXIF GPS, PNG renamed to `.jpg`, truncated file, JPEG with trailing bytes, oversized dimensions); verdict-to-status mapping; bounding-box query construction; rate limiter.
- **Integration (Vitest with `@cloudflare/vitest-plugin`):** the server modules behind the routes, run in the Workers runtime against local D1 and R2 with the fake moderator. Route modules only parse input and delegate. Covered: upload happy path, each rejection path, photo access rules for pending versus published, report threshold, account deletion cascade.
- **Manual:** sign-in and the full upload flow on a real phone (iOS Safari and Android Chrome), since camera capture and geolocation cannot be covered well by automated tests.

## Out of scope for v1

Comments, ratings, multiple photos per bench, duplicate-bench detection, automatic face blurring, offline support, native apps, and sign-in providers other than Google.
