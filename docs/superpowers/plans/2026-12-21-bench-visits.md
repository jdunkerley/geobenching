# Bench Visits and Missing Benches Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a signed-in user record a public visit to a bench (optionally with their own photo) and flag a bench as missing, so the map shows which benches are still enjoyed and which may have gone.

**Architecture:** Two new D1 tables (`visits`, `missing_reports`) and a new bench status `gone`. New framework-free server modules (`visits.ts`, `missing.ts`, `visit-upload.ts`, `http.ts`, `bench-api.ts`, `my-visits.ts`, `moderation/check.ts`) take `D1Database` / `R2Bucket` / `Moderator` as arguments and are tested inside the Workers runtime. Route modules stay thin: the three new resource routes hand the request to `bench-api.ts`, which is tested with real `Request` objects. The map and drawer update a bench in place from action responses.

**Tech Stack:** React Router 8 (framework mode, React 19), Cloudflare Workers, D1, R2, Workers AI, MapLibre GL JS 6, coss ui, Tailwind v4, Vitest 4 with `@cloudflare/vitest-plugin`, Biome 2.

**Spec:** `docs/superpowers/specs/2026-12-21-bench-visits-design.md`. Read it before starting any task. `docs/architecture.md` describes the system as built; `docs/decision-log.md` gives the reasons. The v1 plan (`docs/superpowers/plans/2026-11-19-geobenching.md`) still mentions SvelteKit in places and is stale: follow the code.

## Global Constraints

Every task's requirements include this section.

**From the spec**

- One visit per user per bench (`PRIMARY KEY (bench_id, user_id)`); visiting again updates `visited_at` and may replace the photo. At most one photo per visit.
- No proof of visit: no location is sent or stored with a visit.
- `MISSING_THRESHOLD = 2`: two or more `missing_reports` rows from different users mark a bench "May be missing". Only a visit submission clears them (plus an admin's "Mark as gone" or "Clear flag"). Moderation verdicts and admin photo actions never clear them.
- Public visit data: visitor display name, month and year of the visit (`YYYY-MM`), and the photo once `published`. Never expose user ids, exact timestamps, other users' moderation reasons or keys of unpublished photos.
- Bench detail lists the 20 most recent visits (`VISIT_LIST_LIMIT = 20`) publicly; admins get every visit and also get `gone` benches.
- Published photos (bench and visit) are served with `Cache-Control: public, max-age=86400`; private photos with `private, no-store`; unknown keys are 404 with `no-store`. Every photo response keeps `Content-Type: image/jpeg` and `X-Content-Type-Options: nosniff`.
- Bench detail responses use `Cache-Control: private, no-store`.
- Visit photo uploads use v1's `LIMITS`, `sanitiseJpeg`, `reserveUpload` / `releaseUpload` (the same 20 a day as bench photos) and the 2 MB capped body read. Visits without a photo and missing flags take no slot.
- `ModerationStatus` is `'pending' | 'published' | 'rejected'` and never includes `gone`. `BenchStatus` gains `gone`; only an admin sets it.
- Eligibility to visit or flag (bench `published`, user exists and `banned = 0`) is part of the SQL statement that writes the row. Nothing written means 404.
- Destructive operations change D1 first and R2 second. R2 deletion failures are logged and ignored.
- Transactional reads and writes use one D1 `batch`.
- Stale admin actions return 409 and change nothing.
- Every mutation calls the same-origin check first. Visit submission and flagging refuse suspended users (403); removing your own visit allows suspended users; admin actions require an admin. Each resource route answers only its listed methods and returns 405 otherwise.
- UK English in user-facing copy. User text is rendered only as React text children. Never `dangerouslySetInnerHTML` or `innerHTML`.

**From the codebase (v1 rules that still apply)**

- Files under `app/.server/` use relative imports only (no `~/`). Only `guard.ts`, `context.ts` and `auth/cookies.ts` may import `react-router` or `cloudflare:workers`, and tests never import those three files.
- Formatting: `app/.server/**`, `test/**` and `scripts/**` use tabs, single quotes, no trailing commas, 140 columns. Everything else under `app/` uses two spaces and double quotes. Run `npm run check:fix` before checking.
- Tests must not rely on a clean database: create fresh users and benches with random ids in each test and assert only on those.
- Timestamps are integer milliseconds since the epoch.

**Process**

- One task = one pull request into the protected `main`. Each PR must pass all four required checks: **Biome and types** (`npx biome ci`, `npm run typecheck`, `npm run build`), **Tests** (`npm test`), **Migration safety** (`node scripts/check-migrations.mjs`), **Secret scan** (gitleaks).
- Start each task from an up-to-date `main` after the previous task's PR has merged: `git switch main && git pull && git switch -c visits/<n>-<slug>`. If the `bench-visits` branch (the spec and this plan) has not merged yet, branch Task 1 from `bench-visits` instead.
- Every PR is reviewed by a council before merge. Fix findings on the same branch and push; merge only when the checks are green and the council is done.
- Commit messages end with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. PR descriptions end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

## Running the checks locally

Every task ends with these. All must pass before the commit.

```bash
npm run check:fix
npx biome ci
npm run typecheck
npm run build
npm test
git fetch origin
npm run check:migrations
npm run secrets
```

`npm run secrets` needs gitleaks installed (`winget install Gitleaks.Gitleaks`); the pre-commit hook also runs it on staged changes.

## Local browser check

Tasks 4, 6 and 7 change pages. Check them in a real browser with the fake moderator, as v1 was checked.

1. `.dev.vars` contains `FAKE_MODERATION=1` (see `.dev.vars.example`). Run `npx wrangler login` once (the AI binding is remote-only), then `npm run db:local`.
2. Outside the repository, create `local-sessions.mjs`:

```js
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const people = [
	['local-ada', 'Ada', 'user'],
	['local-grace', 'Grace', 'admin'],
	['local-tom', 'Tom', 'user']
];
let sql = '';
for (const [id, name, role] of people) {
	const token = randomBytes(32).toString('base64url');
	const hash = createHash('sha256').update(token).digest('hex');
	sql += `INSERT OR IGNORE INTO users (id, google_sub, display_name, role, banned, created_at) VALUES ('${id}', 'sub-${id}', '${name}', '${role}', 0, 0);\n`;
	sql += `INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ('${hash}', '${id}', 9999999999999);\n`;
	console.log(`${name}: session=${Buffer.from(JSON.stringify(token)).toString('base64')}`);
}
writeFileSync('local-sessions.sql', sql);
```

3. Run `node local-sessions.mjs`, then from the repository `npx wrangler d1 execute geobenching --local --file <path>/local-sessions.sql`.
4. `npm run dev`. In the browser's developer tools (Application > Cookies, `http://localhost:5173`) add a cookie named `session` with the printed value for the person you want to be. Switch people by changing the cookie.
5. Add two or three benches through `/add` as Ada so the map has something to visit.

## File map

```
migrations/0004_visits.sql                 NEW  visits and missing_reports tables (Task 1)
test/fixtures/seed/0004_visits.sql         NEW  INSERT-only seed rows for both tables (Task 1)
app/.server/types.ts                       MOD  BenchStatus + 'gone'; ModerationStatus; VisitPhotoStatus; Visit (Task 1)
app/.server/moderation/check.ts            NEW  checkImages(): the moderation helper moved out of upload.ts (Task 1)
app/.server/moderation/decide.ts           MOD  returns ModerationStatus (Task 1)
app/.server/upload.ts                      MOD  uses checkImages; ModerationStatus results; 'gone' fallback (Task 1)
app/.server/access.ts                      MOD  one-day cache, 'gone' public (Task 1); visit photo branch (Task 5)
app/.server/visits.ts                      NEW  visit repository (Task 2)
app/.server/missing.ts                     NEW  missing-flag repository (Task 2)
app/.server/benches.ts                     MOD  derived counts in the bbox query; getBenchDetail (Task 2)
app/.server/visit-upload.ts                NEW  submitVisit(): the visit photo flow (Task 3)
app/.server/lifecycle.ts                   MOD  removeVisit (Task 3); deletes, ban and admin visit-photo actions (Task 4)
app/components/confirm-dialog.tsx          NEW  shared confirmation dialog (Task 4)
app/routes/admin.tsx                       MOD  loader, action intents and cards (Task 4); "Open bench" link after "Mark as gone" (Task 6)
app/.server/http.ts                        NEW  framework-free request checks and capped form read (Task 5)
app/.server/guard.ts                       MOD  uses http.ts (Task 5)
app/.server/bench-api.ts                   NEW  handlers for the three new resource routes (Task 5)
app/routes/api.benches.detail.ts           NEW  GET /api/benches/:id (Task 5)
app/routes/api.benches.visit.ts            NEW  POST and DELETE /api/benches/:id/visit (Task 5)
app/routes/api.benches.missing.ts          NEW  POST /api/benches/:id/missing (Task 5)
app/routes/api.benches.ts                  MOD  bbox features gain counts; capped read from http.ts (Task 5)
app/routes.ts                              MOD  registers the three routes (Task 5)
app/lib/format.ts                          MOD  describeBench() (Task 6)
app/components/bench-map.tsx               MOD  counts on features, grey faded missing markers, updateBench handle with overrides (Task 6)
app/components/bench-drawer.tsx            NEW  the bench drawer: photos, visit list, missing, report, admin remove (Task 6)
app/routes/home.tsx                        MOD  uses BenchDrawer and the map handle; ?bench=<id> opens a drawer (Task 6)
app/.server/my-visits.ts                   NEW  listMyVisits(): /me rows that never leak a hidden bench (Task 7)
app/routes/me.tsx                          MOD  Added / Visited tabs, remove visit, copy (Tasks 1 and 7)
app/routes/add.tsx                         MOD  daily-limit copy (Task 7)
test/helpers.ts                            MOD  makeBench (Task 1); visitRow, missingCount (Task 2); quietly, recordingBucket, photoKeysOf, slowModerator, storedObjects (Task 3)
test/check.test.ts, visits.test.ts, missing.test.ts, visit-upload.test.ts, visit-lifecycle.test.ts, http.test.ts,
bench-api.test.ts, format.test.ts, my-visits.test.ts                              NEW
test/schema.test.ts, access.test.ts, upload.test.ts, benches.test.ts              MOD
docs/architecture.md, docs/decision-log.md MOD  in every task that changes behaviour
```

Dependency graph of the new server modules (no cycles): `visits.ts` ← `missing.ts` ← `benches.ts` ← `access.ts`; `visit-upload.ts` → `visits.ts`, `moderation/check.ts`, `upload.ts` (for `LIMITS`); `bench-api.ts` → `http.ts`, `benches.ts`, `missing.ts`, `lifecycle.ts`, `visit-upload.ts`; `my-visits.ts` → `access.ts`, `visits.ts`.

## Tasks

| # | Title | Pull request scope |
|---|---|---|
| 1 | Schema, statuses and the shared moderation check | Migration 0004 + seed, `gone` and `ModerationStatus`, `moderation/check.ts`, one-day photo cache |
| 2 | Visit and missing repositories, bench counts and detail | `visits.ts`, `missing.ts`, `benches.ts` |
| 3 | Visit upload service and visit removal | `visit-upload.ts`, `removeVisit` |
| 4 | Lifecycle, admin actions and review queue cards | Deletes and bans clean up visits, admin visit-photo and missing actions, `confirm-dialog.tsx`, `/admin` cards |
| 5 | API routes and visit photo access | `http.ts`, `bench-api.ts`, three routes, bbox fields, `access.ts` |
| 6 | Map markers and bench drawer, with the `?bench` deep link | `bench-map.tsx`, `bench-drawer.tsx`, `home.tsx`, "Open bench" on `/admin` |
| 7 | My benches tabs and add-page copy | `my-visits.ts`, `me.tsx`, `add.tsx` |

Nothing that lets users create a visit photo (Task 5's routes, Task 6's drawer) deploys before deletion and ban clean-up and the admin review cards (Task 4), so every visit photo can be reviewed and cleaned up from the moment it can exist.

---

### Task 1: Schema, statuses and the shared moderation check

Adds the two tables (nothing uses them yet), the `gone` status and the `ModerationStatus` type, moves the moderation helper to a shared module, and shortens the published-photo cache to one day. Everything that switches on bench status handles `gone`.

**Files:**
- Create: `migrations/0004_visits.sql`
- Create: `test/fixtures/seed/0004_visits.sql`
- Create: `app/.server/moderation/check.ts`
- Modify: `app/.server/types.ts`
- Modify: `app/.server/moderation/decide.ts`
- Modify: `app/.server/upload.ts`
- Modify: `app/.server/access.ts`
- Modify: `app/routes/me.tsx` (the `STATUS` table only)
- Modify: `test/helpers.ts`
- Test: `test/check.test.ts` (new), `test/schema.test.ts`, `test/access.test.ts`, `test/upload.test.ts`
- Docs: `docs/architecture.md`, `docs/decision-log.md`

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `type BenchStatus = 'pending' | 'published' | 'rejected' | 'gone'`
  - `type ModerationStatus = 'pending' | 'published' | 'rejected'`; `type VisitPhotoStatus = ModerationStatus`
  - `interface Visit { benchId: string; userId: string; visitedAt: number; photoKey: string | null; photoStatus: VisitPhotoStatus | null; moderationReason: string | null }`
  - `checkImages(moderator: Moderator, main: Uint8Array, thumb: Uint8Array): Promise<CheckResult>` with `CheckResult = { status: ModerationStatus; reason: string | null }`, in `app/.server/moderation/check.ts`
  - `decide(v: Verdict): { status: ModerationStatus; reason: string | null }`
  - `UploadResult`'s `created.status` is `ModerationStatus`
  - `canViewPhoto` treats `gone` like `published`; published photos are cached `public, max-age=86400`
  - Test helper `makeBench(status?: BenchStatus, owner?: User): Promise<{ id: string; photoKey: string; owner: User }>`: a bench row only, no R2 objects; lat 1, lng 1, note `'A bench'`, created 2026-11-19
  - Tables `visits` and `missing_reports` exactly as in the spec

- [ ] **Step 1: Write the failing tests for the shared check**

Create `test/check.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { checkImages } from '../app/.server/moderation/check';
import { CLEAN } from '../app/.server/moderation/fake';
import type { Moderator, Verdict } from '../app/.server/types';

const main = new Uint8Array([1]);
const thumb = new Uint8Array([2]);

/** Answers the main image and the thumbnail separately. */
const split = (forMain: Verdict | Error, forThumb: Verdict | Error): Moderator => ({
	async moderate(jpeg: Uint8Array) {
		const answer = jpeg === main ? forMain : forThumb;
		if (answer instanceof Error) throw answer;
		return answer;
	}
});

const quietly = async <T>(fn: () => Promise<T>): Promise<T> => {
	const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		return await fn();
	} finally {
		spy.mockRestore();
	}
};

describe('checkImages', () => {
	it('publishes only when both images are clean', async () => {
		expect(await checkImages(split(CLEAN, CLEAN), main, thumb)).toEqual({ status: 'published', reason: null });
	});

	it('holds when either image is not clearly a bench or may show people', async () => {
		expect((await checkImages(split(CLEAN, { ...CLEAN, isBench: false }), main, thumb)).status).toBe('pending');
		expect((await checkImages(split({ ...CLEAN, hasPeopleOrPlates: true }, CLEAN), main, thumb)).status).toBe('pending');
	});

	it('rejects when either image is unsafe, even if the other check failed', async () => {
		const result = await quietly(() => checkImages(split(new Error('down'), { ...CLEAN, unsafe: true }), main, thumb));
		expect(result.status).toBe('rejected');
	});

	it('holds for review when a check failed and nothing came back unsafe', async () => {
		const result = await quietly(() => checkImages(split(CLEAN, new Error('down')), main, thumb));
		expect(result).toEqual({ status: 'pending', reason: expect.stringMatching(/unavailable/) });
	});
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run test/check.test.ts`
Expected: FAIL, cannot resolve `../app/.server/moderation/check`.

- [ ] **Step 3: Add the types**

In `app/.server/types.ts` replace the line `export type BenchStatus = 'pending' | 'published' | 'rejected';` with:

```ts
/** `gone` is set only by an admin, for a bench that is no longer there. It leaves the map but keeps its photos. */
export type BenchStatus = 'pending' | 'published' | 'rejected' | 'gone';
/** What the automated check or an admin can decide about one uploaded photo. Never `gone`. */
export type ModerationStatus = 'pending' | 'published' | 'rejected';
export type VisitPhotoStatus = ModerationStatus;
```

and append to the end of the file:

```ts
export interface Visit {
	benchId: string;
	userId: string;
	visitedAt: number;
	photoKey: string | null;
	photoStatus: VisitPhotoStatus | null;
	moderationReason: string | null;
}
```

- [ ] **Step 4: Type `decide` with `ModerationStatus`**

In `app/.server/moderation/decide.ts` replace `import type { BenchStatus, Verdict } from '../types';` with `import type { ModerationStatus, Verdict } from '../types';`, and replace `export function decide(v: Verdict): { status: BenchStatus; reason: string | null } {` with `export function decide(v: Verdict): { status: ModerationStatus; reason: string | null } {`.

- [ ] **Step 5: Create the shared check**

Create `app/.server/moderation/check.ts` (the body is the private `moderate()` from `upload.ts`, unchanged in behaviour):

```ts
import type { ModerationStatus, Moderator, Verdict } from '../types';
import { combineVerdicts, decide } from './decide';

export interface CheckResult {
	status: ModerationStatus;
	reason: string | null;
}

/**
 * Checks both images of one upload, bench or visit photo. Any unsafe verdict rejects, even if the other check
 * failed. Otherwise a failed check holds the photo for review, and only two clean verdicts publish it.
 */
export async function checkImages(moderator: Moderator, main: Uint8Array, thumb: Uint8Array): Promise<CheckResult> {
	const settled = await Promise.allSettled([moderator.moderate(main), moderator.moderate(thumb)]);
	const verdicts: Verdict[] = [];
	for (const result of settled) {
		if (result.status === 'fulfilled') verdicts.push(result.value);
		else console.error('Moderation failed', result.reason);
	}
	const unsafe = verdicts.find((v) => v.unsafe);
	if (unsafe) return decide(unsafe);
	const [first, second] = verdicts;
	if (!first || !second) {
		return { status: 'pending', reason: 'The automated check was unavailable, so it is waiting for review.' };
	}
	return decide(combineVerdicts(first, second));
}
```

- [ ] **Step 6: Run the check tests**

Run: `npx vitest run test/check.test.ts`
Expected: 4 tests PASS.

- [ ] **Step 7: Write the failing upload test for the `gone` fallback**

In `test/upload.test.ts`, add inside `describe('createBench', ...)` after the test `'reports the outcome as rejected when the owner deleted the bench during the check'`:

```ts
	it('reports a bench an admin marked gone during the check as no longer on the map', async () => {
		const user = await makeUser();
		const moderator = slowModerator(async () => {
			await env.DB.prepare("UPDATE benches SET status = 'gone' WHERE user_id = ?").bind(user.id).run();
		});
		const result = await createBench(deps(moderator), user, input());
		expect(result).toMatchObject({ kind: 'created', status: 'rejected', message: 'This bench is no longer on the map.' });
	});
```

Run: `npx vitest run test/upload.test.ts`
Expected: the new test FAILS (status is `gone`, message undefined).

- [ ] **Step 8: Switch the bench upload to the shared check**

Edit `app/.server/upload.ts`:

1. Replace the imports with:

```ts
import { applyModeration, getBench, insertBench, setBenchStatus } from './benches';
import { sanitiseJpeg } from './jpeg';
import { checkImages } from './moderation/check';
import { deletePhotos, putPhoto } from './photos';
import { releaseUpload, reserveUpload } from './ratelimit';
import type { ModerationStatus, Moderator, User } from './types';
```

2. In `UploadResult`, replace `status: BenchStatus;` with `status: ModerationStatus;`.
3. Replace `const MESSAGES: Record<BenchStatus, string> = {` with `const MESSAGES: Record<ModerationStatus, string> = {`, and after the closing `};` of `MESSAGES` add:

```ts
/** An admin marked the bench gone while its check was still running. Practically unreachable, but typed. */
const GONE_MESSAGE = 'This bench is no longer on the map.';
```

4. Replace `const outcome = await moderate(deps.moderator, main.bytes, thumb.bytes);` with `const outcome = await checkImages(deps.moderator, main.bytes, thumb.bytes);`.
5. Replace the last three statements of `createBench`:

```ts
	const current = await getBench(deps.db, benchId);
	const status = current?.status ?? 'rejected';
	return { kind: 'created', benchId, status, message: MESSAGES[status] };
```

with:

```ts
	const current = (await getBench(deps.db, benchId))?.status ?? 'rejected';
	if (current === 'gone') return { kind: 'created', benchId, status: 'rejected', message: GONE_MESSAGE };
	return { kind: 'created', benchId, status: current, message: MESSAGES[current] };
```

6. Delete the whole private `moderate()` function and its doc comment at the end of the file (it now lives in `moderation/check.ts`).

Run: `npx vitest run test/upload.test.ts test/decide.test.ts`
Expected: all PASS.

- [ ] **Step 9: Write the failing access tests**

In `test/access.test.ts`:

1. Add to `describe('canViewPhoto', ...)`:

```ts
	it('lets anyone see the photo of a bench that is gone', () => {
		expect(canViewPhoto({ status: 'gone', userId: 'o' }, null)).toBe(true);
	});
```

2. Replace the test `'serves a published photo publicly with immutable caching'` with:

```ts
	it('serves a published photo publicly, cached for one day', async () => {
		const { bench } = await upload();
		const res = await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'thumb');
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('image/jpeg');
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
		await res.arrayBuffer();
	});

	it('serves the photo of a bench that is gone publicly', async () => {
		const { bench } = await upload();
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		const res = await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'main');
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
		await res.arrayBuffer();
	});
```

Run: `npx vitest run test/access.test.ts`
Expected: the three new or changed tests FAIL.

- [ ] **Step 10: Shorten the cache and treat `gone` as public**

Replace `app/.server/access.ts` with:

```ts
import { getBenchByPhotoKey } from './benches';
import { getPhoto } from './photos';
import type { Bench, PhotoSize, User } from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** One day, so a photo that is taken down leaves browser caches within a day. */
const PUBLIC_CACHE = 'public, max-age=86400';
const PRIVATE_CACHE = 'private, no-store';

const isPublicBench = (status: Bench['status']) => status === 'published' || status === 'gone';

export function canViewPhoto(bench: Pick<Bench, 'status' | 'userId'>, viewer: User | null): boolean {
	if (isPublicBench(bench.status)) return true;
	if (bench.status === 'pending') {
		return viewer !== null && (viewer.id === bench.userId || viewer.role === 'admin');
	}
	return false;
}

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export async function servePhoto(db: D1Database, bucket: R2Bucket, viewer: User | null, key: string, size: string): Promise<Response> {
	if (!UUID.test(key) || (size !== 'main' && size !== 'thumb')) return notFound();
	const bench = await getBenchByPhotoKey(db, key);
	if (!bench || !canViewPhoto(bench, viewer)) return notFound();
	const object = await getPhoto(bucket, key, size as PhotoSize);
	if (!object) return notFound();
	return new Response(object.body, {
		headers: {
			'content-type': 'image/jpeg',
			'x-content-type-options': 'nosniff',
			'cache-control': isPublicBench(bench.status) ? PUBLIC_CACHE : PRIVATE_CACHE
		}
	});
}
```

Run: `npx vitest run test/access.test.ts`
Expected: all PASS.

- [ ] **Step 11: Handle `gone` on `/me`**

In `app/routes/me.tsx` replace the `STATUS` constant with:

```tsx
const STATUS: Record<
  Bench["status"],
  {
    label: string;
    variant: "success" | "warning" | "error" | "secondary";
  }
> = {
  published: { label: "On the map", variant: "success" },
  pending: { label: "Waiting for review", variant: "warning" },
  rejected: { label: "Not accepted", variant: "error" },
  gone: { label: "No longer there", variant: "secondary" },
};
```

Run: `npm run typecheck`
Expected: no errors. (Nothing else switches exhaustively on `BenchStatus`: `add.tsx` only sees `ModerationStatus` from the upload result, and the admin queue lists `pending` benches only.)

- [ ] **Step 12: Write the migration**

Create `migrations/0004_visits.sql`. Keep comments free of semicolons and quotes; the migration check requires the trailing semicolon and refuses transaction control and destructive statements.

```sql
-- Bench visits and missing flags. Adds two tables and changes nothing that already exists.
-- A visit is one user's visit to one bench, with at most one current photo. A fresh random photo_key per
-- upload names its two R2 objects and identifies that upload for stale-update checks.
CREATE TABLE visits (
  bench_id           TEXT NOT NULL REFERENCES benches(id) ON DELETE CASCADE,
  user_id            TEXT NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  visited_at         INTEGER NOT NULL,   -- ms since epoch, set on each visit submission
  photo_key          TEXT UNIQUE,        -- NULL when the visit has no current photo
  photo_status       TEXT,               -- pending, published, rejected or NULL
  moderation_reason  TEXT,
  PRIMARY KEY (bench_id, user_id),
  CHECK (photo_status IS NULL OR photo_status IN ('pending', 'published', 'rejected')),
  -- a stored photo is pending or published, a rejected photo has no stored objects, no photo means no status
  -- (SQLite passes a CHECK that evaluates to NULL, hence the explicit IS NOT NULL)
  CHECK ((photo_key IS NOT NULL AND photo_status IS NOT NULL AND photo_status IN ('pending', 'published'))
      OR (photo_key IS NULL AND (photo_status IS NULL OR photo_status = 'rejected')))
);
CREATE INDEX visits_bench   ON visits (bench_id, visited_at);
CREATE INDEX visits_user    ON visits (user_id);
CREATE INDEX visits_pending ON visits (photo_status);

-- One flag per user per bench saying the bench seems to be missing. A visit to the bench clears them all.
CREATE TABLE missing_reports (
  id          TEXT NOT NULL UNIQUE,     -- random UUID per flag, the queue revision is built from these
  bench_id    TEXT NOT NULL REFERENCES benches(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (bench_id, user_id)
);
CREATE INDEX missing_reports_user ON missing_reports (user_id);
```

- [ ] **Step 13: Write the seed**

Create `test/fixtures/seed/0004_visits.sql` (plain `INSERT INTO` only; it builds on the users and benches seeded by `0003_queue_token.sql`):

```sql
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
```

Run: `git fetch origin && npm run check:migrations`
Expected: `New: 0004_visits.sql.` then `Migration safety check passed: migrations are append-only and every seeded row survives.`

- [ ] **Step 14: Add the bench helper and write the schema tests**

In `test/helpers.ts` replace the two import lines with:

```ts
import { env } from 'cloudflare:workers';
import { insertBench, setBenchStatus } from '../app/.server/benches';
import type { BenchStatus, Role, User } from '../app/.server/types';
```

and append:

```ts
/** A bench row in the given status, with no photo objects in R2. Created 2026-11-19 at lat 1, lng 1. */
export async function makeBench(status: BenchStatus = 'published', owner?: User): Promise<{ id: string; photoKey: string; owner: User }> {
	const user = owner ?? (await makeUser({ displayName: 'Owner' }));
	const id = crypto.randomUUID();
	const photoKey = crypto.randomUUID();
	await insertBench(env.DB, { id, userId: user.id, lat: 1, lng: 1, note: 'A bench', photoKey, now: Date.UTC(2026, 10, 19) });
	if (status !== 'pending') await setBenchStatus(env.DB, id, status, null);
	return { id, photoKey, owner: user };
}
```

Replace `test/schema.test.ts` with:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { makeBench, makeUser } from './helpers';

const insertVisit = (benchId: string, userId: string, photoKey: string | null, status: string | null) =>
	env.DB.prepare('INSERT INTO visits (bench_id, user_id, visited_at, photo_key, photo_status, moderation_reason) VALUES (?, ?, ?, ?, ?, NULL)')
		.bind(benchId, userId, Date.now(), photoKey, status)
		.run();

const insertFlag = (benchId: string, userId: string) =>
	env.DB.prepare('INSERT INTO missing_reports (id, bench_id, user_id, created_at) VALUES (?, ?, ?, ?)')
		.bind(crypto.randomUUID(), benchId, userId, Date.now())
		.run();

const count = async (sql: string, value: string) => (await env.DB.prepare(sql).bind(value).first<{ n: number }>())!.n;

describe('schema', () => {
	it('has the migrated tables and enforces foreign keys', async () => {
		const tables = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>();
		const names = tables.results.map((r) => r.name);
		expect(names).toEqual(
			expect.arrayContaining(['users', 'sessions', 'benches', 'reports', 'uploads', 'banned_subjects', 'visits', 'missing_reports'])
		);

		const user = await makeUser();
		await env.DB.prepare('INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(`h-${user.id}`, user.id, 1).run();
		await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
		const left = await env.DB.prepare('SELECT 1 FROM sessions WHERE user_id = ?').bind(user.id).first();
		expect(left).toBeNull();
	});

	it('allows only consistent visit photo states', async () => {
		const bench = await makeBench();
		const valid: Array<[boolean, string | null]> = [
			[true, 'pending'],
			[true, 'published'],
			[false, null],
			[false, 'rejected']
		];
		const invalid: Array<[boolean, string | null]> = [
			[true, null],
			[true, 'rejected'],
			[false, 'pending'],
			[false, 'published'],
			[true, 'gone'],
			[false, 'gone']
		];
		for (const [hasKey, status] of valid) {
			const user = await makeUser();
			await insertVisit(bench.id, user.id, hasKey ? crypto.randomUUID() : null, status);
		}
		for (const [hasKey, status] of invalid) {
			const user = await makeUser();
			await expect(insertVisit(bench.id, user.id, hasKey ? crypto.randomUUID() : null, status)).rejects.toThrow(/CHECK constraint failed/);
		}
	});

	it('allows one visit and one missing report per user per bench', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		await insertVisit(bench.id, user.id, null, null);
		await expect(insertVisit(bench.id, user.id, null, null)).rejects.toThrow(/UNIQUE constraint failed/);
		await insertFlag(bench.id, user.id);
		await expect(insertFlag(bench.id, user.id)).rejects.toThrow(/UNIQUE constraint failed/);
	});

	it('removes visits and missing reports with their bench or their user', async () => {
		const visitor = await makeUser();
		const flagger = await makeUser();
		const first = await makeBench();
		await insertVisit(first.id, visitor.id, null, null);
		await insertFlag(first.id, flagger.id);
		await env.DB.prepare('DELETE FROM benches WHERE id = ?').bind(first.id).run();
		expect(await count('SELECT COUNT(*) AS n FROM visits WHERE bench_id = ?', first.id)).toBe(0);
		expect(await count('SELECT COUNT(*) AS n FROM missing_reports WHERE bench_id = ?', first.id)).toBe(0);

		const second = await makeBench();
		await insertVisit(second.id, visitor.id, null, null);
		await insertFlag(second.id, visitor.id);
		await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(visitor.id).run();
		expect(await count('SELECT COUNT(*) AS n FROM visits WHERE user_id = ?', visitor.id)).toBe(0);
		expect(await count('SELECT COUNT(*) AS n FROM missing_reports WHERE user_id = ?', visitor.id)).toBe(0);
	});
});
```

Run: `npx vitest run test/schema.test.ts`
Expected: 4 tests PASS (the vitest setup applies every migration, including 0004).

- [ ] **Step 15: Update the docs**

In `docs/architecture.md`:

1. Replace the `Last updated:` line with: ``Last updated: 2026-12-21, while adding bench visits (spec: `superpowers/specs/2026-12-21-bench-visits-design.md`).``
2. In the server modules table, replace the `moderation/` row with: ``| `moderation/` | `decide` (verdict to a `ModerationStatus`), `combineVerdicts`, `checkImages` (both images of one upload; shared by bench and visit photos), `parseVerdict`, the Workers AI moderator, the fake moderator, `getModerator` |``
3. In the `erDiagram`, add after the line `benches ||--o{ reports : receives`:

```
  users ||--o{ visits : makes
  benches ||--o{ visits : receives
  users ||--o{ missing_reports : files
  benches ||--o{ missing_reports : receives
```

and, after the `banned_subjects` entity and before the closing fence:

```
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
```

4. Replace ``- Deleting a user removes their sessions, benches and reports (`ON DELETE CASCADE`).`` with ``- Deleting a user removes their sessions, benches, reports, visits and missing reports; deleting a bench removes its reports, visits and missing reports (`ON DELETE CASCADE`).``
5. Replace ``- R2 holds `<photo_key>/main.jpg` and `<photo_key>/thumb.jpg`. The key is random and unrelated to the bench id.`` with ``- R2 holds `<photo_key>/main.jpg` and `<photo_key>/thumb.jpg` for bench photos and visit photos alike. The key is random, fresh per upload, and unrelated to the bench id.``
6. Replace ``- Bench status is `pending`, `published` or `rejected`.`` with ``- Bench status is `pending`, `published`, `rejected` or `gone`. Only an admin sets `gone`, for a bench that is no longer there: it leaves the map but keeps its photos. A visit photo has its own status, `pending`, `published` or `rejected`, typed `ModerationStatus`, which never includes `gone`. A `CHECK` keeps a visit's `photo_key` and `photo_status` consistent: a stored photo is pending or published, and a rejected photo has no key.``
7. In the security table's "Photo access" row replace `Published: public, cached for a year.` with `Published (or gone): public, cached for a day.`
8. In "Known limits" replace `A published photo stays in the browser cache of anyone who has already seen it, for up to a year, after it is taken down.` with `A published photo stays in the browser cache of anyone who has already seen it for up to a day after it is taken down. Copies fetched before the one-day change was deployed keep their one-year lifetime.`

In `docs/decision-log.md`, replace the `Last updated:` line with `Last updated: 2026-12-21, while adding bench visits.` and insert this section between the end of section 6's table and `## Outstanding: needs you`:

```markdown
## 7. Bench visits and missing benches

Spec: `superpowers/specs/2026-12-21-bench-visits-design.md`. Plan: `superpowers/plans/2026-12-21-bench-visits.md`.

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| 70 | Users can record one public visit per bench, optionally with one photo of their own, on the honour system; two "missing" flags from different users mark a bench "May be missing"; a visit clears the flags; an admin can mark a bench `gone` | Shows which benches are still enjoyed and which may have gone, without location checks | A visit proves nothing; anyone signed in can raise or clear flags |
| 71 | Published photos are cached for one day instead of one year | A photo that was taken down stayed in browser caches for a year | More photo requests reach the Worker |
| 72 | Bench status gains `gone`; the outcome of a check has its own type, `ModerationStatus`, so `gone` can never become a photo status | Visit photos reuse the bench moderation code | None |
| 73 | A bench upload whose bench is marked gone while its check runs is reported as not accepted: "This bench is no longer on the map." | Needs an approval, two flags and an admin decision within one check, but the type must still say something | The add page shows "Photo not accepted" in that case |
```

- [ ] **Step 16: Run all the checks**

Run every command in "Running the checks locally".
Expected: each succeeds; `npm test` reports no failures; the migration check passes.

- [ ] **Step 17: Commit**

```bash
git add migrations/0004_visits.sql test/fixtures/seed/0004_visits.sql app/.server/types.ts app/.server/moderation/check.ts app/.server/moderation/decide.ts app/.server/upload.ts app/.server/access.ts app/routes/me.tsx test/helpers.ts test/check.test.ts test/schema.test.ts test/access.test.ts test/upload.test.ts docs/architecture.md docs/decision-log.md
git commit -m "feat: add visit and missing-report tables, the gone status and a one-day photo cache" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 18: Open the pull request**

```bash
git push -u origin visits/1-schema
```

Open a PR into `main` titled "Bench visits 1/7: schema, gone status, shared moderation check". In the body, list what changed (this task's intro), say that migration 0004 only adds tables and brings its seed, and end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Wait for the four checks and the council review; fix findings on this branch before merging.

---

### Task 2: Visit and missing repositories, bench counts and detail

All the SQL for visits and missing flags, the derived counts on the bounding-box query, and the bench detail projection. No routes or UI yet.

**Files:**
- Create: `app/.server/visits.ts`
- Create: `app/.server/missing.ts`
- Modify: `app/.server/benches.ts`
- Modify: `test/helpers.ts`
- Test: `test/visits.test.ts` (new), `test/missing.test.ts` (new), `test/benches.test.ts`
- Docs: `docs/architecture.md`, `docs/decision-log.md`

**Interfaces:**
- Consumes (Task 1): `BenchStatus`, `ModerationStatus`, `VisitPhotoStatus`, `User`; tables `visits`, `missing_reports`; test helper `makeBench`.
- Produces, in `app/.server/visits.ts`:
  - `VISIT_LIST_LIMIT = 20`
  - `ELIGIBLE`: SQL fragment, true while bench `?1` is published and user `?2` exists and is not suspended
  - `monthOf(ms: number): string` (`YYYY-MM`)
  - `recordVisit(db, benchId, userId, now): Promise<boolean>`: photo-less visit submission; clears the bench's missing reports in the same batch when it took effect
  - `recordVisitWithPhoto(db, benchId, userId, photoKey, now): Promise<VisitWrite>` with `VisitWrite = { committed: boolean; previousPhotoKey: string | null }`
  - `deleteVisit(db, benchId, userId): Promise<{ removed: boolean; photoKey: string | null }>`
  - `applyVisitVerdict(db, photoKey, status: 'pending' | 'published', reason: string | null): Promise<boolean>`
  - `type PhotoExpectation = 'any' | 'pending' | 'published'`; `markVisitPhotoRejected(db, photoKey, reason, expect: PhotoExpectation): Promise<boolean>`
  - `markVisitPhotoPublished(db, photoKey): Promise<boolean>`
  - `getVisitByPhotoKey(db, photoKey): Promise<VisitPhotoOwner | null>` with `VisitPhotoOwner = { userId: string; photoStatus: VisitPhotoStatus | null; benchStatus: BenchStatus }`
  - `listVisitsByUser(db, userId): Promise<UserVisit[]>` with `UserVisit = { benchId; benchNote: string | null; benchStatus: BenchStatus; benchOwnerId; benchPhotoKey; month; photoKey: string | null; photoStatus: VisitPhotoStatus | null; moderationReason: string | null }`
  - `listHeldVisitPhotos(db): Promise<HeldVisitPhoto[]>` with `HeldVisitPhoto = { photoKey; benchId; benchNote: string | null; visitorName; moderationReason: string | null }`
  - `listPublishedVisitPhotosOfQueuedBenches(db): Promise<QueuedBenchVisitPhoto[]>` with `QueuedBenchVisitPhoto = { benchId; photoKey; visitorName }`
- Produces, in `app/.server/missing.ts`:
  - `MISSING_THRESHOLD = 2`
  - `flagMissing(db, benchId, userId, now?): Promise<'flagged' | 'already_flagged' | 'not_found'>`
  - `missingRevision(db, benchId): Promise<string>`
  - `markGone(db, benchId, revision): Promise<boolean>`: claims the bench first (as v1's `approveBench` does), so the flags are deleted only when this call made the bench gone; `clearMissingFlags(db, benchId, revision): Promise<boolean>`
  - `listFlaggedBenches(db): Promise<FlaggedBench[]>` with `FlaggedBench = { benchId; revision; photoKey; note: string | null; reportCount: number; lastVisited: string | null }`
- Produces, in `app/.server/benches.ts`:
  - `BenchCounts = { visitCount: number; lastVisited: string | null; missing: boolean }`; `PublicBench` extends it
  - `PublicVisit = { displayName: string; month: string; photoKey: string | null }`
  - `MyVisit = { month: string; photoKey: string | null; photoStatus: VisitPhotoStatus | null; moderationReason: string | null }`
  - `BenchDetail` (extends `BenchCounts`): `{ id; status: 'published' | 'gone'; note; displayName; added; photoKey; missingCount; visits: PublicVisit[]; myVisit?: MyVisit | null; iFlaggedMissing?: boolean }`
  - `getBenchDetail(db, benchId, viewer: Pick<User, 'id' | 'role'> | null): Promise<BenchDetail | null>`
- Test helpers: `visitRow(benchId, userId)`, `missingCount(benchId)`.

- [ ] **Step 1: Add the test helpers**

Append to `test/helpers.ts`:

```ts
export type VisitRow = { visited_at: number; photo_key: string | null; photo_status: string | null; moderation_reason: string | null };

/** The raw visit row for one user and bench, or null. */
export async function visitRow(benchId: string, userId: string): Promise<VisitRow | null> {
	return env.DB.prepare('SELECT visited_at, photo_key, photo_status, moderation_reason FROM visits WHERE bench_id = ? AND user_id = ?')
		.bind(benchId, userId)
		.first<VisitRow>();
}

export async function missingCount(benchId: string): Promise<number> {
	return (await env.DB.prepare('SELECT COUNT(*) AS n FROM missing_reports WHERE bench_id = ?').bind(benchId).first<{ n: number }>())!.n;
}
```

- [ ] **Step 2: Write the failing visit repository tests**

Create `test/visits.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { setBenchStatus } from '../app/.server/benches';
import { flagMissing } from '../app/.server/missing';
import {
	applyVisitVerdict,
	deleteVisit,
	getVisitByPhotoKey,
	listHeldVisitPhotos,
	listPublishedVisitPhotosOfQueuedBenches,
	listVisitsByUser,
	markVisitPhotoPublished,
	markVisitPhotoRejected,
	recordVisit,
	recordVisitWithPhoto
} from '../app/.server/visits';
import { makeBench, makeUser, missingCount, visitRow } from './helpers';

const NOV = Date.UTC(2026, 10, 5);
const DEC = Date.UTC(2026, 11, 3);

async function flagTwice(benchId: string) {
	await flagMissing(env.DB, benchId, (await makeUser()).id);
	await flagMissing(env.DB, benchId, (await makeUser()).id);
}

describe('visit repository', () => {
	it('records a visit and moves its date on a revisit without a photo, keeping the photo', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		expect(await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV)).toEqual({ committed: true, previousPhotoKey: null });
		expect(await recordVisit(env.DB, bench.id, visitor.id, DEC)).toBe(true);
		expect(await visitRow(bench.id, visitor.id)).toEqual({ visited_at: DEC, photo_key: key, photo_status: 'pending', moderation_reason: null });
	});

	it('replaces the photo on a revisit with one, resets its state and names the key it displaced', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const first = crypto.randomUUID();
		const second = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, first, NOV);
		await applyVisitVerdict(env.DB, first, 'pending', 'Held.');
		expect(await recordVisitWithPhoto(env.DB, bench.id, visitor.id, second, DEC)).toEqual({ committed: true, previousPhotoKey: first });
		expect(await visitRow(bench.id, visitor.id)).toEqual({ visited_at: DEC, photo_key: second, photo_status: 'pending', moderation_reason: null });
	});

	it('writes nothing for a bench that is not published or a user who is suspended or deleted', async () => {
		for (const status of ['pending', 'rejected', 'gone'] as const) {
			const bench = await makeBench(status);
			const visitor = await makeUser();
			expect(await recordVisit(env.DB, bench.id, visitor.id, NOV)).toBe(false);
			expect(await recordVisitWithPhoto(env.DB, bench.id, visitor.id, crypto.randomUUID(), NOV)).toEqual({
				committed: false,
				previousPhotoKey: null
			});
			expect(await visitRow(bench.id, visitor.id)).toBeNull();
		}
		const bench = await makeBench();
		const suspended = await makeUser({ banned: true });
		expect(await recordVisit(env.DB, bench.id, suspended.id, NOV)).toBe(false);
		const deleted = await makeUser();
		await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(deleted.id).run();
		expect(await recordVisit(env.DB, bench.id, deleted.id, NOV)).toBe(false);
		expect(await recordVisit(env.DB, 'no-such-bench', (await makeUser()).id, NOV)).toBe(false);
	});

	it('does not move the date of an existing visit once the bench has gone', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await recordVisit(env.DB, bench.id, visitor.id, NOV);
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		expect(await recordVisit(env.DB, bench.id, visitor.id, DEC)).toBe(false);
		expect((await visitRow(bench.id, visitor.id))!.visited_at).toBe(NOV);
	});

	it('clears missing reports when a visit is saved, with or without a photo, and not when it is refused', async () => {
		const bench = await makeBench();
		await flagTwice(bench.id);
		expect(await recordVisit(env.DB, bench.id, (await makeUser({ banned: true })).id, NOV)).toBe(false);
		expect(await missingCount(bench.id)).toBe(2);
		expect(await recordVisit(env.DB, bench.id, (await makeUser()).id, NOV)).toBe(true);
		expect(await missingCount(bench.id)).toBe(0);

		await flagTwice(bench.id);
		expect((await recordVisitWithPhoto(env.DB, bench.id, (await makeUser()).id, crypto.randomUUID(), NOV)).committed).toBe(true);
		expect(await missingCount(bench.id)).toBe(0);

		// A visit refused because the bench is no longer published leaves its flags alone.
		const takenDown = await makeBench();
		await flagTwice(takenDown.id);
		await setBenchStatus(env.DB, takenDown.id, 'pending', 'Reported by users.');
		expect(await recordVisit(env.DB, takenDown.id, (await makeUser()).id, NOV)).toBe(false);
		expect(await missingCount(takenDown.id)).toBe(2);
	});

	it('applies an automated verdict only to the same upload while nobody has decided it', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		expect(await applyVisitVerdict(env.DB, crypto.randomUUID(), 'published', null)).toBe(false);
		expect(await applyVisitVerdict(env.DB, key, 'pending', 'Held.')).toBe(true);
		expect(await applyVisitVerdict(env.DB, key, 'published', null)).toBe(false);
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_status: 'pending', moderation_reason: 'Held.' });
	});

	it('rejects a photo only in the state the caller expected, and forgets its key', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		await applyVisitVerdict(env.DB, key, 'published', null);
		expect(await markVisitPhotoRejected(env.DB, key, 'Rejected by a moderator.', 'pending')).toBe(false);
		expect(await markVisitPhotoRejected(env.DB, key, 'Removed by a moderator.', 'published')).toBe(true);
		expect(await visitRow(bench.id, visitor.id)).toEqual({
			visited_at: NOV,
			photo_key: null,
			photo_status: 'rejected',
			moderation_reason: 'Removed by a moderator.'
		});
		expect(await markVisitPhotoRejected(env.DB, key, 'Again.', 'any')).toBe(false);

		// An unsafe verdict on its own upload rejects whatever state it is in.
		const other = await makeUser();
		const unsafe = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, other.id, unsafe, NOV);
		expect(await markVisitPhotoPublished(env.DB, unsafe)).toBe(true);
		expect(await markVisitPhotoRejected(env.DB, unsafe, 'Unsafe.', 'any')).toBe(true);
		expect(await visitRow(bench.id, other.id)).toMatchObject({ photo_key: null, photo_status: 'rejected' });
	});

	it('approves only a pending photo and leaves missing reports alone', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		await flagTwice(bench.id);
		expect(await markVisitPhotoPublished(env.DB, key)).toBe(true);
		expect(await markVisitPhotoPublished(env.DB, key)).toBe(false);
		expect(await missingCount(bench.id)).toBe(2);
	});

	it('deletes a visit and returns the photo key it held', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		expect(await deleteVisit(env.DB, bench.id, visitor.id)).toEqual({ removed: true, photoKey: key });
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
		expect(await deleteVisit(env.DB, bench.id, visitor.id)).toEqual({ removed: false, photoKey: null });
	});

	it('finds a visit photo with its visitor and bench status', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		expect(await getVisitByPhotoKey(env.DB, key)).toEqual({ userId: visitor.id, photoStatus: 'pending', benchStatus: 'published' });
		expect(await getVisitByPhotoKey(env.DB, crypto.randomUUID())).toBeNull();
	});

	it("lists a user's visits with their benches, newest first", async () => {
		const visitor = await makeUser();
		const first = await makeBench();
		const second = await makeBench();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, first.id, visitor.id, key, NOV);
		await recordVisit(env.DB, second.id, visitor.id, DEC);
		expect(await listVisitsByUser(env.DB, visitor.id)).toEqual([
			{
				benchId: second.id,
				benchNote: 'A bench',
				benchStatus: 'published',
				benchOwnerId: second.owner.id,
				benchPhotoKey: second.photoKey,
				month: '2026-12',
				photoKey: null,
				photoStatus: null,
				moderationReason: null
			},
			{
				benchId: first.id,
				benchNote: 'A bench',
				benchStatus: 'published',
				benchOwnerId: first.owner.id,
				benchPhotoKey: first.photoKey,
				month: '2026-11',
				photoKey: key,
				photoStatus: 'pending',
				moderationReason: null
			}
		]);
	});

	it('lists every pending visit photo for review, whether or not the check decided it', async () => {
		const bench = await makeBench();
		const [undecided, held, published] = [await makeUser(), await makeUser({ displayName: 'Hilda' }), await makeUser()];
		const keys = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
		await recordVisitWithPhoto(env.DB, bench.id, undecided.id, keys[0], NOV);
		await recordVisitWithPhoto(env.DB, bench.id, held.id, keys[1], NOV + 1);
		await recordVisitWithPhoto(env.DB, bench.id, published.id, keys[2], NOV + 2);
		await applyVisitVerdict(env.DB, keys[1], 'pending', 'Held.');
		await applyVisitVerdict(env.DB, keys[2], 'published', null);
		const mine = (await listHeldVisitPhotos(env.DB)).filter((item) => item.benchId === bench.id);
		expect(mine).toEqual([
			{ photoKey: keys[0], benchId: bench.id, benchNote: 'A bench', visitorName: 'Tester', moderationReason: null },
			{ photoKey: keys[1], benchId: bench.id, benchNote: 'A bench', visitorName: 'Hilda', moderationReason: 'Held.' }
		]);
	});

	it('lists the published visit photos of benches waiting in the review queue', async () => {
		const queued = await makeBench();
		const live = await makeBench();
		const visitor = await makeUser({ displayName: 'Vera' });
		const [queuedKey, liveKey] = [crypto.randomUUID(), crypto.randomUUID()];
		for (const [bench, key] of [
			[queued, queuedKey],
			[live, liveKey]
		] as const) {
			await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
			await applyVisitVerdict(env.DB, key, 'published', null);
		}
		await setBenchStatus(env.DB, queued.id, 'pending', 'Reported by users.');
		const listed = await listPublishedVisitPhotosOfQueuedBenches(env.DB);
		expect(listed).toContainEqual({ benchId: queued.id, photoKey: queuedKey, visitorName: 'Vera' });
		expect(listed.map((item) => item.photoKey)).not.toContain(liveKey);
	});
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `npx vitest run test/visits.test.ts`
Expected: FAIL, cannot resolve `../app/.server/visits` (and `../app/.server/missing`).

- [ ] **Step 4: Write the visit repository**

Create `app/.server/visits.ts`:

```ts
import type { BenchStatus, ModerationStatus, VisitPhotoStatus } from './types';

/** How many visits the public bench detail lists. Admins see them all. */
export const VISIT_LIST_LIMIT = 20;

/**
 * True while a visit or a missing flag may be written: the bench is published and the user exists and is not
 * suspended. Every write includes it, so a ban or a takedown that lands mid-request stops the write.
 * Expects the bench id as ?1 and the user id as ?2.
 */
export const ELIGIBLE = `EXISTS (SELECT 1 FROM benches WHERE id = ?1 AND status = 'published')
	AND EXISTS (SELECT 1 FROM users WHERE id = ?2 AND banned = 0)`;

/** `YYYY-MM`: the only form in which a visit time is ever shown. */
export const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);

/**
 * Deletes the bench's missing reports. Runs in the same batch as a visit write and repeats that write's guard,
 * so within the transaction it clears exactly when the visit was written.
 */
const clearFlags = (db: D1Database, benchId: string, userId: string) =>
	db.prepare(`DELETE FROM missing_reports WHERE bench_id = ?1 AND ${ELIGIBLE}`).bind(benchId, userId);

/** A visit submission without a photo: sets the date, keeps any photo, clears the bench's missing reports. */
export async function recordVisit(db: D1Database, benchId: string, userId: string, now: number): Promise<boolean> {
	const [upsert] = await db.batch([
		db
			.prepare(
				`INSERT INTO visits (bench_id, user_id, visited_at)
				 SELECT ?1, ?2, ?3 WHERE ${ELIGIBLE}
				 ON CONFLICT (bench_id, user_id) DO UPDATE SET visited_at = excluded.visited_at`
			)
			.bind(benchId, userId, now),
		clearFlags(db, benchId, userId)
	]);
	return upsert.meta.changes > 0;
}

export interface VisitWrite {
	committed: boolean;
	/** The photo this write displaced. Its objects may be deleted once the write has committed. */
	previousPhotoKey: string | null;
}

/**
 * A visit submission with a photo whose objects are already stored. The previous key is read in the same
 * transaction as the write, so two overlapping replacements each displace exactly one key.
 */
export async function recordVisitWithPhoto(db: D1Database, benchId: string, userId: string, photoKey: string, now: number): Promise<VisitWrite> {
	const [previous, upsert] = await db.batch<{ photo_key: string | null }>([
		db.prepare('SELECT photo_key FROM visits WHERE bench_id = ?1 AND user_id = ?2').bind(benchId, userId),
		db
			.prepare(
				`INSERT INTO visits (bench_id, user_id, visited_at, photo_key, photo_status, moderation_reason)
				 SELECT ?1, ?2, ?3, ?4, 'pending', NULL WHERE ${ELIGIBLE}
				 ON CONFLICT (bench_id, user_id) DO UPDATE SET
				   visited_at = excluded.visited_at, photo_key = excluded.photo_key, photo_status = 'pending', moderation_reason = NULL`
			)
			.bind(benchId, userId, now, photoKey),
		clearFlags(db, benchId, userId)
	]);
	const committed = upsert.meta.changes > 0;
	return { committed, previousPhotoKey: committed ? (previous.results[0]?.photo_key ?? null) : null };
}

/** Deletes a visit, whatever the bench's status, and says which photo it held. */
export async function deleteVisit(db: D1Database, benchId: string, userId: string): Promise<{ removed: boolean; photoKey: string | null }> {
	const [row, removal] = await db.batch<{ photo_key: string | null }>([
		db.prepare('SELECT photo_key FROM visits WHERE bench_id = ? AND user_id = ?').bind(benchId, userId),
		db.prepare('DELETE FROM visits WHERE bench_id = ? AND user_id = ?').bind(benchId, userId)
	]);
	return { removed: removal.meta.changes > 0, photoKey: row.results[0]?.photo_key ?? null };
}

/** A clean or hold verdict from the automated check: only for that upload, and only while nobody has decided it. */
export async function applyVisitVerdict(
	db: D1Database,
	photoKey: string,
	status: Exclude<ModerationStatus, 'rejected'>,
	reason: string | null
): Promise<boolean> {
	const update = await db
		.prepare("UPDATE visits SET photo_status = ?2, moderation_reason = ?3 WHERE photo_key = ?1 AND photo_status = 'pending' AND moderation_reason IS NULL")
		.bind(photoKey, status, reason)
		.run();
	return update.meta.changes > 0;
}

/** The state a photo update requires: `any` for an unsafe verdict on its own upload. */
export type PhotoExpectation = 'any' | 'pending' | 'published';

/** Rejects one upload: forgets its key (the caller deletes its objects afterwards) and keeps the reason for the visitor. */
export async function markVisitPhotoRejected(db: D1Database, photoKey: string, reason: string, expect: PhotoExpectation): Promise<boolean> {
	const update = await db
		.prepare(
			`UPDATE visits SET photo_key = NULL, photo_status = 'rejected', moderation_reason = ?2
			 WHERE photo_key = ?1 AND (?3 = 'any' OR photo_status = ?3)`
		)
		.bind(photoKey, reason, expect)
		.run();
	return update.meta.changes > 0;
}

/** An admin's approval of a photo still pending. Missing reports are not touched. */
export async function markVisitPhotoPublished(db: D1Database, photoKey: string): Promise<boolean> {
	const update = await db
		.prepare("UPDATE visits SET photo_status = 'published', moderation_reason = NULL WHERE photo_key = ? AND photo_status = 'pending'")
		.bind(photoKey)
		.run();
	return update.meta.changes > 0;
}

export interface VisitPhotoOwner {
	userId: string;
	photoStatus: VisitPhotoStatus | null;
	benchStatus: BenchStatus;
}

export async function getVisitByPhotoKey(db: D1Database, photoKey: string): Promise<VisitPhotoOwner | null> {
	const row = await db
		.prepare('SELECT v.user_id, v.photo_status, b.status AS bench_status FROM visits v JOIN benches b ON b.id = v.bench_id WHERE v.photo_key = ?')
		.bind(photoKey)
		.first<{ user_id: string; photo_status: VisitPhotoStatus | null; bench_status: BenchStatus }>();
	return row ? { userId: row.user_id, photoStatus: row.photo_status, benchStatus: row.bench_status } : null;
}

export interface UserVisit {
	benchId: string;
	benchNote: string | null;
	benchStatus: BenchStatus;
	benchOwnerId: string;
	benchPhotoKey: string;
	month: string;
	photoKey: string | null;
	photoStatus: VisitPhotoStatus | null;
	moderationReason: string | null;
}

/** Everything about a user's own visits. Callers decide what of the bench may be shown. */
export async function listVisitsByUser(db: D1Database, userId: string): Promise<UserVisit[]> {
	const { results } = await db
		.prepare(
			`SELECT v.bench_id, v.visited_at, v.photo_key, v.photo_status, v.moderation_reason,
			        b.note, b.status, b.user_id AS owner_id, b.photo_key AS bench_photo_key
			 FROM visits v JOIN benches b ON b.id = v.bench_id
			 WHERE v.user_id = ? ORDER BY v.visited_at DESC`
		)
		.bind(userId)
		.all<{
			bench_id: string;
			visited_at: number;
			photo_key: string | null;
			photo_status: VisitPhotoStatus | null;
			moderation_reason: string | null;
			note: string | null;
			status: BenchStatus;
			owner_id: string;
			bench_photo_key: string;
		}>();
	return results.map((r) => ({
		benchId: r.bench_id,
		benchNote: r.note,
		benchStatus: r.status,
		benchOwnerId: r.owner_id,
		benchPhotoKey: r.bench_photo_key,
		month: monthOf(r.visited_at),
		photoKey: r.photo_key,
		photoStatus: r.photo_status,
		moderationReason: r.moderation_reason
	}));
}

export interface HeldVisitPhoto {
	photoKey: string;
	benchId: string;
	benchNote: string | null;
	visitorName: string;
	moderationReason: string | null;
}

/** Every pending visit photo: held by the check (with a reason) or undecided (no reason, for example when the verdict write failed). */
export async function listHeldVisitPhotos(db: D1Database): Promise<HeldVisitPhoto[]> {
	const { results } = await db
		.prepare(
			`SELECT v.photo_key, v.bench_id, b.note, u.display_name, v.moderation_reason
			 FROM visits v JOIN users u ON u.id = v.user_id JOIN benches b ON b.id = v.bench_id
			 WHERE v.photo_status = 'pending' ORDER BY v.visited_at ASC`
		)
		.all<{ photo_key: string; bench_id: string; note: string | null; display_name: string; moderation_reason: string | null }>();
	return results.map((r) => ({
		photoKey: r.photo_key,
		benchId: r.bench_id,
		benchNote: r.note,
		visitorName: r.display_name,
		moderationReason: r.moderation_reason
	}));
}

export interface QueuedBenchVisitPhoto {
	benchId: string;
	photoKey: string;
	visitorName: string;
}

/** Published visit photos of benches in the review queue, so an admin can remove them while reviewing reports. */
export async function listPublishedVisitPhotosOfQueuedBenches(db: D1Database): Promise<QueuedBenchVisitPhoto[]> {
	const { results } = await db
		.prepare(
			`SELECT v.bench_id, v.photo_key, u.display_name
			 FROM visits v JOIN users u ON u.id = v.user_id JOIN benches b ON b.id = v.bench_id
			 WHERE v.photo_status = 'published' AND b.status = 'pending' ORDER BY v.visited_at DESC`
		)
		.all<{ bench_id: string; photo_key: string; display_name: string }>();
	return results.map((r) => ({ benchId: r.bench_id, photoKey: r.photo_key, visitorName: r.display_name }));
}
```

- [ ] **Step 5: Write the failing missing-flag tests**

Create `test/missing.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { getBench, getBenchDetail, listPublishedInBox, setBenchStatus } from '../app/.server/benches';
import { clearMissingFlags, flagMissing, listFlaggedBenches, markGone, missingRevision } from '../app/.server/missing';
import { recordVisit } from '../app/.server/visits';
import { makeBench, makeUser, missingCount } from './helpers';

const T = Date.UTC(2026, 11, 1);
const AROUND_BENCH = { w: 0.5, s: 0.5, e: 1.5, n: 1.5 };

async function flaggedTwice(at: number = T) {
	const bench = await makeBench();
	await flagMissing(env.DB, bench.id, (await makeUser()).id, at);
	await flagMissing(env.DB, bench.id, (await makeUser()).id, at);
	return bench;
}

describe('missing flags', () => {
	it('marks a bench missing once two different users flag it, counting each user once', async () => {
		const bench = await makeBench();
		const first = await makeUser();
		expect(await flagMissing(env.DB, bench.id, first.id)).toBe('flagged');
		expect(await flagMissing(env.DB, bench.id, first.id)).toBe('already_flagged');
		expect(await missingCount(bench.id)).toBe(1);
		expect((await getBenchDetail(env.DB, bench.id, null))!.missing).toBe(false);
		expect(await flagMissing(env.DB, bench.id, (await makeUser()).id)).toBe('flagged');
		expect(await getBenchDetail(env.DB, bench.id, null)).toMatchObject({ missing: true, missingCount: 2 });
	});

	it('refuses benches that are not published and suspended users', async () => {
		for (const status of ['pending', 'rejected', 'gone'] as const) {
			const bench = await makeBench(status);
			expect(await flagMissing(env.DB, bench.id, (await makeUser()).id)).toBe('not_found');
			expect(await missingCount(bench.id)).toBe(0);
		}
		const bench = await makeBench();
		expect(await flagMissing(env.DB, bench.id, (await makeUser({ banned: true })).id)).toBe('not_found');
		expect(await flagMissing(env.DB, 'no-such-bench', (await makeUser()).id)).toBe('not_found');

		// Someone who flagged a bench that has since been taken down is told it was not found.
		const flagger = await makeUser();
		await flagMissing(env.DB, bench.id, flagger.id);
		await setBenchStatus(env.DB, bench.id, 'pending', 'Reported by users.');
		expect(await flagMissing(env.DB, bench.id, flagger.id)).toBe('not_found');
	});

	it('marks a flagged bench gone only with the revision the admin saw', async () => {
		const bench = await flaggedTwice();
		const revision = await missingRevision(env.DB, bench.id);
		expect(await markGone(env.DB, bench.id, 'stale')).toBe(false);
		expect((await getBench(env.DB, bench.id))!.status).toBe('published');
		expect(await markGone(env.DB, bench.id, revision)).toBe(true);
		expect((await getBench(env.DB, bench.id))!.status).toBe('gone');
		expect(await missingCount(bench.id)).toBe(0);
		expect((await listPublishedInBox(env.DB, AROUND_BENCH)).map((b) => b.id)).not.toContain(bench.id);
		expect(await markGone(env.DB, bench.id, revision)).toBe(false);
	});

	it('keeps the flags of a bench that was already gone when the admin acted', async () => {
		const bench = await flaggedTwice();
		const revision = await missingRevision(env.DB, bench.id);
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		expect(await markGone(env.DB, bench.id, revision)).toBe(false);
		expect(await missingCount(bench.id)).toBe(2);
		expect((await getBench(env.DB, bench.id))!.status).toBe('gone');
	});

	it('refuses a revision from before the flags were cleared and raised again, even with the same count and times', async () => {
		const bench = await flaggedTwice(T);
		const before = await missingRevision(env.DB, bench.id);
		await recordVisit(env.DB, bench.id, (await makeUser()).id, T);
		await flagMissing(env.DB, bench.id, (await makeUser()).id, T);
		await flagMissing(env.DB, bench.id, (await makeUser()).id, T);
		const now = await missingRevision(env.DB, bench.id);
		expect(now).not.toBe(before);

		expect(await clearMissingFlags(env.DB, bench.id, before)).toBe(false);
		expect(await markGone(env.DB, bench.id, before)).toBe(false);
		expect(await missingCount(bench.id)).toBe(2);

		expect(await clearMissingFlags(env.DB, bench.id, now)).toBe(true);
		expect(await missingCount(bench.id)).toBe(0);
		expect((await getBench(env.DB, bench.id))!.status).toBe('published');
	});

	it('does nothing below the threshold or for a bench that is no longer published', async () => {
		const bench = await makeBench();
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		const single = await missingRevision(env.DB, bench.id);
		expect(await clearMissingFlags(env.DB, bench.id, single)).toBe(false);
		expect(await markGone(env.DB, bench.id, single)).toBe(false);
		expect(await missingCount(bench.id)).toBe(1);

		const takenDown = await flaggedTwice();
		const revision = await missingRevision(env.DB, takenDown.id);
		await setBenchStatus(env.DB, takenDown.id, 'pending', 'Reported by users.');
		expect(await clearMissingFlags(env.DB, takenDown.id, revision)).toBe(false);
		expect(await markGone(env.DB, takenDown.id, revision)).toBe(false);
	});

	it('lists flagged benches with their evidence and revision', async () => {
		const bench = await makeBench();
		await recordVisit(env.DB, bench.id, (await makeUser()).id, Date.UTC(2026, 9, 10));
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		const once = await makeBench();
		await flagMissing(env.DB, once.id, (await makeUser()).id);

		const listed = await listFlaggedBenches(env.DB);
		expect(listed.find((item) => item.benchId === bench.id)).toEqual({
			benchId: bench.id,
			revision: await missingRevision(env.DB, bench.id),
			photoKey: bench.photoKey,
			note: 'A bench',
			reportCount: 2,
			lastVisited: '2026-10'
		});
		expect(listed.map((item) => item.benchId)).not.toContain(once.id);
		expect(await missingRevision(env.DB, 'no-such-bench')).toBe('');
	});
});
```

- [ ] **Step 6: Write the missing-flag repository**

Create `app/.server/missing.ts`:

```ts
import { ELIGIBLE, monthOf } from './visits';

/** Flags from this many different users mark a bench "May be missing". */
export const MISSING_THRESHOLD = 2;

const COUNT = '(SELECT COUNT(*) FROM missing_reports m WHERE m.bench_id = b.id)';

/**
 * The bench's flag ids in order, joined. Flag ids are random per flag, so the revision changes whenever flags are
 * cleared and raised again, even with the same count and times. Written for a `benches` row aliased as `b`.
 */
export const MISSING_REVISION = `COALESCE((SELECT group_concat(id, ',') FROM (SELECT id FROM missing_reports WHERE bench_id = b.id ORDER BY id)), '')`;

/** What an admin's missing-flag action requires: still published, still at the threshold, unchanged since the page loaded. */
const STILL_AS_SEEN = `b.status = 'published' AND ${COUNT} >= ?3 AND ${MISSING_REVISION} = ?2`;

/**
 * Records one user's flag. The eligibility check is part of the insert, and whether this user already holds a
 * flag is read in the same transaction, so a flag on a bench that has since gone is reported as not found.
 */
export async function flagMissing(
	db: D1Database,
	benchId: string,
	userId: string,
	now: number = Date.now()
): Promise<'flagged' | 'already_flagged' | 'not_found'> {
	const [insert, mine] = await db.batch<{ hit: number }>([
		db
			.prepare(`INSERT OR IGNORE INTO missing_reports (id, bench_id, user_id, created_at) SELECT ?3, ?1, ?2, ?4 WHERE ${ELIGIBLE}`)
			.bind(benchId, userId, crypto.randomUUID(), now),
		db.prepare(`SELECT 1 AS hit FROM missing_reports WHERE bench_id = ?1 AND user_id = ?2 AND ${ELIGIBLE}`).bind(benchId, userId)
	]);
	if (insert.meta.changes > 0) return 'flagged';
	return mine.results.length > 0 ? 'already_flagged' : 'not_found';
}

/** The current missing revision of one bench, or an empty string. */
export async function missingRevision(db: D1Database, benchId: string): Promise<string> {
	const row = await db.prepare(`SELECT ${MISSING_REVISION} AS revision FROM benches b WHERE b.id = ?`).bind(benchId).first<{ revision: string }>();
	return row?.revision ?? '';
}

/**
 * "Mark as gone": the bench leaves the map and its flags go, in one transaction, only as the admin saw it. The bench
 * is claimed first with a marker unique to this call; the delete and the status change only act on a bench holding
 * that marker, so a bench that was already gone or has changed keeps its flags, whatever reason it held before.
 * The marker never outlives the batch: the status change clears it.
 */
export async function markGone(db: D1Database, benchId: string, revision: string): Promise<boolean> {
	const marker = `marking-gone:${crypto.randomUUID()}`;
	const claimed = "status = 'published' AND moderation_reason = ?2";
	const results = await db.batch([
		db
			.prepare(`UPDATE benches AS b SET moderation_reason = ?4 WHERE b.id = ?1 AND ${STILL_AS_SEEN}`)
			.bind(benchId, revision, MISSING_THRESHOLD, marker),
		db
			.prepare(`DELETE FROM missing_reports WHERE bench_id = ?1 AND EXISTS (SELECT 1 FROM benches WHERE id = ?1 AND ${claimed})`)
			.bind(benchId, marker),
		db.prepare(`UPDATE benches SET status = 'gone', moderation_reason = NULL WHERE id = ?1 AND ${claimed}`).bind(benchId, marker)
	]);
	return results[2].meta.changes > 0;
}

/** "Clear flag": deletes the flags the admin saw, and nothing if they have changed since. */
export async function clearMissingFlags(db: D1Database, benchId: string, revision: string): Promise<boolean> {
	const removal = await db
		.prepare(`DELETE FROM missing_reports WHERE bench_id = ?1 AND EXISTS (SELECT 1 FROM benches b WHERE b.id = ?1 AND ${STILL_AS_SEEN})`)
		.bind(benchId, revision, MISSING_THRESHOLD)
		.run();
	return removal.meta.changes > 0;
}

export interface FlaggedBench {
	benchId: string;
	revision: string;
	photoKey: string;
	note: string | null;
	reportCount: number;
	lastVisited: string | null;
}

/** Published benches at or over the threshold. One statement, so each revision matches the evidence shown with it. */
export async function listFlaggedBenches(db: D1Database): Promise<FlaggedBench[]> {
	const { results } = await db
		.prepare(
			`SELECT b.id, b.photo_key, b.note, ${COUNT} AS report_count, ${MISSING_REVISION} AS revision,
			        (SELECT MAX(v.visited_at) FROM visits v WHERE v.bench_id = b.id) AS last_visited_at
			 FROM benches b
			 WHERE b.status = 'published' AND ${COUNT} >= ?1
			 ORDER BY b.created_at ASC`
		)
		.bind(MISSING_THRESHOLD)
		.all<{ id: string; photo_key: string; note: string | null; report_count: number; revision: string; last_visited_at: number | null }>();
	return results.map((r) => ({
		benchId: r.id,
		revision: r.revision,
		photoKey: r.photo_key,
		note: r.note,
		reportCount: r.report_count,
		lastVisited: r.last_visited_at === null ? null : monthOf(r.last_visited_at)
	}));
}
```

Run: `npx vitest run test/visits.test.ts`
Expected: all visit repository tests PASS. (`test/missing.test.ts` still fails until `getBenchDetail` exists in Step 8.)

- [ ] **Step 7: Write the failing bench repository tests**

In `test/benches.test.ts`:

1. Replace the import block at the top with:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
	deleteBenchRow,
	getBench,
	getBenchByPhotoKey,
	getBenchDetail,
	insertBench,
	listByUser,
	listPublishedInBox,
	setBenchStatus
} from '../app/.server/benches';
import { flagMissing } from '../app/.server/missing';
import { applyVisitVerdict, recordVisit, recordVisitWithPhoto } from '../app/.server/visits';
import { makeBench, makeUser } from './helpers';
```

2. In the test `'lists only published benches inside the box, with public fields only'`, replace the expected object with:

```ts
		expect(row).toEqual({
			id: inside,
			lat: 10.5,
			lng: 20.5,
			note: 'nice view',
			photoKey: expect.any(String),
			displayName: 'Ada',
			added: '2026-11',
			visitCount: 0,
			lastVisited: null,
			missing: false
		});
```

3. Append a new `describe` block at the end of the file:

```ts
describe('bench counts and detail', () => {
	const NOV = Date.UTC(2026, 10, 5);
	const DEC = Date.UTC(2026, 11, 3);
	const AROUND_BENCH = { w: 0.5, s: 0.5, e: 1.5, n: 1.5 };

	it('adds visit and missing counts to the map query', async () => {
		const bench = await makeBench();
		await recordVisit(env.DB, bench.id, (await makeUser()).id, NOV);
		await recordVisit(env.DB, bench.id, (await makeUser()).id, DEC);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		const found = (await listPublishedInBox(env.DB, AROUND_BENCH)).find((b) => b.id === bench.id)!;
		expect(found).toMatchObject({ visitCount: 2, lastVisited: '2026-12', missing: true });
	});

	it('shows a bench publicly without user ids, exact times or unpublished photos', async () => {
		const owner = await makeUser({ displayName: 'Ada' });
		const bench = await makeBench('published', owner);
		const grace = await makeUser({ displayName: 'Grace' });
		const tom = await makeUser({ displayName: 'Tom' });
		const publishedKey = crypto.randomUUID();
		const pendingKey = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, grace.id, publishedKey, NOV);
		await applyVisitVerdict(env.DB, publishedKey, 'published', null);
		await recordVisitWithPhoto(env.DB, bench.id, tom.id, pendingKey, DEC);
		await applyVisitVerdict(env.DB, pendingKey, 'pending', 'Held for review.');

		const detail = (await getBenchDetail(env.DB, bench.id, null))!;
		expect(detail).toEqual({
			id: bench.id,
			status: 'published',
			note: 'A bench',
			displayName: 'Ada',
			added: '2026-11',
			photoKey: bench.photoKey,
			visitCount: 2,
			lastVisited: '2026-12',
			missingCount: 0,
			missing: false,
			visits: [
				{ displayName: 'Tom', month: '2026-12', photoKey: null },
				{ displayName: 'Grace', month: '2026-11', photoKey: publishedKey }
			]
		});
		const json = JSON.stringify(detail);
		for (const secret of [owner.id, grace.id, tom.id, pendingKey, 'Held for review.']) expect(json).not.toContain(secret);
		expect(json).not.toMatch(/\d{13}/);
	});

	it("adds the caller's own visit and flag for a signed-in viewer", async () => {
		const bench = await makeBench();
		const tom = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, tom.id, key, DEC);
		await applyVisitVerdict(env.DB, key, 'pending', 'Held for review.');
		expect(await getBenchDetail(env.DB, bench.id, tom)).toMatchObject({
			myVisit: { month: '2026-12', photoKey: key, photoStatus: 'pending', moderationReason: 'Held for review.' },
			iFlaggedMissing: false
		});
		const flagger = await makeUser();
		await flagMissing(env.DB, bench.id, flagger.id);
		expect(await getBenchDetail(env.DB, bench.id, flagger)).toMatchObject({ myVisit: null, iFlaggedMissing: true });
		const anonymous = (await getBenchDetail(env.DB, bench.id, null))!;
		expect('myVisit' in anonymous).toBe(false);
		expect('iFlaggedMissing' in anonymous).toBe(false);
	});

	it('lists the 20 most recent visits publicly and every visit to admins', async () => {
		const bench = await makeBench();
		const oldest = await makeUser({ displayName: 'First' });
		await recordVisit(env.DB, bench.id, oldest.id, NOV);
		for (let i = 0; i < 20; i++) await recordVisit(env.DB, bench.id, (await makeUser()).id, DEC + i);
		const shown = (await getBenchDetail(env.DB, bench.id, null))!;
		expect(shown.visitCount).toBe(21);
		expect(shown.visits.length).toBe(20);
		expect(shown.visits.map((v) => v.displayName)).not.toContain('First');
		const forAdmin = (await getBenchDetail(env.DB, bench.id, await makeUser({ role: 'admin' })))!;
		expect(forAdmin.visits.length).toBe(21);
		expect(forAdmin.visits.at(-1)!.displayName).toBe('First');
	});

	it('returns a gone bench to admins only, and a pending or rejected one to nobody', async () => {
		const admin = await makeUser({ role: 'admin' });
		const gone = await makeBench('gone');
		expect(await getBenchDetail(env.DB, gone.id, null)).toBeNull();
		expect(await getBenchDetail(env.DB, gone.id, await makeUser())).toBeNull();
		expect(await getBenchDetail(env.DB, gone.id, admin)).toMatchObject({ id: gone.id, status: 'gone' });
		for (const status of ['pending', 'rejected'] as const) {
			const bench = await makeBench(status);
			expect(await getBenchDetail(env.DB, bench.id, admin)).toBeNull();
			expect(await getBenchDetail(env.DB, bench.id, bench.owner)).toBeNull();
		}
	});
});
```

Run: `npx vitest run test/benches.test.ts`
Expected: FAIL (`getBenchDetail` is not exported; the bbox row lacks the new fields).

- [ ] **Step 8: Add counts and the detail to the bench repository**

In `app/.server/benches.ts`:

1. Replace `import type { Bench, BenchStatus } from './types';` with:

```ts
import { MISSING_THRESHOLD } from './missing';
import type { Bench, BenchStatus, User, VisitPhotoStatus } from './types';
import { monthOf, VISIT_LIST_LIMIT } from './visits';
```

2. Replace the `PublicBench` interface with:

```ts
/** What visits and flags add to a bench on the map. */
export interface BenchCounts {
	visitCount: number;
	/** `YYYY-MM` of the latest visit, or null. */
	lastVisited: string | null;
	missing: boolean;
}

export interface PublicBench extends BenchCounts {
	id: string;
	lat: number;
	lng: number;
	note: string | null;
	photoKey: string;
	displayName: string;
	added: string;
}

export interface PublicVisit {
	displayName: string;
	month: string;
	/** Only when the visit photo is published. */
	photoKey: string | null;
}

/** The caller's own visit: their own photo, whatever its state, and their own moderation reason. */
export interface MyVisit {
	month: string;
	photoKey: string | null;
	photoStatus: VisitPhotoStatus | null;
	moderationReason: string | null;
}

export interface BenchDetail extends BenchCounts {
	id: string;
	status: 'published' | 'gone';
	note: string | null;
	displayName: string;
	added: string;
	photoKey: string;
	missingCount: number;
	visits: PublicVisit[];
	/** Only for a signed-in caller. */
	myVisit?: MyVisit | null;
	/** Only for a signed-in caller. */
	iFlaggedMissing?: boolean;
}

/** Visit and missing counts for a `benches` row aliased as `b`. At this scale they are counted on read. */
const COUNTS = `(SELECT COUNT(*) FROM visits v WHERE v.bench_id = b.id) AS visit_count,
	(SELECT MAX(v.visited_at) FROM visits v WHERE v.bench_id = b.id) AS last_visited_at,
	(SELECT COUNT(*) FROM missing_reports m WHERE m.bench_id = b.id) AS missing_count`;
type CountRow = { visit_count: number; last_visited_at: number | null; missing_count: number };

const toCounts = (r: CountRow): BenchCounts => ({
	visitCount: r.visit_count,
	lastVisited: r.last_visited_at === null ? null : monthOf(r.last_visited_at),
	missing: r.missing_count >= MISSING_THRESHOLD
});
```

3. Replace `listPublishedInBox` with:

```ts
export async function listPublishedInBox(db: D1Database, box: Box, limit = 2000): Promise<PublicBench[]> {
	const lngClause = box.w <= box.e ? 'b.lng BETWEEN ?3 AND ?4' : '(b.lng >= ?3 OR b.lng <= ?4)';
	const { results } = await db
		.prepare(
			`SELECT b.id, b.lat, b.lng, b.note, b.photo_key, b.created_at, u.display_name, ${COUNTS}
			 FROM benches b JOIN users u ON u.id = b.user_id
			 WHERE b.status = 'published' AND b.lat BETWEEN ?1 AND ?2 AND ${lngClause}
			 LIMIT ?5`
		)
		.bind(box.s, box.n, box.w, box.e, limit)
		.all<CountRow & { id: string; lat: number; lng: number; note: string | null; photo_key: string; created_at: number; display_name: string }>();
	return results.map((r) => ({
		id: r.id,
		lat: r.lat,
		lng: r.lng,
		note: r.note,
		photoKey: r.photo_key,
		displayName: r.display_name,
		added: monthOf(r.created_at),
		...toCounts(r)
	}));
}
```

4. Append:

```ts
/**
 * The drawer's view of one bench, read in one transaction. Public callers get published benches and the 20 most
 * recent visits; admins also get gone benches and every visit. Never includes user ids or exact times.
 */
export async function getBenchDetail(db: D1Database, benchId: string, viewer: Pick<User, 'id' | 'role'> | null): Promise<BenchDetail | null> {
	const isAdmin = viewer?.role === 'admin';
	const viewerId = viewer?.id ?? '';
	type BenchRow = CountRow & {
		id: string;
		status: 'published' | 'gone';
		note: string | null;
		photo_key: string;
		created_at: number;
		display_name: string;
	};
	type VisitRow = { display_name: string; visited_at: number; photo_key: string | null };
	type MineRow = { visited_at: number; photo_key: string | null; photo_status: VisitPhotoStatus | null; moderation_reason: string | null };
	const [bench, visits, mine, flag] = (await db.batch([
		db
			.prepare(
				`SELECT b.id, b.status, b.note, b.photo_key, b.created_at, u.display_name, ${COUNTS}
				 FROM benches b JOIN users u ON u.id = b.user_id
				 WHERE b.id = ?1 AND (b.status = 'published' OR (?2 = 1 AND b.status = 'gone'))`
			)
			.bind(benchId, isAdmin ? 1 : 0),
		db
			.prepare(
				`SELECT u.display_name, v.visited_at, CASE WHEN v.photo_status = 'published' THEN v.photo_key END AS photo_key
				 FROM visits v JOIN users u ON u.id = v.user_id
				 WHERE v.bench_id = ?1 ORDER BY v.visited_at DESC, v.user_id LIMIT ?2`
			)
			.bind(benchId, isAdmin ? -1 : VISIT_LIST_LIMIT),
		db.prepare('SELECT visited_at, photo_key, photo_status, moderation_reason FROM visits WHERE bench_id = ? AND user_id = ?').bind(benchId, viewerId),
		db.prepare('SELECT 1 AS hit FROM missing_reports WHERE bench_id = ? AND user_id = ?').bind(benchId, viewerId)
	])) as [D1Result<BenchRow>, D1Result<VisitRow>, D1Result<MineRow>, D1Result<{ hit: number }>];
	const row = bench.results[0];
	if (!row) return null;
	const detail: BenchDetail = {
		id: row.id,
		status: row.status,
		note: row.note,
		displayName: row.display_name,
		added: monthOf(row.created_at),
		photoKey: row.photo_key,
		missingCount: row.missing_count,
		...toCounts(row),
		visits: visits.results.map((v) => ({ displayName: v.display_name, month: monthOf(v.visited_at), photoKey: v.photo_key }))
	};
	if (viewer) {
		const own = mine.results[0];
		detail.myVisit = own
			? { month: monthOf(own.visited_at), photoKey: own.photo_key, photoStatus: own.photo_status, moderationReason: own.moderation_reason }
			: null;
		detail.iFlaggedMissing = flag.results.length > 0;
	}
	return detail;
}
```

Run: `npx vitest run test/benches.test.ts test/missing.test.ts test/visits.test.ts`
Expected: all PASS.

- [ ] **Step 9: Update the docs**

In `docs/architecture.md`, in the server modules table:

1. Replace the `benches.ts` row with: ``| `benches.ts` | All bench SQL: the bounding-box query with visit and missing counts, and the bench detail (`getBenchDetail`) |``
2. Add after it:

```
| `visits.ts` | All visit SQL: guarded visit writes that clear missing reports in the same batch, removal, stale-guarded photo status updates, lists for a user and for the review queue |
| `missing.ts` | Missing flags: the guarded flag, the queue revision, revision-guarded "Mark as gone" and "Clear flag", the flagged-bench queue |
```

In `docs/decision-log.md`, add to the section 7 table:

```
| 74 | A visit clears missing reports in the same batch with a `DELETE` that repeats the visit write's eligibility check; the missing revision is the bench's flag ids in order | Inside one transaction the repeated check is true exactly when the write happened, with no reliance on `changes()`; random flag ids make a cleared-and-reflagged bench look different even with the same count and times | None |
```

- [ ] **Step 10: Run all the checks**

Run every command in "Running the checks locally". Expected: all succeed.

- [ ] **Step 11: Commit**

```bash
git add app/.server/visits.ts app/.server/missing.ts app/.server/benches.ts test/helpers.ts test/visits.test.ts test/missing.test.ts test/benches.test.ts docs/architecture.md docs/decision-log.md
git commit -m "feat: add visit and missing-flag repositories, bench counts and bench detail" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 12: Open the pull request**

```bash
git push -u origin visits/2-repositories
```

Open a PR into `main` titled "Bench visits 2/7: visit and missing repositories, bench detail". Body: what changed, that nothing calls the new modules yet apart from the bbox query (whose JSON gains no fields until Task 5), and `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Wait for the checks and the council review.

---

### Task 3: Visit upload service and visit removal

The visit submission flow from the spec ("Visit photo flow"), and removing a visit with its photo. Still no routes.

**Files:**
- Create: `app/.server/visit-upload.ts`
- Modify: `app/.server/lifecycle.ts` (add `removeVisit`)
- Modify: `test/helpers.ts`
- Test: `test/visit-upload.test.ts` (new)
- Docs: `docs/architecture.md`, `docs/decision-log.md`

**Interfaces:**
- Consumes: Task 1 `checkImages`, `ModerationStatus`; Task 2 `recordVisit`, `recordVisitWithPhoto`, `applyVisitVerdict`, `markVisitPhotoRejected`, `getVisitByPhotoKey`, `deleteVisit`, `listHeldVisitPhotos`, `flagMissing`; v1 `LIMITS`, `sanitiseJpeg`, `reserveUpload`, `releaseUpload`, `putPhoto`, `deletePhotos`.
- Produces, in `app/.server/visit-upload.ts`:
  - `interface VisitDeps { db: D1Database; bucket: R2Bucket; moderator: Moderator; now?: () => number }`
  - `interface VisitPhoto { main: Uint8Array; thumb: Uint8Array }`
  - `type VisitResult = { kind: 'visited'; photo: { status: ModerationStatus; message: string } | null } | { kind: 'error'; httpStatus: 400 | 404 | 429 | 500; message: string; resetAt?: number }`
  - `submitVisit(deps: VisitDeps, user: User, benchId: string, photo: VisitPhoto | null): Promise<VisitResult>`
- Produces, in `app/.server/lifecycle.ts`: `removeVisit(db: D1Database, bucket: R2Bucket, benchId: string, userId: string): Promise<boolean>`
- Test helpers: `quietly`, `recordingBucket`, `photoKeysOf`, `slowModerator`, `storedObjects(photoKey): Promise<number>` (0 to 2).

- [ ] **Step 1: Add the test helpers**

In `test/helpers.ts`:

1. Replace the imports with:

```ts
import { env } from 'cloudflare:workers';
import { vi } from 'vitest';
import { insertBench, setBenchStatus } from '../app/.server/benches';
import { CLEAN } from '../app/.server/moderation/fake';
import { photoObjectKey } from '../app/.server/photos';
import type { BenchStatus, Moderator, Role, User, Verdict } from '../app/.server/types';
```

2. Append:

```ts
/** Runs fn with console.error silenced, for tests that deliberately trigger a logged failure. */
export async function quietly<T>(fn: () => Promise<T>): Promise<T> {
	const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		return await fn();
	} finally {
		spy.mockRestore();
	}
}

/** Records every R2 key written and deleted, delegating to the real bucket unless overridden. */
export function recordingBucket(overrides: { delete?: R2Bucket['delete'] } = {}) {
	const puts: string[] = [];
	const deletes: string[] = [];
	const bucket = {
		put: (key: string, value: ArrayBuffer | ArrayBufferView, options?: R2PutOptions) => {
			puts.push(key);
			return env.PHOTOS.put(key, value, options);
		},
		delete:
			overrides.delete ??
			(async (keys: string | string[]) => {
				deletes.push(...(Array.isArray(keys) ? keys : [keys]));
				return env.PHOTOS.delete(keys);
			})
	} as unknown as R2Bucket;
	return { bucket, puts, deletes };
}

/** The distinct photo keys among R2 object keys such as `<photo_key>/main.jpg`. */
export const photoKeysOf = (objectKeys: string[]): string[] => [...new Set(objectKeys.map((key) => key.split('/')[0]))];

/** A moderator that runs `during` while the first check is "in flight", then answers with `verdict`. */
export function slowModerator(during: () => Promise<void>, verdict: Verdict = CLEAN): Moderator {
	let ran = false;
	return {
		async moderate() {
			if (!ran) {
				ran = true;
				await during();
			}
			return verdict;
		}
	};
}

/** How many of a photo's two R2 objects exist: 2 when stored, 0 when fully deleted. */
export async function storedObjects(photoKey: string): Promise<number> {
	const heads = await Promise.all([env.PHOTOS.head(photoObjectKey(photoKey, 'main')), env.PHOTOS.head(photoObjectKey(photoKey, 'thumb'))]);
	return heads.filter((head) => head !== null).length;
}
```

- [ ] **Step 2: Write the failing service tests**

Create `test/visit-upload.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { setBenchStatus } from '../app/.server/benches';
import { removeVisit } from '../app/.server/lifecycle';
import { flagMissing } from '../app/.server/missing';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { photoObjectKey } from '../app/.server/photos';
import { reserveUpload, UPLOADS_PER_DAY } from '../app/.server/ratelimit';
import { subjectKeyOfUser } from '../app/.server/subject';
import type { Moderator, User } from '../app/.server/types';
import { submitVisit, type VisitDeps, type VisitPhoto } from '../app/.server/visit-upload';
import { listHeldVisitPhotos } from '../app/.server/visits';
import {
	buildJpeg,
	makeBench,
	makeUser,
	missingCount,
	photoKeysOf,
	quietly,
	recordingBucket,
	slowModerator,
	storedObjects,
	visitRow
} from './helpers';

const photo = (): VisitPhoto => ({ main: buildJpeg({ width: 1600, height: 1200, exif: true }), thumb: buildJpeg({ width: 400, height: 300 }) });
const deps = (moderator: Moderator = new FakeModerator(CLEAN), over: Partial<VisitDeps> = {}): VisitDeps => ({
	db: env.DB,
	bucket: env.PHOTOS,
	moderator,
	...over
});
const keyOf = async (benchId: string, user: User) => (await visitRow(benchId, user.id))?.photo_key ?? null;
const slotsOf = async (userId: string) => {
	const key = (await subjectKeyOfUser(env.DB, userId))!;
	return (await env.DB.prepare('SELECT COUNT(*) AS n FROM uploads WHERE subject_key = ?').bind(key).first<{ n: number }>())!.n;
};
const REPLACED = 'This photo has since been replaced or removed.';

describe('submitVisit', () => {
	it('records a visit without a photo and takes no upload slot', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		expect(await submitVisit(deps(), visitor, bench.id, null)).toEqual({ kind: 'visited', photo: null });
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_key: null, photo_status: null });
		expect(await slotsOf(visitor.id)).toBe(0);
	});

	it('publishes a clean photo, stores it sanitised and takes one slot', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const moderator = new FakeModerator(CLEAN);
		const result = await submitVisit(deps(moderator), visitor, bench.id, photo());
		expect(result).toMatchObject({ kind: 'visited', photo: { status: 'published' } });
		expect(moderator.calls).toBe(2);
		const key = (await keyOf(bench.id, visitor))!;
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_status: 'published', moderation_reason: null });
		const main = await env.PHOTOS.get(photoObjectKey(key, 'main'));
		expect(new TextDecoder('latin1').decode(await main!.arrayBuffer())).not.toContain('Exif');
		expect(await storedObjects(key)).toBe(2);
		expect(await slotsOf(visitor.id)).toBe(1);
	});

	it('holds a doubtful photo for review and still counts the visit', async () => {
		for (const verdict of [{ ...CLEAN, isBench: false }, { ...CLEAN, hasPeopleOrPlates: true }]) {
			const bench = await makeBench();
			const visitor = await makeUser();
			const result = await submitVisit(deps(new FakeModerator(verdict)), visitor, bench.id, photo());
			if (result.kind !== 'visited' || !result.photo) throw new Error('expected a photo outcome');
			expect(result.photo.status).toBe('pending');
			const row = (await visitRow(bench.id, visitor.id))!;
			expect(row).toMatchObject({ photo_status: 'pending', moderation_reason: result.photo.message });
			expect(await storedObjects(row.photo_key!)).toBe(2);
		}
	});

	it('rejects an unsafe photo: objects deleted, key forgotten, reason kept, visit counted', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const { bucket, puts } = recordingBucket();
		const result = await submitVisit(deps(new FakeModerator({ ...CLEAN, unsafe: true }), { bucket }), visitor, bench.id, photo());
		expect(result).toMatchObject({ kind: 'visited', photo: { status: 'rejected' } });
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({
			photo_key: null,
			photo_status: 'rejected',
			moderation_reason: expect.stringMatching(/inappropriate/)
		});
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
	});

	it('holds the photo for review when the check fails', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const result = await quietly(() => submitVisit(deps(new FakeModerator(new Error('AI down'))), visitor, bench.id, photo()));
		expect(result).toMatchObject({ kind: 'visited', photo: { status: 'pending', message: expect.stringMatching(/unavailable/) } });
	});

	it('keeps the photo on a revisit without one', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const key = await keyOf(bench.id, visitor);
		const before = (await visitRow(bench.id, visitor.id))!.visited_at;
		await submitVisit(deps(undefined, { now: () => before + 1000 }), visitor, bench.id, null);
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_key: key, photo_status: 'published', visited_at: before + 1000 });
	});

	it('replaces the photo on a revisit with one and deletes the old objects', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const old = (await keyOf(bench.id, visitor))!;
		await submitVisit(deps(), visitor, bench.id, photo());
		const current = (await keyOf(bench.id, visitor))!;
		expect(current).not.toBe(old);
		expect(await storedObjects(old)).toBe(0);
		expect(await storedObjects(current)).toBe(2);
	});

	it('discards a verdict for a photo that was replaced while it was being checked', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const seen: { replacement?: string | null } = {};
		const moderator = slowModerator(
			async () => {
				await submitVisit(deps(), visitor, bench.id, photo());
				seen.replacement = await keyOf(bench.id, visitor);
			},
			{ ...CLEAN, isBench: false }
		);
		const result = await submitVisit(deps(moderator), visitor, bench.id, photo());
		expect(result).toEqual({ kind: 'visited', photo: { status: 'rejected', message: REPLACED } });
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({
			photo_key: seen.replacement,
			photo_status: 'published',
			moderation_reason: null
		});
		expect(await storedObjects(seen.replacement!)).toBe(2);
	});

	it('still rejects an unsafe photo that was approved while it was being checked', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const moderator = slowModerator(
			async () => {
				await env.DB.prepare("UPDATE visits SET photo_status = 'published' WHERE bench_id = ? AND user_id = ?").bind(bench.id, visitor.id).run();
			},
			{ ...CLEAN, unsafe: true }
		);
		const result = await submitVisit(deps(moderator), visitor, bench.id, photo());
		expect(result).toMatchObject({ kind: 'visited', photo: { status: 'rejected' } });
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_key: null, photo_status: 'rejected' });
	});

	it('refuses invalid photos before taking a slot or storing anything', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const cases: VisitPhoto[] = [
			{ ...photo(), main: new Uint8Array([1, 2, 3, 4]) },
			{ ...photo(), main: buildJpeg({ pad: 1_500_001 }) },
			{ ...photo(), thumb: buildJpeg({ pad: 150_001 }) },
			{ ...photo(), main: buildJpeg({ width: 1601, height: 100 }) },
			{ ...photo(), thumb: buildJpeg({ width: 401, height: 100 }) }
		];
		for (const input of cases) {
			const moderator = new FakeModerator(CLEAN);
			expect(await submitVisit(deps(moderator), visitor, bench.id, input)).toMatchObject({ kind: 'error', httpStatus: 400 });
			expect(moderator.calls).toBe(0);
		}
		expect(await slotsOf(visitor.id)).toBe(0);
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
	});

	it('refuses a photo at the daily limit with a reset time, but still saves a visit without one', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const now = Date.now();
		for (let i = 0; i < UPLOADS_PER_DAY; i++) await reserveUpload(env.DB, visitor.id, now - 1000 + i);
		const result = await submitVisit(deps(), visitor, bench.id, photo());
		expect(result).toMatchObject({ kind: 'error', httpStatus: 429 });
		expect((result as { resetAt?: number }).resetAt).toBeGreaterThan(now);
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
		expect(await submitVisit(deps(), visitor, bench.id, null)).toEqual({ kind: 'visited', photo: null });
	});

	it('gives the slot back and keeps the existing photo when storage fails', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const old = (await keyOf(bench.id, visitor))!;

		const { bucket, puts } = recordingBucket();
		let calls = 0;
		const thumbFails = {
			put: (key: string, value: ArrayBufferView, options?: R2PutOptions) =>
				++calls === 2 ? Promise.reject(new Error('R2 down')) : bucket.put(key, value, options),
			delete: bucket.delete
		} as unknown as R2Bucket;
		const result = await quietly(() => submitVisit(deps(undefined, { bucket: thumbFails }), visitor, bench.id, photo()));
		expect(result).toMatchObject({ kind: 'error', httpStatus: 500 });
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
		expect(await keyOf(bench.id, visitor)).toBe(old);
		expect(await storedObjects(old)).toBe(2);
		expect(await slotsOf(visitor.id)).toBe(1);
	});

	it('deletes the new objects, gives the slot back and keeps the visit when the database write fails', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const before = (await visitRow(bench.id, visitor.id))!;

		const { bucket, puts } = recordingBucket();
		const db = {
			prepare: (sql: string) => {
				if (sql.includes('INSERT INTO visits')) throw new Error('D1 down');
				return env.DB.prepare(sql);
			},
			batch: (statements: D1PreparedStatement[]) => env.DB.batch(statements)
		} as unknown as D1Database;
		const result = await quietly(() => submitVisit(deps(undefined, { db, bucket }), visitor, bench.id, photo()));
		expect(result).toMatchObject({ kind: 'error', httpStatus: 500 });
		expect(photoKeysOf(puts).length).toBe(1);
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
		expect(await visitRow(bench.id, visitor.id)).toEqual(before);
		expect(await storedObjects(before.photo_key!)).toBe(2);
		expect(await slotsOf(visitor.id)).toBe(1);
	});

	it('keeps the visit, photo and slot when the verdict cannot be written; the photo waits for review', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const db = {
			prepare: (sql: string) => {
				if (sql.includes('UPDATE visits SET photo_status')) throw new Error('D1 down');
				return env.DB.prepare(sql);
			},
			batch: (statements: D1PreparedStatement[]) => env.DB.batch(statements)
		} as unknown as D1Database;
		const result = await quietly(() => submitVisit(deps(undefined, { db }), visitor, bench.id, photo()));
		expect(result).toEqual({ kind: 'visited', photo: { status: 'pending', message: 'Thanks for visiting. Your photo is waiting for review.' } });
		const row = (await visitRow(bench.id, visitor.id))!;
		expect(row).toMatchObject({ photo_status: 'pending', moderation_reason: null });
		expect(await storedObjects(row.photo_key!)).toBe(2);
		expect(await slotsOf(visitor.id)).toBe(1);
		expect((await listHeldVisitPhotos(env.DB)).map((item) => item.photoKey)).toContain(row.photo_key);
	});

	it('writes nothing on a bench that is not published, and gives the slot back', async () => {
		for (const status of ['pending', 'rejected', 'gone'] as const) {
			const bench = await makeBench(status);
			const visitor = await makeUser();
			expect(await submitVisit(deps(), visitor, bench.id, null)).toMatchObject({ kind: 'error', httpStatus: 404 });
			const { bucket, puts } = recordingBucket();
			expect(await submitVisit(deps(undefined, { bucket }), visitor, bench.id, photo())).toMatchObject({ kind: 'error', httpStatus: 404 });
			for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
			expect(await slotsOf(visitor.id)).toBe(0);
			expect(await visitRow(bench.id, visitor.id)).toBeNull();
		}
	});

	it('writes nothing for a user suspended mid-request', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await env.DB.prepare('UPDATE users SET banned = 1 WHERE id = ?').bind(visitor.id).run();
		expect(await submitVisit(deps(), visitor, bench.id, null)).toMatchObject({ kind: 'error', httpStatus: 404 });
		const { bucket, puts } = recordingBucket();
		expect(await submitVisit(deps(undefined, { bucket }), visitor, bench.id, photo())).toMatchObject({ kind: 'error', httpStatus: 404 });
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
		expect(await slotsOf(visitor.id)).toBe(0);
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
	});

	it('refuses an account deleted mid-request before storing anything', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(visitor.id).run();
		const { bucket, puts } = recordingBucket();
		const moderator = new FakeModerator(CLEAN);
		expect(await submitVisit(deps(moderator, { bucket }), visitor, bench.id, photo())).toMatchObject({ kind: 'error', httpStatus: 404 });
		expect(puts.length).toBe(0);
		expect(moderator.calls).toBe(0);
	});

	it('clears missing reports when the visit is saved, and not when it is refused', async () => {
		const bench = await makeBench();
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		const suspended = await makeUser();
		await env.DB.prepare('UPDATE users SET banned = 1 WHERE id = ?').bind(suspended.id).run();
		await submitVisit(deps(), suspended, bench.id, null);
		expect(await missingCount(bench.id)).toBe(2);
		await submitVisit(deps(), await makeUser(), bench.id, photo());
		expect(await missingCount(bench.id)).toBe(0);
	});

	it('leaves only the winning photo when two replacements overlap', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const first = (await keyOf(bench.id, visitor))!;

		const { bucket, puts } = recordingBucket();
		let raced = false;
		// After the outer upload has written its objects, and before its database write, a second replacement runs to the end.
		const racing = {
			put: async (key: string, value: ArrayBufferView, options?: R2PutOptions) => {
				const written = await bucket.put(key, value, options);
				if (!raced && key.endsWith('/thumb.jpg')) {
					raced = true;
					await submitVisit(deps(undefined, { bucket }), visitor, bench.id, photo());
				}
				return written;
			},
			delete: bucket.delete
		} as unknown as R2Bucket;
		await submitVisit(deps(undefined, { bucket: racing }), visitor, bench.id, photo());

		const winner = (await keyOf(bench.id, visitor))!;
		const all = [first, ...photoKeysOf(puts)];
		expect(new Set(all).size).toBe(3);
		for (const key of all) expect(await storedObjects(key)).toBe(key === winner ? 2 : 0);
	});

	it('leaves no objects behind when a removal lands before a replacement is written', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const first = (await keyOf(bench.id, visitor))!;

		const { bucket, puts } = recordingBucket();
		let raced = false;
		const racing = {
			put: async (key: string, value: ArrayBufferView, options?: R2PutOptions) => {
				const written = await bucket.put(key, value, options);
				if (!raced && key.endsWith('/thumb.jpg')) {
					raced = true;
					await removeVisit(env.DB, env.PHOTOS, bench.id, visitor.id);
				}
				return written;
			},
			delete: bucket.delete
		} as unknown as R2Bucket;
		await submitVisit(deps(undefined, { bucket: racing }), visitor, bench.id, photo());

		// The removal took the old visit and its photo; the replacement then recorded a fresh visit with its own photo.
		const current = (await keyOf(bench.id, visitor))!;
		expect(await storedObjects(first)).toBe(0);
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(key === current ? 2 : 0);
	});

	it('leaves no objects behind when a removal lands while the new photo is being checked', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const { bucket, puts } = recordingBucket();
		const moderator = slowModerator(async () => {
			await removeVisit(env.DB, env.PHOTOS, bench.id, visitor.id);
		});
		const result = await submitVisit(deps(moderator, { bucket }), visitor, bench.id, photo());
		expect(result).toEqual({ kind: 'visited', photo: { status: 'rejected', message: REPLACED } });
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
	});
});

describe('removeVisit', () => {
	it('removes a visit and its photo whatever the bench status, and is quiet when there is nothing to remove', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const key = (await keyOf(bench.id, visitor))!;
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		expect(await removeVisit(env.DB, env.PHOTOS, bench.id, visitor.id)).toBe(true);
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
		expect(await storedObjects(key)).toBe(0);
		expect(await removeVisit(env.DB, env.PHOTOS, bench.id, visitor.id)).toBe(false);
	});
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `npx vitest run test/visit-upload.test.ts`
Expected: FAIL, cannot resolve `../app/.server/visit-upload` and `removeVisit` is not exported.

- [ ] **Step 4: Add `removeVisit` to the lifecycle module**

In `app/.server/lifecycle.ts` add `import { deleteVisit } from './visits';` after the other imports (keep them sorted: it goes last), and add after `removeBench`:

```ts
/**
 * Removes the user's own visit to a bench, whatever the bench's status, then its photo. The key is read in the
 * same transaction as the delete, so the objects deleted are exactly the ones the removed row referenced.
 */
export async function removeVisit(db: D1Database, bucket: R2Bucket, benchId: string, userId: string): Promise<boolean> {
	const { removed, photoKey } = await deleteVisit(db, benchId, userId);
	if (photoKey) await tryDeletePhotos(bucket, photoKey);
	return removed;
}
```

- [ ] **Step 5: Write the visit service**

Create `app/.server/visit-upload.ts`:

```ts
import { sanitiseJpeg } from './jpeg';
import { type CheckResult, checkImages } from './moderation/check';
import { deletePhotos, putPhoto } from './photos';
import { releaseUpload, reserveUpload } from './ratelimit';
import type { ModerationStatus, Moderator, User } from './types';
import { LIMITS } from './upload';
import { applyVisitVerdict, getVisitByPhotoKey, markVisitPhotoRejected, recordVisit, recordVisitWithPhoto } from './visits';

export interface VisitDeps {
	db: D1Database;
	bucket: R2Bucket;
	moderator: Moderator;
	now?: () => number;
}

export interface VisitPhoto {
	main: Uint8Array;
	thumb: Uint8Array;
}

export type VisitPhotoOutcome = { status: ModerationStatus; message: string };

export type VisitResult =
	| { kind: 'visited'; photo: VisitPhotoOutcome | null }
	| { kind: 'error'; httpStatus: 400 | 404 | 429 | 500; message: string; resetAt?: number };

const NOT_FOUND: VisitResult = { kind: 'error', httpStatus: 404, message: 'Bench not found.' };
const NOT_SAVED: VisitResult = { kind: 'error', httpStatus: 500, message: 'The visit could not be saved. Please try again.' };
const bad = (message: string): VisitResult => ({ kind: 'error', httpStatus: 400, message });

const MESSAGES: Record<ModerationStatus, string> = {
	published: 'Thanks for visiting. Your photo is on the bench.',
	pending: 'Thanks for visiting. Your photo is waiting for review.',
	rejected: 'Thanks for visiting. Your photo was not accepted.'
};
const REPLACED = 'This photo has since been replaced or removed.';

/** R2 is cleaned up after the database; a failure leaves an unreachable object, never a row pointing at nothing. */
async function tryDeletePhotos(bucket: R2Bucket, photoKey: string): Promise<void> {
	try {
		await deletePhotos(bucket, photoKey);
	} catch (error) {
		console.error('Could not delete visit photos', photoKey, error);
	}
}

/**
 * A visit submission: records the visit (clearing the bench's missing reports) and, with a photo, stores and
 * checks it. Without a photo nothing touches R2, the upload limit or the moderator.
 */
export async function submitVisit(deps: VisitDeps, user: User, benchId: string, photo: VisitPhoto | null): Promise<VisitResult> {
	const now = (deps.now ?? Date.now)();

	if (!photo) {
		try {
			return (await recordVisit(deps.db, benchId, user.id, now)) ? { kind: 'visited', photo: null } : NOT_FOUND;
		} catch (error) {
			console.error('Could not record visit', error);
			return NOT_SAVED;
		}
	}

	if (photo.main.length > LIMITS.mainBytes) return bad('The photo is too large.');
	if (photo.thumb.length > LIMITS.thumbBytes) return bad('The thumbnail is too large.');
	const main = sanitiseJpeg(photo.main, LIMITS.mainEdge);
	if (!main.ok) return bad(`The photo could not be used: ${main.error}.`);
	const thumb = sanitiseJpeg(photo.thumb, LIMITS.thumbEdge);
	if (!thumb.ok) return bad(`The thumbnail could not be used: ${thumb.error}.`);

	// The slot is taken before any storage or AI work, as for bench photos; it is shared with them.
	let slot: Awaited<ReturnType<typeof reserveUpload>>;
	try {
		slot = await reserveUpload(deps.db, user.id, now);
	} catch (error) {
		console.error('Could not reserve an upload slot', error);
		return NOT_SAVED;
	}
	if (!slot.ok) {
		// The account was deleted after this request was authenticated.
		if (slot.reason === 'no_owner') return NOT_FOUND;
		return { kind: 'error', httpStatus: 429, message: 'You have reached the daily upload limit.', resetAt: slot.resetAt };
	}
	const slotId = slot.id;
	const photoKey = crypto.randomUUID();

	/** Undoes a failed upload: the new objects go and the slot is given back. The visit and any earlier photo are untouched. */
	const abandon = async (result: VisitResult): Promise<VisitResult> => {
		await tryDeletePhotos(deps.bucket, photoKey);
		await releaseUpload(deps.db, slotId).catch((error) => console.error('Could not release upload slot', error));
		return result;
	};

	try {
		await putPhoto(deps.bucket, photoKey, 'main', main.bytes);
		await putPhoto(deps.bucket, photoKey, 'thumb', thumb.bytes);
	} catch (error) {
		console.error('Could not save visit photos', error);
		return abandon(NOT_SAVED);
	}

	let previousPhotoKey: string | null;
	try {
		const write = await recordVisitWithPhoto(deps.db, benchId, user.id, photoKey, now);
		// The bench is no longer published, or the visitor was suspended or deleted mid-request.
		if (!write.committed) return abandon(NOT_FOUND);
		previousPhotoKey = write.previousPhotoKey;
	} catch (error) {
		console.error('Could not record visit', error);
		return abandon(NOT_SAVED);
	}
	// No row references the displaced key any more, so its objects can go.
	if (previousPhotoKey) await tryDeletePhotos(deps.bucket, previousPhotoKey);

	// From here the visit counts and the slot is kept, whatever the verdict.
	const outcome = await checkImages(deps.moderator, main.bytes, thumb.bytes);
	return { kind: 'visited', photo: await applyOutcome(deps, photoKey, outcome) };
}

/**
 * Records the check's result against this upload's key only. If writing it fails, the photo stays pending with
 * no reason, so it appears in the admin queue.
 */
async function applyOutcome(deps: VisitDeps, photoKey: string, outcome: CheckResult): Promise<VisitPhotoOutcome> {
	try {
		if (outcome.status === 'rejected') {
			// Unsafe always rejects its own upload, even over an approval made during the check. If the row has
			// moved on to another key, no row references this one and deleting its objects is still right.
			const reason = outcome.reason ?? MESSAGES.rejected;
			await markVisitPhotoRejected(deps.db, photoKey, reason, 'any');
			await tryDeletePhotos(deps.bucket, photoKey);
			return { status: 'rejected', message: reason };
		}
		if (await applyVisitVerdict(deps.db, photoKey, outcome.status, outcome.reason)) {
			return { status: outcome.status, message: outcome.reason ?? MESSAGES[outcome.status] };
		}
		// Someone decided first (an admin, a newer upload, a removal or a ban): their decision stands.
		const current = await getVisitByPhotoKey(deps.db, photoKey);
		if (!current?.photoStatus) return { status: 'rejected', message: REPLACED };
		return { status: current.photoStatus, message: MESSAGES[current.photoStatus] };
	} catch (error) {
		console.error('Could not record the moderation result', error);
		return { status: 'pending', message: MESSAGES.pending };
	}
}
```

- [ ] **Step 6: Run the tests**

Run: `npx vitest run test/visit-upload.test.ts`
Expected: all PASS.

- [ ] **Step 7: Update the docs**

In `docs/architecture.md`:

1. In the server modules table add after the `upload.ts` row: ``| `visit-upload.ts` | `submitVisit`: a visit submission, with the whole visit photo pipeline when a photo is sent |``
2. Insert this subsection immediately before `### Browsing`:

````markdown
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
````

In `docs/decision-log.md` add to the section 7 table:

```
| 75 | If a visit photo's verdict cannot be written, the visit, objects and slot are kept and the photo waits in the queue with no reason; a verdict that arrives for a replaced or removed photo tells the visitor "This photo has since been replaced or removed." | The visit already counts once its batch commits; the queue lists undecided photos, as it does undecided benches | An admin may see a few undecided photos to approve by hand |
```

- [ ] **Step 8: Run all the checks**

Run every command in "Running the checks locally". Expected: all succeed.

- [ ] **Step 9: Commit**

```bash
git add app/.server/visit-upload.ts app/.server/lifecycle.ts test/helpers.ts test/visit-upload.test.ts docs/architecture.md docs/decision-log.md
git commit -m "feat: add the visit submission service and visit removal" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 10: Open the pull request**

```bash
git push -u origin visits/3-visit-service
```

Open a PR into `main` titled "Bench visits 3/7: visit submission service". Body: what changed, the failure and race cases the tests cover, and `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Wait for the checks and the council review.

---

### Task 4: Lifecycle, admin actions and review queue cards

Deleting a bench or an account and banning a user now clean up visits and their photos; admins can approve, reject and remove visit photos, ban a visitor, mark a flagged bench gone and clear a flag, from new cards on `/admin`. This lands before anything lets users upload a visit photo (Task 5), so every held photo can be reviewed, and every deletion and ban cleans up visit photos, from the moment uploads exist. Route-level admin guards are `requireSameOrigin` and `requireAdmin`, unchanged; the action itself stays thin, as in v1, and the lifecycle functions it calls are tested here. Visit photo thumbnails on the new cards are served once Task 5 teaches `/photos` about visit photos; until then no visit photos exist outside the tests.

**Files:**
- Modify: `app/.server/lifecycle.ts`
- Create: `app/components/confirm-dialog.tsx`
- Modify: `app/routes/admin.tsx` (loader, action and cards)
- Test: `test/visit-lifecycle.test.ts` (new)
- Docs: `docs/architecture.md`, `docs/decision-log.md`

**Interfaces:**
- Consumes: Task 2 `markVisitPhotoPublished`, `markVisitPhotoRejected`, `markGone`, `clearMissingFlags`, `getBenchDetail`, `flagMissing`, `listHeldVisitPhotos`, `HeldVisitPhoto`, `listPublishedVisitPhotosOfQueuedBenches`, `QueuedBenchVisitPhoto`, `listFlaggedBenches`, `FlaggedBench`; Task 3 `submitVisit`, `removeVisit`, test helpers; v1 `servePhoto` (with Task 1's `access.ts`), `listQueue`, `formatMonth`.
- Produces, in `app/.server/lifecycle.ts`:
  - `removeBench`, `deleteAccount`, `banUser`, `banBenchOwner` (same signatures as v1) also delete visit photos as the spec says
  - `approveVisitPhoto(db, photoKey): Promise<boolean>` (requires `pending`)
  - `rejectVisitPhoto(db, bucket, photoKey): Promise<boolean>` (requires `pending`; reason "Rejected by a moderator.")
  - `removeVisitPhoto(db, bucket, photoKey): Promise<boolean>` (requires `published`; reason "Removed by a moderator.")
  - `type VisitorBanResult = 'banned' | 'is_admin' | 'stale'`; `banVisitor(db, bucket, photoKey): Promise<VisitorBanResult>` (finds the visitor only through a still-pending upload)
- Produces, in `app/components/confirm-dialog.tsx`: `ConfirmDialog({ trigger, title, description, action, onConfirm, tone? })` (Tasks 6 and 7 reuse it)
- Produces, on `/admin`: the loader returns `{ queue, heldPhotos, flagged, queuedVisitPhotos }`; cards for held and undecided visit photos (`HeldVisitPhotoCard`), benches flagged missing (`MissingCard`) and the published visit photos of queued benches; action intents `approveVisitPhoto`, `rejectVisitPhoto`, `removeVisitPhoto`, `banVisitor` (field `photoKey`) and `markGone`, `clearMissing` (fields `benchId`, `revision`). Stale requests return 409 `{ message }` ("This has changed since the page loaded. Reload and review it again."); success returns `{ ok: true }`.

- [ ] **Step 1: Write the failing lifecycle tests**

Create `test/visit-lifecycle.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { servePhoto } from '../app/.server/access';
import { upsertGoogleUser } from '../app/.server/auth/users';
import { getBenchDetail, setBenchStatus } from '../app/.server/benches';
import {
	approveVisitPhoto,
	banUser,
	banVisitor,
	deleteAccount,
	rejectVisitPhoto,
	removeBench,
	removeVisit,
	removeVisitPhoto
} from '../app/.server/lifecycle';
import { flagMissing } from '../app/.server/missing';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import type { User, Verdict } from '../app/.server/types';
import { submitVisit } from '../app/.server/visit-upload';
import { recordVisit } from '../app/.server/visits';
import { buildJpeg, makeBench, makeUser, missingCount, quietly, storedObjects, visitRow } from './helpers';

/** Records a visit with a photo and returns its key. The bench must be published. */
async function visitWithPhoto(benchId: string, visitor: User, verdict: Verdict = CLEAN): Promise<string> {
	const result = await submitVisit({ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(verdict) }, visitor, benchId, {
		main: buildJpeg(),
		thumb: buildJpeg({ width: 400, height: 300 })
	});
	if (result.kind !== 'visited') throw new Error(result.message);
	return (await visitRow(benchId, visitor.id))!.photo_key!;
}

const HELD: Verdict = { ...CLEAN, isBench: false };

function failingBucket(): R2Bucket {
	return new Proxy(env.PHOTOS, {
		get(target, prop) {
			if (prop === 'delete') return () => Promise.reject(new Error('r2 down'));
			const value = Reflect.get(target, prop);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
}

describe('deletions and bans with visits', () => {
	it("deleting a bench deletes its visitors' photos", async () => {
		const bench = await makeBench();
		const keys = [await visitWithPhoto(bench.id, await makeUser()), await visitWithPhoto(bench.id, await makeUser())];
		expect(await removeBench(env.DB, env.PHOTOS, bench.id, bench.owner)).toBe(true);
		for (const key of keys) expect(await storedObjects(key)).toBe(0);
	});

	it("deleting an account deletes the user's visit photos and the visit photos on the user's benches", async () => {
		const user = await makeUser();
		const own = await makeBench('published', user);
		const elsewhere = await makeBench();
		const onOwn = await visitWithPhoto(own.id, await makeUser());
		const byUser = await visitWithPhoto(elsewhere.id, user);
		const stranger = await makeUser();
		const unrelated = await visitWithPhoto(elsewhere.id, stranger);

		await deleteAccount(env.DB, env.PHOTOS, user.id);
		expect(await storedObjects(onOwn)).toBe(0);
		expect(await storedObjects(byUser)).toBe(0);
		expect(await storedObjects(unrelated)).toBe(2);
		expect(await visitRow(elsewhere.id, stranger.id)).not.toBeNull();
		expect(await visitRow(elsewhere.id, user.id)).toBeNull();
	});

	it("deletes a visit photo that lands on the user's bench while the account is being deleted", async () => {
		const user = await makeUser();
		const own = await makeBench('published', user);
		let lateKey = '';
		const db = new Proxy(env.DB, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						if (!lateKey) lateKey = await visitWithPhoto(own.id, await makeUser());
						return target.batch(statements);
					};
				}
				const value = Reflect.get(target, prop);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		await deleteAccount(db, env.PHOTOS, user.id);
		expect(lateKey).not.toBe('');
		expect(await storedObjects(lateKey)).toBe(0);
	});

	it("a ban removes the user's visits, visit photos and flags, and keeps other people's visits to the user's benches", async () => {
		const { user } = await upsertGoogleUser(env.DB, `g-${crypto.randomUUID()}`, 'Mallory');
		const own = await makeBench('published', user);
		const elsewhere = await makeBench();
		const flagged = await makeBench();
		const byUser = await visitWithPhoto(elsewhere.id, user);
		await flagMissing(env.DB, flagged.id, user.id);
		const guest = await makeUser();
		const guestKey = await visitWithPhoto(own.id, guest);

		expect(await banUser(env.DB, env.PHOTOS, user.id)).toBe('banned');
		expect(await visitRow(elsewhere.id, user.id)).toBeNull();
		expect(await storedObjects(byUser)).toBe(0);
		expect(await missingCount(flagged.id)).toBe(0);
		// The guest's visit stays, but the bench is now rejected, so the photo is only for the guest and admins.
		expect(await visitRow(own.id, guest.id)).not.toBeNull();
		expect(await storedObjects(guestKey)).toBe(2);
		// Until Task 5 teaches access.ts about visit photos, every visit photo is a 404; this assertion starts
		// testing the access rule (published visit photo on a rejected bench: visitor and admins only) in Task 5,
		// whose own access tests cover it directly.
		const res = await servePhoto(env.DB, env.PHOTOS, null, guestKey, 'main');
		expect(res.status).toBe(404);
	});

	it('keeps the database changes when deleting visit photos fails', async () => {
		await quietly(async () => {
			const bench = await makeBench();
			const key = await visitWithPhoto(bench.id, await makeUser());
			expect(await removeVisitPhoto(env.DB, failingBucket(), key)).toBe(true);
			expect(await removeBench(env.DB, failingBucket(), bench.id, bench.owner)).toBe(true);
		});
	});
});

describe('admin visit photo actions', () => {
	it('approves and rejects only a pending photo, and removes only a published one', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const held = await visitWithPhoto(bench.id, visitor, HELD);
		expect(await removeVisitPhoto(env.DB, env.PHOTOS, held)).toBe(false);
		expect(await approveVisitPhoto(env.DB, held)).toBe(true);
		expect(await approveVisitPhoto(env.DB, held)).toBe(false);
		expect(await rejectVisitPhoto(env.DB, env.PHOTOS, held)).toBe(false);
		expect(await removeVisitPhoto(env.DB, env.PHOTOS, held)).toBe(true);
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({
			photo_key: null,
			photo_status: 'rejected',
			moderation_reason: 'Removed by a moderator.'
		});
		expect(await storedObjects(held)).toBe(0);
		expect(await removeVisitPhoto(env.DB, env.PHOTOS, held)).toBe(false);

		const other = await makeUser();
		const second = await visitWithPhoto(bench.id, other, HELD);
		expect(await rejectVisitPhoto(env.DB, env.PHOTOS, second)).toBe(true);
		expect(await visitRow(bench.id, other.id)).toMatchObject({
			photo_key: null,
			photo_status: 'rejected',
			moderation_reason: 'Rejected by a moderator.'
		});
		expect(await storedObjects(second)).toBe(0);
	});

	it('approving a held photo leaves missing reports alone', async () => {
		const bench = await makeBench();
		const key = await visitWithPhoto(bench.id, await makeUser(), HELD);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		expect(await approveVisitPhoto(env.DB, key)).toBe(true);
		expect(await missingCount(bench.id)).toBe(2);
	});

	it("lets admins see and remove the 21st visit's photo and a photo on a gone bench", async () => {
		const admin = await makeUser({ role: 'admin' });
		const bench = await makeBench();
		const oldest = await visitWithPhoto(bench.id, await makeUser());
		const later = Date.now() + 60_000;
		for (let i = 0; i < 20; i++) await recordVisit(env.DB, bench.id, (await makeUser()).id, later + i);
		expect((await getBenchDetail(env.DB, bench.id, null))!.visits.map((v) => v.photoKey)).not.toContain(oldest);
		expect((await getBenchDetail(env.DB, bench.id, admin))!.visits.map((v) => v.photoKey)).toContain(oldest);
		expect(await removeVisitPhoto(env.DB, env.PHOTOS, oldest)).toBe(true);

		const goneBench = await makeBench();
		const onGone = await visitWithPhoto(goneBench.id, await makeUser());
		await setBenchStatus(env.DB, goneBench.id, 'gone', null);
		expect((await getBenchDetail(env.DB, goneBench.id, admin))!.visits.map((v) => v.photoKey)).toContain(onGone);
		expect(await removeVisitPhoto(env.DB, env.PHOTOS, onGone)).toBe(true);
		expect(await storedObjects(onGone)).toBe(0);
	});

	it('bans a visitor found through their held photo, but never an admin', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = await visitWithPhoto(bench.id, visitor, HELD);
		expect(await banVisitor(env.DB, env.PHOTOS, key)).toBe('banned');
		const row = await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(visitor.id).first<{ banned: number }>();
		expect(row!.banned).toBe(1);
		expect(await storedObjects(key)).toBe(0);

		const admin = await makeUser({ role: 'admin' });
		const adminKey = await visitWithPhoto(bench.id, admin, HELD);
		expect(await banVisitor(env.DB, env.PHOTOS, adminKey)).toBe('is_admin');
		expect(await banVisitor(env.DB, env.PHOTOS, crypto.randomUUID())).toBe('stale');
	});

	it('bans nobody from a card whose photo has since been approved, replaced or removed', async () => {
		const isBanned = async (user: User) =>
			(await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(user.id).first<{ banned: number }>())!.banned === 1;
		const bench = await makeBench();

		const approved = await makeUser();
		const approvedKey = await visitWithPhoto(bench.id, approved, HELD);
		expect(await approveVisitPhoto(env.DB, approvedKey)).toBe(true);
		expect(await banVisitor(env.DB, env.PHOTOS, approvedKey)).toBe('stale');
		expect(await isBanned(approved)).toBe(false);
		expect(await storedObjects(approvedKey)).toBe(2);

		const replaced = await makeUser();
		const oldKey = await visitWithPhoto(bench.id, replaced, HELD);
		const newKey = await visitWithPhoto(bench.id, replaced, HELD);
		expect(newKey).not.toBe(oldKey);
		expect(await banVisitor(env.DB, env.PHOTOS, oldKey)).toBe('stale');
		expect(await isBanned(replaced)).toBe(false);
		expect(await visitRow(bench.id, replaced.id)).toMatchObject({ photo_key: newKey, photo_status: 'pending' });

		const rejected = await makeUser();
		const rejectedKey = await visitWithPhoto(bench.id, rejected, HELD);
		expect(await rejectVisitPhoto(env.DB, env.PHOTOS, rejectedKey)).toBe(true);
		expect(await banVisitor(env.DB, env.PHOTOS, rejectedKey)).toBe('stale');
		expect(await isBanned(rejected)).toBe(false);

		const removed = await makeUser();
		const removedKey = await visitWithPhoto(bench.id, removed, HELD);
		expect(await removeVisit(env.DB, env.PHOTOS, bench.id, removed.id)).toBe(true);
		expect(await banVisitor(env.DB, env.PHOTOS, removedKey)).toBe('stale');
		expect(await isBanned(removed)).toBe(false);
	});

	it('bans nobody when the photo is approved between finding the visitor and banning', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = await visitWithPhoto(bench.id, visitor, HELD);
		// The approval lands after banVisitor has looked the visitor up, just before its ban batch runs.
		let raced = false;
		const db = new Proxy(env.DB, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						if (!raced) {
							raced = true;
							expect(await approveVisitPhoto(env.DB, key)).toBe(true);
						}
						return target.batch(statements);
					};
				}
				const value = Reflect.get(target, prop);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		expect(await banVisitor(db, env.PHOTOS, key)).toBe('stale');
		const row = await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(visitor.id).first<{ banned: number }>();
		expect(row!.banned).toBe(0);
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_key: key, photo_status: 'published' });
		expect(await storedObjects(key)).toBe(2);
	});
});
```

Run: `npx vitest run test/visit-lifecycle.test.ts`
Expected: FAIL (the new lifecycle functions are not exported).

- [ ] **Step 2: Clean up visits on deletion and ban, and add the admin visit photo actions**

In `app/.server/lifecycle.ts`:

1. Replace the imports with:

```ts
import { getBench, setBenchStatus } from './benches';
import { deletePhotos } from './photos';
import { QUEUE_REVISION } from './reports';
import { subjectKeyFor } from './subject';
import type { User } from './types';
import { deleteVisit, markVisitPhotoPublished, markVisitPhotoRejected } from './visits';
```

2. Replace `removeBench` with:

```ts
export async function removeBench(db: D1Database, bucket: R2Bucket, benchId: string, actor: User): Promise<boolean> {
	const bench = await getBench(db, benchId);
	if (!bench) return false;
	if (bench.userId !== actor.id && actor.role !== 'admin') return false;
	// One transaction: the visit photos listed are exactly the ones whose rows the delete removes (visits cascade).
	const [visitPhotos] = await db.batch<{ photo_key: string }>([
		db.prepare('SELECT photo_key FROM visits WHERE bench_id = ? AND photo_key IS NOT NULL').bind(benchId),
		db.prepare('DELETE FROM benches WHERE id = ?').bind(benchId)
	]);
	await tryDeletePhotos(bucket, bench.photoKey);
	for (const { photo_key } of visitPhotos.results) await tryDeletePhotos(bucket, photo_key);
	return true;
}
```

3. Replace `banSubject` with the version below. It takes an optional `heldPhotoKey`: when given, every write in the batch is conditional on that photo still being pending, uploaded by this account, which is not an admin. The batch is one transaction, so an approval, replacement or removal that lands after `banVisitor` looked the visitor up makes the whole ban a no-op instead of banning from a stale card.

```ts
/**
 * Suspends a Google account (see banBenchOwner and banVisitor). With `heldPhotoKey`, every statement also requires
 * that photo to still be pending and uploaded by this non-admin account, checked inside the same transaction;
 * returns false, having changed nothing, when it no longer is.
 */
async function banSubject(db: D1Database, bucket: R2Bucket, sub: string, heldPhotoKey?: string): Promise<boolean> {
	const subjectKey = await subjectKeyFor(sub);
	const owner = '(SELECT id FROM users WHERE google_sub = ?1)';
	// ?1 is always the Google account; the guard's photo key takes the next free parameter of each statement.
	const guard = (n: number) =>
		heldPhotoKey === undefined
			? ''
			: ` AND EXISTS (SELECT 1 FROM visits gv JOIN users gu ON gu.id = gv.user_id
			     WHERE gv.photo_key = ?${n} AND gv.photo_status = 'pending' AND gu.google_sub = ?1 AND gu.role <> 'admin')`;
	const extra = heldPhotoKey === undefined ? [] : [heldPhotoKey];
	const statements = [
		db.prepare(`SELECT 1 AS ok WHERE ?1 IS NOT NULL${guard(2)}`).bind(sub, ...extra),
		db
			.prepare(`INSERT OR IGNORE INTO banned_subjects (subject_key, created_at) SELECT ?2, ?3 WHERE 1${guard(4)}`)
			.bind(sub, subjectKey, Date.now(), ...extra),
		db.prepare(`UPDATE users SET banned = 1 WHERE google_sub = ?1${guard(2)}`).bind(sub, ...extra),
		db.prepare(`DELETE FROM sessions WHERE user_id IN ${owner}${guard(2)}`).bind(sub, ...extra),
		db
			.prepare(`UPDATE benches SET status = 'rejected', moderation_reason = 'Account suspended.' WHERE user_id IN ${owner}${guard(2)}`)
			.bind(sub, ...extra),
		// The user's own visits and flags go. Other people's visits to the user's benches stay; those benches are
		// now rejected, so their visit photos are hidden by the access rules.
		db.prepare(`SELECT photo_key FROM visits WHERE user_id IN ${owner} AND photo_key IS NOT NULL${guard(2)}`).bind(sub, ...extra),
		db.prepare(`DELETE FROM missing_reports WHERE user_id IN ${owner}${guard(2)}`).bind(sub, ...extra),
		// Last: the guard looks at the held visit itself, which this statement removes.
		db.prepare(`DELETE FROM visits WHERE user_id IN ${owner}${guard(2)}`).bind(sub, ...extra)
	];
	const results = await db.batch<{ ok?: number; photo_key?: string }>(statements);
	if (results[0].results.length === 0) return false;
	const visitPhotos = results[5].results as { photo_key: string }[];
	// Read after the batch: a suspended account cannot add benches, so this list is complete.
	const { results: benchPhotos } = await db
		.prepare(`SELECT photo_key FROM benches WHERE user_id IN ${owner}`)
		.bind(sub)
		.all<{ photo_key: string }>();
	for (const { photo_key } of [...benchPhotos, ...visitPhotos]) await tryDeletePhotos(bucket, photo_key);
	return true;
}
```

`banUser` and `banBenchOwner` keep calling `banSubject(db, bucket, sub)` without a photo key; with no guard every statement runs, as in v1, and the returned `true` is ignored.

4. After `banBenchOwner`, add:

```ts
/** `stale`: the held photo the admin saw has since been approved, replaced or removed. */
export type VisitorBanResult = 'banned' | 'is_admin' | 'stale';

/**
 * Bans the visitor who uploaded a held visit photo. The subject is found only through that upload while it is
 * still pending, joined to its user in one query, and the ban batch re-checks the same condition in its own
 * transaction, so a card for a photo that has since been approved, replaced or removed bans nobody, even if
 * that happens while this request runs. The ban itself is the same subject-based ban as for bench owners.
 */
export async function banVisitor(db: D1Database, bucket: R2Bucket, photoKey: string): Promise<VisitorBanResult> {
	const visitor = await db
		.prepare(
			"SELECT u.role, u.google_sub FROM visits v JOIN users u ON u.id = v.user_id WHERE v.photo_key = ? AND v.photo_status = 'pending'"
		)
		.bind(photoKey)
		.first<{ role: string; google_sub: string }>();
	if (!visitor) return 'stale';
	if (visitor.role === 'admin') return 'is_admin';
	return (await banSubject(db, bucket, visitor.google_sub, photoKey)) ? 'banned' : 'stale';
}

/** Publishes a visit photo still pending. False if it has changed since the admin's page loaded. */
export function approveVisitPhoto(db: D1Database, photoKey: string): Promise<boolean> {
	return markVisitPhotoPublished(db, photoKey);
}

/** Rejects a visit photo still pending, then deletes its objects. */
export async function rejectVisitPhoto(db: D1Database, bucket: R2Bucket, photoKey: string): Promise<boolean> {
	const changed = await markVisitPhotoRejected(db, photoKey, 'Rejected by a moderator.', 'pending');
	if (changed) await tryDeletePhotos(bucket, photoKey);
	return changed;
}

/** Takes down a published visit photo, then deletes its objects. The visit itself stays. */
export async function removeVisitPhoto(db: D1Database, bucket: R2Bucket, photoKey: string): Promise<boolean> {
	const changed = await markVisitPhotoRejected(db, photoKey, 'Removed by a moderator.', 'published');
	if (changed) await tryDeletePhotos(bucket, photoKey);
	return changed;
}
```

5. Replace `deleteAccount` with:

```ts
export async function deleteAccount(db: D1Database, bucket: R2Bucket, userId: string): Promise<void> {
	// One transaction: the photo lists and the delete see the same rows, so an upload landing at that moment cannot
	// leave photos behind. Benches, sessions, reports, visits and flags go with the user via ON DELETE CASCADE,
	// including other people's visits to the user's benches.
	const [benchPhotos, visitPhotos] = await db.batch<{ photo_key: string }>([
		db.prepare('SELECT photo_key FROM benches WHERE user_id = ?').bind(userId),
		db
			.prepare(
				`SELECT photo_key FROM visits
				 WHERE photo_key IS NOT NULL AND (user_id = ?1 OR bench_id IN (SELECT id FROM benches WHERE user_id = ?1))`
			)
			.bind(userId),
		db.prepare('DELETE FROM users WHERE id = ?').bind(userId)
	]);
	for (const { photo_key } of [...benchPhotos.results, ...visitPhotos.results]) await tryDeletePhotos(bucket, photo_key);
}
```

`deleteBenchRow` in `benches.ts` stays (tests use it) but `lifecycle.ts` no longer imports it.

Run: `npx vitest run test/visit-lifecycle.test.ts test/lifecycle.test.ts test/upload.test.ts`
Expected: all PASS, including every v1 lifecycle test.

- [ ] **Step 3: Add the shared confirmation dialog**

Create `app/components/confirm-dialog.tsx`:

```tsx
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";

/** Asks before an action. `tone` "destructive" (the default) is for deletions. */
export function ConfirmDialog({
  trigger,
  title,
  description,
  action,
  onConfirm,
  tone = "destructive",
}: {
  trigger: React.ReactElement;
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  tone?: "default" | "destructive";
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger render={trigger} />
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>
            Cancel
          </AlertDialogClose>
          <AlertDialogClose
            render={
              <Button
                variant={tone === "destructive" ? "destructive" : "default"}
              />
            }
            onClick={onConfirm}
          >
            {action}
          </AlertDialogClose>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
```

- [ ] **Step 4: Add the review queue actions and cards**

Edit `app/routes/admin.tsx` in three places.

1. Replace everything above `export async function action` (the imports, `meta` and `loader`) with:

```tsx
import {
  CheckIcon,
  CircleCheckIcon,
  EllipsisIcon,
  FlagIcon,
  MapPinOffIcon,
  ShieldAlertIcon,
  Trash2Icon,
  UserXIcon,
  XIcon,
} from "lucide-react";
import { useFetcher } from "react-router";
import { bindings, requireAdmin, requireSameOrigin } from "~/.server/guard";
import {
  approveBench,
  approveVisitPhoto,
  banBenchOwner,
  banVisitor,
  rejectBench,
  rejectVisitPhoto,
  removeVisitPhoto,
} from "~/.server/lifecycle";
import {
  clearMissingFlags,
  type FlaggedBench,
  listFlaggedBenches,
  markGone,
} from "~/.server/missing";
import { listQueue, type QueueItem } from "~/.server/reports";
import {
  type HeldVisitPhoto,
  listHeldVisitPhotos,
  listPublishedVisitPhotosOfQueuedBenches,
  type QueuedBenchVisitPhoto,
} from "~/.server/visits";
import { AppHeader } from "~/components/app-header";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Card, CardFooter, CardPanel } from "~/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { formatMonth } from "~/lib/format";
import type { Route } from "./+types/admin";

export function meta() {
  return [{ title: "Review queue · GeoBenching" }];
}

export async function loader({ context }: Route.LoaderArgs) {
  requireAdmin(context);
  const db = bindings().DB;
  const [queue, heldPhotos, flagged, queuedVisitPhotos] = await Promise.all([
    listQueue(db),
    listHeldVisitPhotos(db),
    listFlaggedBenches(db),
    listPublishedVisitPhotosOfQueuedBenches(db),
  ]);
  return { queue, heldPhotos, flagged, queuedVisitPhotos };
}

```

2. Replace the whole `action` function with:

```tsx
/** Returned when what the admin saw has changed since the page loaded. */
const stale = () =>
  Response.json(
    {
      message:
        "This has changed since the page loaded. Reload and review it again.",
    },
    { status: 409 },
  );

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  requireAdmin(context);
  const env = bindings();
  const form = await request.formData();
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" && value ? value : null;
  };
  const benchId = text("benchId");
  const photoKey = text("photoKey");
  const revision = text("revision");

  switch (text("intent")) {
    case "approve": {
      if (!benchId || !revision) break;
      // False means the bench changed after this page was loaded, for example new reports arrived.
      if (!(await approveBench(env.DB, benchId, revision))) return stale();
      return { ok: true };
    }
    case "reject":
      if (!benchId) break;
      await rejectBench(env.DB, env.PHOTOS, benchId);
      return { ok: true };
    case "ban":
      if (!benchId) break;
      // Anything but "banned" (bench or owner gone, or the owner is an admin) is reported as a failure.
      if ((await banBenchOwner(env.DB, env.PHOTOS, benchId)) !== "banned")
        break;
      return { ok: true };
    case "approveVisitPhoto":
      if (!photoKey) break;
      return (await approveVisitPhoto(env.DB, photoKey))
        ? { ok: true }
        : stale();
    case "rejectVisitPhoto":
      if (!photoKey) break;
      return (await rejectVisitPhoto(env.DB, env.PHOTOS, photoKey))
        ? { ok: true }
        : stale();
    case "removeVisitPhoto":
      if (!photoKey) break;
      return (await removeVisitPhoto(env.DB, env.PHOTOS, photoKey))
        ? { ok: true }
        : stale();
    case "banVisitor": {
      if (!photoKey) break;
      const result = await banVisitor(env.DB, env.PHOTOS, photoKey);
      // The held photo was approved, replaced or removed after the page loaded: nobody is banned.
      if (result === "stale") return stale();
      // The visitor is an admin.
      if (result !== "banned") break;
      return { ok: true };
    }
    case "markGone":
      if (!benchId || !revision) break;
      // goneBenchId confirms which bench this request actually marked gone (Task 6 links to it).
      return (await markGone(env.DB, benchId, revision))
        ? { ok: true, goneBenchId: benchId }
        : stale();
    case "clearMissing":
      if (!benchId || !revision) break;
      return (await clearMissingFlags(env.DB, benchId, revision))
        ? { ok: true }
        : stale();
  }
  return Response.json(
    { message: "That action could not be carried out." },
    { status: 400 },
  );
}
```

The v1 approve message changes from "This bench has changed…" to the shared "This has changed since the page loaded. Reload and review it again."

3. Replace everything from `function QueueCard({ item }: { item: QueueItem }) {` to the end of the file with:

```tsx
/** The main photo with the thumbnail inset: the thumbnail is a separate upload and is published too, so it is reviewed as well. */
function PhotoPair({ photoKey, alt }: { photoKey: string; alt: string }) {
  return (
    <div className="relative">
      <a href={`/photos/${photoKey}/main`} target="_blank" rel="noopener">
        <img
          src={`/photos/${photoKey}/main`}
          alt={alt}
          className="aspect-4/3 w-full rounded-xl object-cover"
        />
      </a>
      <a
        href={`/photos/${photoKey}/thumb`}
        target="_blank"
        rel="noopener"
        className="absolute bottom-2 left-2"
      >
        <img
          src={`/photos/${photoKey}/thumb`}
          alt="Thumbnail as it will be published"
          className="block w-20 rounded-lg border-2 border-white bg-muted shadow-md"
        />
      </a>
    </div>
  );
}

const messageOf = (data: unknown) =>
  (data as { message?: string } | undefined)?.message;

/** A published visit photo on a reported bench, with "Remove photo". */
function VisitPhotoTile({ photo }: { photo: QueuedBenchVisitPhoto }) {
  const fetcher = useFetcher();
  const message = messageOf(fetcher.data);
  return (
    <li className="flex flex-col gap-1">
      <a href={`/photos/${photo.photoKey}/main`} target="_blank" rel="noopener">
        <img
          src={`/photos/${photo.photoKey}/thumb`}
          alt={`Taken by ${photo.visitorName}`}
          className="aspect-square w-full rounded-lg bg-muted object-cover"
        />
      </a>
      <p className="truncate text-muted-foreground text-xs">
        {photo.visitorName}
      </p>
      <ConfirmDialog
        trigger={
          <Button
            size="xs"
            variant="destructive-outline"
            disabled={fetcher.state !== "idle"}
          >
            <Trash2Icon />
            Remove photo
          </Button>
        }
        title="Remove this photo?"
        description="The visit stays, but this photo is deleted. This cannot be undone."
        action="Remove photo"
        onConfirm={() =>
          fetcher.submit(
            { intent: "removeVisitPhoto", photoKey: photo.photoKey },
            { method: "post" },
          )
        }
      />
      {message && (
        <p className="text-destructive-foreground text-xs">{message}</p>
      )}
    </li>
  );
}

function QueueCard({
  item,
  visitPhotos,
}: {
  item: QueueItem;
  visitPhotos: QueuedBenchVisitPhoto[];
}) {
  const fetcher = useFetcher();
  const message = messageOf(fetcher.data);
  const busy = fetcher.state !== "idle";
  const send = (intent: "approve" | "reject" | "ban") =>
    fetcher.submit(
      { intent, benchId: item.id, revision: item.revision },
      { method: "post" },
    );

  return (
    <Card>
      <CardPanel className="flex flex-col gap-3">
        <PhotoPair photoKey={item.photoKey} alt="Submitted bench" />
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium">{item.note ?? "No note"}</p>
            <p className="text-muted-foreground text-sm">
              Added by {item.ownerName}
            </p>
          </div>
          <Menu>
            <MenuTrigger
              render={
                <Button aria-label="More actions" size="icon" variant="ghost" />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem
                variant="destructive"
                disabled={busy}
                onClick={() => send("ban")}
              >
                <UserXIcon />
                Ban {item.ownerName} and reject all their benches
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>

        {item.reportReasons.length > 0 ? (
          <Alert variant="error">
            <FlagIcon />
            <AlertTitle>
              {item.reportReasons.length === 1
                ? "Reported once"
                : `Reported ${item.reportReasons.length} times`}
            </AlertTitle>
            <AlertDescription>
              <ul className="list-disc ps-4">
                {item.reportReasons.map((reason, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: reasons are a static list with no ids and may repeat.
                  <li key={index}>{reason}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : (
          <Alert variant="warning">
            <ShieldAlertIcon />
            <AlertTitle>Held by the automated check</AlertTitle>
            <AlertDescription>
              {item.moderationReason ?? "No reason was recorded."}
            </AlertDescription>
          </Alert>
        )}

        {visitPhotos.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="font-medium text-sm">Visit photos</p>
            <ul className="grid grid-cols-3 gap-2">
              {visitPhotos.map((photo) => (
                <VisitPhotoTile key={photo.photoKey} photo={photo} />
              ))}
            </ul>
          </div>
        )}
      </CardPanel>
      {message && (
        <p className="text-destructive-foreground text-sm">{message}</p>
      )}
      <CardFooter className="grid grid-cols-2 gap-2">
        <Button
          variant="destructive-outline"
          disabled={busy}
          onClick={() => send("reject")}
        >
          <XIcon />
          Reject
        </Button>
        <Button disabled={busy} onClick={() => send("approve")}>
          <CheckIcon />
          Approve
        </Button>
      </CardFooter>
    </Card>
  );
}

function HeldVisitPhotoCard({ item }: { item: HeldVisitPhoto }) {
  const fetcher = useFetcher();
  const message = messageOf(fetcher.data);
  const busy = fetcher.state !== "idle";
  const send = (
    intent: "approveVisitPhoto" | "rejectVisitPhoto" | "banVisitor",
  ) => fetcher.submit({ intent, photoKey: item.photoKey }, { method: "post" });

  return (
    <Card>
      <CardPanel className="flex flex-col gap-3">
        <PhotoPair
          photoKey={item.photoKey}
          alt={`The bench, taken by ${item.visitorName}`}
        />
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium">Visit photo by {item.visitorName}</p>
            <p className="truncate text-muted-foreground text-sm">
              At {item.benchNote ?? "a bench with no note"}
            </p>
          </div>
          <Menu>
            <MenuTrigger
              render={
                <Button aria-label="More actions" size="icon" variant="ghost" />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem
                variant="destructive"
                disabled={busy}
                onClick={() => send("banVisitor")}
              >
                <UserXIcon />
                Ban {item.visitorName}, remove their visits and reject their benches
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
        <Alert variant="warning">
          <ShieldAlertIcon />
          <AlertTitle>Held by the automated check</AlertTitle>
          <AlertDescription>
            {item.moderationReason ??
              "No decision was recorded. The check may not have finished."}
          </AlertDescription>
        </Alert>
      </CardPanel>
      {message && (
        <p className="text-destructive-foreground text-sm">{message}</p>
      )}
      <CardFooter className="grid grid-cols-2 gap-2">
        <Button
          variant="destructive-outline"
          disabled={busy}
          onClick={() => send("rejectVisitPhoto")}
        >
          <XIcon />
          Reject photo
        </Button>
        <Button disabled={busy} onClick={() => send("approveVisitPhoto")}>
          <CheckIcon />
          Approve photo
        </Button>
      </CardFooter>
    </Card>
  );
}

function MissingCard({ item }: { item: FlaggedBench }) {
  const fetcher = useFetcher();
  const message = messageOf(fetcher.data);
  const busy = fetcher.state !== "idle";
  const send = (intent: "markGone" | "clearMissing") =>
    fetcher.submit(
      { intent, benchId: item.benchId, revision: item.revision },
      { method: "post" },
    );

  return (
    <Card>
      <CardPanel className="flex flex-col gap-3">
        <img
          src={`/photos/${item.photoKey}/main`}
          alt={item.note ?? "A bench"}
          className="aspect-4/3 w-full rounded-xl object-cover"
        />
        <p className="font-medium">{item.note ?? "No note"}</p>
        <Alert variant="warning">
          <MapPinOffIcon />
          <AlertTitle>Reported missing by {item.reportCount} people</AlertTitle>
          <AlertDescription>
            {item.lastVisited
              ? `Last visited ${formatMonth(item.lastVisited)}.`
              : "Nobody has recorded a visit."}
          </AlertDescription>
        </Alert>
      </CardPanel>
      {message && (
        <p className="text-destructive-foreground text-sm">{message}</p>
      )}
      <CardFooter className="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => send("clearMissing")}
        >
          Clear flag
        </Button>
        <Button
          variant="destructive"
          disabled={busy}
          onClick={() => send("markGone")}
        >
          <MapPinOffIcon />
          Mark as gone
        </Button>
      </CardFooter>
    </Card>
  );
}

export default function Admin({ loaderData }: Route.ComponentProps) {
  const { queue, heldPhotos, flagged, queuedVisitPhotos } = loaderData;
  const total = queue.length + heldPhotos.length + flagged.length;

  return (
    <div className="min-h-dvh">
      <AppHeader title="Review queue" />
      <main className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-5">
        <p className="text-muted-foreground text-sm">
          {total === 1 ? "1 item is" : `${total} items are`} waiting for a
          decision.
        </p>

        {total === 0 && (
          <Empty className="py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CircleCheckIcon />
              </EmptyMedia>
              <EmptyTitle>All clear</EmptyTitle>
              <EmptyDescription>
                Nothing is waiting for review.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        {queue.map((item) => (
          <QueueCard
            key={item.id}
            item={item}
            visitPhotos={queuedVisitPhotos.filter(
              (photo) => photo.benchId === item.id,
            )}
          />
        ))}
        {heldPhotos.map((item) => (
          <HeldVisitPhotoCard key={item.photoKey} item={item} />
        ))}
        {flagged.map((item) => (
          <MissingCard key={item.benchId} item={item} />
        ))}
      </main>
    </div>
  );
}
```

Run: `npm run check:fix && npm run typecheck`
Expected: no errors.

- [ ] **Step 5: Check the review queue in a real browser**

Nothing can create a visit yet, so seed the rows by hand. Follow "Local browser check" (steps 1 to 5), then:

1. As Ada, open a bench on the map and copy its id from the network tab's `/api/benches?bbox=…` response. With `<id>` set to it, run:

```bash
npx wrangler d1 execute geobenching --local --command "INSERT INTO visits (bench_id, user_id, visited_at, photo_key, photo_status, moderation_reason) VALUES ('<id>', 'local-tom', 1766300000000, '00000000-0000-4000-8000-000000000001', 'pending', 'Held for review.'); INSERT INTO missing_reports (id, bench_id, user_id, created_at) VALUES ('m1-<id>', '<id>', 'local-ada', 1766300000000), ('m2-<id>', '<id>', 'local-tom', 1766300000000);"
```

2. As Grace (admin), `/admin` shows a held visit photo card ("Visit photo by Tom", "Held for review.") and a flagged-bench card ("Reported missing by 2 people", "Last visited December 2025."). The held photo itself does not load: `/photos` serves visit photos from Task 5, and this key has no stored objects.
3. Open `/admin` in a second tab. In the first, **Approve photo**: the card goes. In the second tab, the menu's **Ban Tom, remove their visits and reject their benches**: the card shows "This has changed since the page loaded. Reload and review it again." and Tom is not banned (`npx wrangler d1 execute geobenching --local --command "SELECT banned FROM users WHERE id = 'local-tom'"` gives 0).
4. On the flagged-bench card, **Clear flag** removes it. Insert the two `missing_reports` rows again with new ids, reload, and **Mark as gone**: the card goes and the bench leaves the map.
5. No console errors or Content Security Policy violations on `/admin`.

- [ ] **Step 6: Update the docs**

In `docs/architecture.md`:

1. Replace the `lifecycle.ts` row with: ``| `lifecycle.ts` | Remove a bench, approve, reject, ban, delete account; remove a visit; approve, reject and remove visit photos; ban a visitor. Every deletion lists the visit photos it makes unreachable in the same transaction and deletes them afterwards |``
2. Routes table: replace the `/admin` description with `Review queue: held and reported benches (with their published visit photos), held visit photos, benches flagged missing; approve, reject, remove, mark as gone, clear flag, ban`.
3. Under "Moderation after publishing", add these bullets at the end:

```markdown
- Visit photos have no reports. Held and undecided visit photos appear in the queue, where an admin approves or rejects them or bans the visitor. Any published visit photo on a reported bench can be removed by an admin from that bench's card. Each action requires the state the admin saw (pending to approve or reject, published to remove) and otherwise asks the admin to reload.
- A bench flagged missing by two or more people appears in the queue. "Mark as gone" takes it off the map (status `gone`, photos kept); "Clear flag" deletes the flags. Both require the flags the admin saw, identified by their ids.
- Deleting a bench deletes its visitors' photos. Deleting an account deletes the user's visit photos and the visit photos on the user's benches. A ban deletes the user's visits, visit photos and flags; other people's visits to the banned user's benches stay, hidden with the now-rejected bench.
```

In `docs/decision-log.md` add to the section 7 table:

```
| 76 | Admin visit photo actions are keyed by the photo's key (fresh per upload) plus the state the admin saw; a visitor is banned only through a photo that is still pending, with the same subject-based ban and the same refusal to ban an admin. The actions and the queue cards ship before any route accepts a visit photo | One key names one upload, so a stale tab can never act on a newer photo or ban someone over a photo already decided; and no visit photo can exist that an admin cannot review or that a deletion or ban would leave behind | An admin who acts on an old page must reload |
```

- [ ] **Step 7: Run all the checks**

Run every command in "Running the checks locally". Expected: all succeed.

- [ ] **Step 8: Commit**

```bash
git add app/.server/lifecycle.ts app/components/confirm-dialog.tsx app/routes/admin.tsx test/visit-lifecycle.test.ts docs/architecture.md docs/decision-log.md
git commit -m "feat: clean up visits on deletion and ban, and add the admin visit photo and missing actions and cards" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 9: Open the pull request**

```bash
git push -u origin visits/4-lifecycle-admin
```

Open a PR into `main` titled "Bench visits 4/7: lifecycle, admin actions and review queue cards". Body: the deletion and ban changes, the new admin intents and their stale checks (including the ban that only resolves a still-pending upload), the new `/admin` cards, the browser check results with screenshots of each new card, and `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Wait for the checks and the council review.

---

### Task 5: API routes and visit photo access

Exposes visits and flags over HTTP and lets `/photos` serve visit photos. This is the first task that lets users upload a visit photo, so it comes after Task 4: deletions and bans already clean up visit photos, and held photos already have their cards on `/admin`. The request checks move into a framework-free `http.ts` that `guard.ts` also uses, and the three new resource routes hand everything to `bench-api.ts`. That keeps route behaviour (same origin, sign-in, suspension, methods, body cap) testable with real `Request` objects at the module level, which v1 could not do for its routes.

**Files:**
- Create: `app/.server/http.ts`
- Create: `app/.server/bench-api.ts`
- Create: `app/routes/api.benches.detail.ts`
- Create: `app/routes/api.benches.visit.ts`
- Create: `app/routes/api.benches.missing.ts`
- Modify: `app/.server/guard.ts`
- Modify: `app/.server/access.ts`
- Modify: `app/routes/api.benches.ts`
- Modify: `app/routes.ts`
- Test: `test/http.test.ts` (new), `test/bench-api.test.ts` (new), `test/access.test.ts`
- Docs: `docs/architecture.md`, `docs/decision-log.md`

**Interfaces:**
- Consumes: Task 2 `getBenchDetail`, `BenchDetail`, `flagMissing`, `getVisitByPhotoKey`, `VisitPhotoOwner`, `PublicBench` counts; Task 3 `submitVisit`, `VisitDeps`, `VisitPhoto`, `removeVisit`, test helpers `quietly`, `missingCount`.
- Produces, in `app/.server/http.ts`:
  - `MAX_UPLOAD_BYTES = 2_000_000`
  - `deny(status: number, message: string): Response` (JSON `{ message }`)
  - `crossSiteDenial(request: Request): Response | null`
  - `type SignedIn = { user: User; denied?: undefined } | { user?: undefined; denied: Response }`
  - `signedIn(user: User | null, options?: { allowSuspended?: boolean }): SignedIn`; `adminOnly(user: User | null): SignedIn`
  - `methodNotAllowed(allowed: string[]): Response` (405 with an `Allow` header)
  - `readFormCapped(request: Request, maxBytes?: number): Promise<FormData | Response>`
- Produces, in `app/.server/bench-api.ts`:
  - `handleBenchDetail(request, benchId, viewer: User | null, db): Promise<Response>`
  - `handleVisit(request, benchId, user: User | null, deps: VisitDeps): Promise<Response>`; POST responds `{ photo: VisitPhotoOutcome | null, detail: BenchDetail | null }`, where `detail` is null when the visit was saved but reading the bench back failed (still 200); DELETE responds 204
  - `handleMissing(request, benchId, user: User | null, db): Promise<Response>`; responds `{ outcome: 'flagged' | 'already_flagged', detail: BenchDetail | null }`, `detail` null in the same way
- Produces, in `app/.server/access.ts`: `type PhotoAccess = 'public' | 'private' | null`; `visitPhotoAccess(visit: VisitPhotoOwner, viewer: User | null): PhotoAccess`
- Produces over HTTP: `GET /api/benches/:id`, `POST|DELETE /api/benches/:id/visit`, `POST /api/benches/:id/missing`; each bbox feature's properties gain `visitCount`, `lastVisited`, `missing`.

- [ ] **Step 1: Write the failing request-check tests**

Create `test/http.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { adminOnly, crossSiteDenial, methodNotAllowed, readFormCapped, signedIn } from '../app/.server/http';

const user = { id: 'u', displayName: 'U', role: 'user' as const, banned: false };

describe('request checks', () => {
	it('refuses cross-site and origin-less requests', () => {
		expect(crossSiteDenial(new Request('https://a.test/x', { method: 'POST', headers: { origin: 'https://a.test' } }))).toBeNull();
		expect(crossSiteDenial(new Request('https://a.test/x', { method: 'POST', headers: { origin: 'https://b.test' } }))?.status).toBe(403);
		expect(crossSiteDenial(new Request('https://a.test/x', { method: 'POST' }))?.status).toBe(403);
	});

	it('tells signed-out, suspended and non-admin callers apart', () => {
		expect(signedIn(null).denied?.status).toBe(401);
		expect(signedIn({ ...user, banned: true }).denied?.status).toBe(403);
		expect(signedIn({ ...user, banned: true }, { allowSuspended: true }).user?.id).toBe('u');
		expect(signedIn(user).user?.id).toBe('u');
		expect(adminOnly(null).denied?.status).toBe(401);
		expect(adminOnly(user).denied?.status).toBe(403);
		expect(adminOnly({ ...user, role: 'admin', banned: true }).denied?.status).toBe(403);
		expect(adminOnly({ ...user, role: 'admin' }).user?.role).toBe('admin');
	});

	it('lists the allowed methods on a 405', () => {
		const res = methodNotAllowed(['POST', 'DELETE']);
		expect(res.status).toBe(405);
		expect(res.headers.get('allow')).toBe('POST, DELETE');
	});

	it('reads a form, refuses one over the cap and one that cannot be parsed', async () => {
		const form = new FormData();
		form.set('a', 'b');
		const ok = await readFormCapped(new Request('https://a.test/x', { method: 'POST', body: form }));
		expect(ok instanceof FormData && ok.get('a')).toBe('b');

		const tooLarge = await readFormCapped(new Request('https://a.test/x', { method: 'POST', body: form }), 10);
		expect(tooLarge instanceof Response && tooLarge.status).toBe(400);

		const garbage = await readFormCapped(
			new Request('https://a.test/x', {
				method: 'POST',
				body: 'not a form',
				headers: { 'content-type': 'multipart/form-data; boundary=x' }
			})
		);
		expect(garbage instanceof Response && (await garbage.json())).toEqual({ message: 'The upload could not be read.' });
	});
});
```

Run: `npx vitest run test/http.test.ts`
Expected: FAIL, cannot resolve `../app/.server/http`.

- [ ] **Step 2: Write the request checks**

Create `app/.server/http.ts`:

```ts
import { isSameOrigin, readBodyCapped } from './input';
import type { User } from './types';

/** Both photos at their limits plus the form fields fit well inside this. */
export const MAX_UPLOAD_BYTES = 2_000_000;

export const deny = (status: number, message: string): Response => Response.json({ message }, { status });

/** The CSRF check for every mutation: the Origin header must be exactly the site's origin. */
export function crossSiteDenial(request: Request): Response | null {
	return isSameOrigin(request.headers.get('origin'), request.url) ? null : deny(403, 'Cross-site request blocked.');
}

export type SignedIn = { user: User; denied?: undefined } | { user?: undefined; denied: Response };

/** The caller, or the refusal: 401 when signed out, 403 when suspended unless the action allows suspended users. */
export function signedIn(user: User | null, options: { allowSuspended?: boolean } = {}): SignedIn {
	if (!user) return { denied: deny(401, 'Please sign in.') };
	if (user.banned && !options.allowSuspended) return { denied: deny(403, 'This account has been suspended.') };
	return { user };
}

export function adminOnly(user: User | null): SignedIn {
	const auth = signedIn(user);
	if (auth.denied || auth.user.role === 'admin') return auth;
	return { denied: deny(403, 'Admins only.') };
}

export function methodNotAllowed(allowed: string[]): Response {
	return new Response('Method not allowed', { status: 405, headers: { allow: allowed.join(', ') } });
}

/**
 * Reads a multipart body, refusing a declared oversized body at once and then capping the bytes actually read,
 * so the limit holds whether or not Content-Length is sent. Returns a 400 response when it cannot.
 */
export async function readFormCapped(request: Request, maxBytes: number = MAX_UPLOAD_BYTES): Promise<FormData | Response> {
	if (Number(request.headers.get('content-length')) > maxBytes) return deny(400, 'The upload is too large.');
	const body = await readBodyCapped(request.body, maxBytes);
	if (!body) return deny(400, 'The upload is too large.');
	try {
		return await new Request(request.url, {
			method: 'POST',
			headers: { 'content-type': request.headers.get('content-type') ?? '' },
			body
		}).formData();
	} catch {
		return deny(400, 'The upload could not be read.');
	}
}
```

Run: `npx vitest run test/http.test.ts`
Expected: 4 tests PASS.

- [ ] **Step 3: Make the page guards use the same checks**

In `app/.server/guard.ts`:

1. Add `import { adminOnly, crossSiteDenial, signedIn } from './http';` after `import { userContext } from './context';`, and remove `import { isSameOrigin } from './input';`.
2. Delete the line `const deny = (status: number, message: string) => Response.json({ message }, { status });`.
3. Replace `requireUser`, `requireAdmin` and `requireSameOrigin` with:

```ts
export function requireUser(context: Context): User {
	const auth = signedIn(currentUser(context));
	if (auth.denied) throw auth.denied;
	return auth.user;
}

export function requireAdmin(context: Context): User {
	const auth = adminOnly(currentUser(context));
	if (auth.denied) throw auth.denied;
	return auth.user;
}

export function requireSameOrigin(request: Request): void {
	const denied = crossSiteDenial(request);
	if (denied) throw denied;
}
```

Run: `npm run typecheck`
Expected: no errors. Behaviour is unchanged: same statuses and messages as before.

- [ ] **Step 4: Write the failing handler tests**

Create `test/bench-api.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { handleBenchDetail, handleMissing, handleVisit } from '../app/.server/bench-api';
import { setBenchStatus } from '../app/.server/benches';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { recordVisit } from '../app/.server/visits';
import { buildJpeg, makeBench, makeUser, missingCount, quietly, visitRow } from './helpers';

const ORIGIN = 'https://bench.test';

/** A database whose reads fail once a batch has committed: the write succeeds, then reading the bench back throws. */
function failingAfterWrite(db: D1Database): D1Database {
	let written = false;
	return new Proxy(db, {
		get(target, prop) {
			if (prop === 'batch') {
				return async (statements: D1PreparedStatement[]) => {
					const results = await target.batch(statements);
					written = true;
					return results;
				};
			}
			if (prop === 'prepare') {
				return (sql: string) => {
					if (written) throw new Error('D1 is unavailable');
					return target.prepare(sql);
				};
			}
			const value = Reflect.get(target, prop);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
}
const deps = () => ({ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(CLEAN) });
const url = (benchId: string, tail = '') => `${ORIGIN}/api/benches/${benchId}${tail}`;

function request(method: string, target: string, init: { body?: BodyInit; origin?: string | null; headers?: Record<string, string> } = {}) {
	const headers = new Headers(init.headers);
	if (init.origin !== null) headers.set('origin', init.origin ?? ORIGIN);
	return new Request(target, { method, headers, body: init.body });
}

function photoForm(parts: { main?: boolean; thumb?: boolean } = { main: true, thumb: true }) {
	const form = new FormData();
	if (parts.main)
		form.set('main', new File([buildJpeg({ width: 1600, height: 1200 }) as Uint8Array<ArrayBuffer>], 'main.jpg', { type: 'image/jpeg' }));
	if (parts.thumb)
		form.set('thumb', new File([buildJpeg({ width: 400, height: 300 }) as Uint8Array<ArrayBuffer>], 'thumb.jpg', { type: 'image/jpeg' }));
	return form;
}

const json = async (res: Response) => (await res.json()) as Record<string, unknown> & { detail?: Record<string, unknown> | null };

describe('GET /api/benches/:id', () => {
	it('returns a published bench without caching, and 404 for anything else', async () => {
		const bench = await makeBench();
		const res = await handleBenchDetail(request('GET', url(bench.id), { origin: null }), bench.id, null, env.DB);
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(await json(res)).toMatchObject({ id: bench.id, visitCount: 0, visits: [] });
		for (const status of ['pending', 'rejected', 'gone'] as const) {
			const other = await makeBench(status);
			const missing = await handleBenchDetail(request('GET', url(other.id), { origin: null }), other.id, null, env.DB);
			expect(missing.status).toBe(404);
			expect(missing.headers.get('cache-control')).toBe('private, no-store');
		}
	});

	it('shows a gone bench to admins', async () => {
		const bench = await makeBench('gone');
		const res = await handleBenchDetail(
			request('GET', url(bench.id), { origin: null }),
			bench.id,
			await makeUser({ role: 'admin' }),
			env.DB
		);
		expect(res.status).toBe(200);
		expect(await json(res)).toMatchObject({ status: 'gone' });
	});

	it('answers only GET', async () => {
		const bench = await makeBench();
		const res = await handleBenchDetail(request('POST', url(bench.id)), bench.id, null, env.DB);
		expect(res.status).toBe(405);
		expect(res.headers.get('allow')).toBe('GET');
	});
});

describe('/api/benches/:id/visit', () => {
	it('refuses cross-site, signed-out and suspended callers before writing anything', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const suspended = await makeUser({ banned: true });
		const post = (origin?: string | null) => request('POST', url(bench.id, '/visit'), { origin, body: new FormData() });
		expect((await handleVisit(post('https://evil.test'), bench.id, user, deps())).status).toBe(403);
		expect((await handleVisit(post(null), bench.id, user, deps())).status).toBe(403);
		expect((await handleVisit(post(), bench.id, null, deps())).status).toBe(401);
		expect((await handleVisit(post(), bench.id, suspended, deps())).status).toBe(403);
		expect(await visitRow(bench.id, user.id)).toBeNull();
		expect(await visitRow(bench.id, suspended.id)).toBeNull();
	});

	it('answers only POST and DELETE', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		for (const method of ['GET', 'PUT', 'PATCH']) {
			const res = await handleVisit(request(method, url(bench.id, '/visit')), bench.id, user, deps());
			expect(res.status).toBe(405);
			expect(res.headers.get('allow')).toBe('POST, DELETE');
		}
	});

	it('records a visit without a photo and returns the updated bench', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const res = await handleVisit(request('POST', url(bench.id, '/visit'), { body: new FormData() }), bench.id, user, deps());
		expect(res.status).toBe(200);
		const body = await json(res);
		expect(body.photo).toBeNull();
		expect(body.detail).toMatchObject({ visitCount: 1, myVisit: { photoKey: null } });
	});

	it('reports a saved visit as saved even when reading the bench back fails', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const res = await quietly(() =>
			handleVisit(request('POST', url(bench.id, '/visit'), { body: new FormData() }), bench.id, user, {
				...deps(),
				db: failingAfterWrite(env.DB)
			})
		);
		expect(res.status).toBe(200);
		expect(await json(res)).toEqual({ photo: null, detail: null });
		expect(await visitRow(bench.id, user.id)).not.toBeNull();
	});

	it('records a visit with a photo', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const res = await handleVisit(request('POST', url(bench.id, '/visit'), { body: photoForm() }), bench.id, user, deps());
		expect(res.status).toBe(200);
		const body = await json(res);
		expect(body.photo).toMatchObject({ status: 'published' });
		expect(body.detail).toMatchObject({ myVisit: { photoStatus: 'published' } });
	});

	it('refuses one photo size without the other', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		for (const parts of [{ main: true }, { thumb: true }]) {
			const res = await handleVisit(request('POST', url(bench.id, '/visit'), { body: photoForm(parts) }), bench.id, user, deps());
			expect(res.status).toBe(400);
		}
		expect(await visitRow(bench.id, user.id)).toBeNull();
	});

	it('refuses a body over the cap even without a Content-Length', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const chunk = new Uint8Array(64 * 1024);
		let sent = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent > 2_100_000) return controller.close();
				sent += chunk.length;
				controller.enqueue(chunk);
			}
		});
		const req = request('POST', url(bench.id, '/visit'), { body, headers: { 'content-type': 'multipart/form-data; boundary=x' } });
		expect(req.headers.get('content-length')).toBeNull();
		const res = await handleVisit(req, bench.id, user, deps());
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ message: 'The upload is too large.' });
	});

	it('says 404 for a bench that is not published', async () => {
		const bench = await makeBench('pending');
		const user = await makeUser();
		const res = await handleVisit(request('POST', url(bench.id, '/visit'), { body: new FormData() }), bench.id, user, deps());
		expect(res.status).toBe(404);
		expect(await visitRow(bench.id, user.id)).toBeNull();
	});

	it('lets a suspended user remove their own visit, and answers 204 when there is nothing to remove', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		await recordVisit(env.DB, bench.id, user.id, Date.now());
		const suspended = { ...user, banned: true };
		const remove = (origin?: string | null) => request('DELETE', url(bench.id, '/visit'), { origin });
		expect((await handleVisit(remove(), bench.id, null, deps())).status).toBe(401);
		expect((await handleVisit(remove('https://evil.test'), bench.id, suspended, deps())).status).toBe(403);
		expect(await visitRow(bench.id, user.id)).not.toBeNull();
		expect((await handleVisit(remove(), bench.id, suspended, deps())).status).toBe(204);
		expect(await visitRow(bench.id, user.id)).toBeNull();
		expect((await handleVisit(remove(), bench.id, suspended, deps())).status).toBe(204);
	});
});

describe('/api/benches/:id/missing', () => {
	it('flags once, then reports already_flagged', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const post = () => request('POST', url(bench.id, '/missing'));
		const first = await handleMissing(post(), bench.id, user, env.DB);
		expect(first.status).toBe(200);
		expect(await json(first)).toMatchObject({ outcome: 'flagged', detail: { iFlaggedMissing: true, missingCount: 1 } });
		const again = await handleMissing(post(), bench.id, user, env.DB);
		expect(again.status).toBe(200);
		expect(await json(again)).toMatchObject({ outcome: 'already_flagged' });
	});

	it('reports a saved flag as saved even when reading the bench back fails', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const res = await quietly(() => handleMissing(request('POST', url(bench.id, '/missing')), bench.id, user, failingAfterWrite(env.DB)));
		expect(res.status).toBe(200);
		expect(await json(res)).toEqual({ outcome: 'flagged', detail: null });
		expect(await missingCount(bench.id)).toBe(1);
	});

	it('says 404 for an ineligible bench, even to someone who flagged it before it went', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		await handleMissing(request('POST', url(bench.id, '/missing')), bench.id, user, env.DB);
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		expect((await handleMissing(request('POST', url(bench.id, '/missing')), bench.id, user, env.DB)).status).toBe(404);
		const pending = await makeBench('pending');
		expect((await handleMissing(request('POST', url(pending.id, '/missing')), pending.id, user, env.DB)).status).toBe(404);
	});

	it('refuses cross-site, signed-out and suspended callers, and other methods', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const target = url(bench.id, '/missing');
		expect((await handleMissing(request('POST', target, { origin: 'https://evil.test' }), bench.id, user, env.DB)).status).toBe(403);
		expect((await handleMissing(request('POST', target), bench.id, null, env.DB)).status).toBe(401);
		expect((await handleMissing(request('POST', target), bench.id, { ...user, banned: true }, env.DB)).status).toBe(403);
		const get = await handleMissing(request('GET', target), bench.id, user, env.DB);
		expect(get.status).toBe(405);
		expect(get.headers.get('allow')).toBe('POST');
	});
});
```

Run: `npx vitest run test/bench-api.test.ts`
Expected: FAIL, cannot resolve `../app/.server/bench-api`.

- [ ] **Step 5: Write the handlers**

Create `app/.server/bench-api.ts`:

```ts
import { type BenchDetail, getBenchDetail } from './benches';
import { crossSiteDenial, deny, methodNotAllowed, readFormCapped, signedIn } from './http';
import { removeVisit } from './lifecycle';
import { flagMissing } from './missing';
import type { User } from './types';
import { LIMITS } from './upload';
import { submitVisit, type VisitDeps, type VisitPhoto } from './visit-upload';

const NO_STORE = { 'cache-control': 'private, no-store' };

/**
 * The bench as the caller now sees it, read after a write has committed. A failed read must not turn a saved
 * visit or flag into an error, so it gives null and the drawer fetches the detail again.
 */
async function detailAfterWrite(db: D1Database, benchId: string, user: User): Promise<BenchDetail | null> {
	try {
		return await getBenchDetail(db, benchId, user);
	} catch (error) {
		console.error('Reading the bench after a write failed', error);
		return null;
	}
}

/** GET /api/benches/:id: the drawer's data. Never cached: it depends on the caller. */
export async function handleBenchDetail(request: Request, benchId: string, viewer: User | null, db: D1Database): Promise<Response> {
	if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed(['GET']);
	const detail = await getBenchDetail(db, benchId, viewer);
	if (!detail) return Response.json({ message: 'Bench not found.' }, { status: 404, headers: NO_STORE });
	return Response.json(detail, { headers: NO_STORE });
}

/** POST records a visit submission (multipart, with both photo sizes or neither); DELETE removes the caller's visit. */
export async function handleVisit(request: Request, benchId: string, user: User | null, deps: VisitDeps): Promise<Response> {
	if (request.method !== 'POST' && request.method !== 'DELETE') return methodNotAllowed(['POST', 'DELETE']);
	const crossSite = crossSiteDenial(request);
	if (crossSite) return crossSite;
	// Suspended users may still remove their own visits, as they may delete their account.
	const auth = signedIn(user, { allowSuspended: request.method === 'DELETE' });
	if (auth.denied) return auth.denied;

	if (request.method === 'DELETE') {
		await removeVisit(deps.db, deps.bucket, benchId, auth.user.id);
		return new Response(null, { status: 204 });
	}

	const form = await readFormCapped(request);
	if (form instanceof Response) return form;
	const main = form.get('main');
	const thumb = form.get('thumb');
	if ((main === null) !== (thumb === null)) return deny(400, 'Send both photo sizes or neither.');
	let photo: VisitPhoto | null = null;
	if (main !== null) {
		if (!(main instanceof File) || !(thumb instanceof File)) return deny(400, 'Photo missing.');
		if (main.size > LIMITS.mainBytes) return deny(400, 'Photo is too large.');
		if (thumb.size > LIMITS.thumbBytes) return deny(400, 'Thumbnail is too large.');
		photo = { main: new Uint8Array(await main.arrayBuffer()), thumb: new Uint8Array(await thumb.arrayBuffer()) };
	}

	const result = await submitVisit(deps, auth.user, benchId, photo);
	if (result.kind === 'error') {
		return Response.json({ message: result.message, resetAt: result.resetAt }, { status: result.httpStatus });
	}
	// The visit is saved. The map updates the bench in place from these counts.
	return Response.json({ photo: result.photo, detail: await detailAfterWrite(deps.db, benchId, auth.user) });
}

/** POST flags the bench as missing. */
export async function handleMissing(request: Request, benchId: string, user: User | null, db: D1Database): Promise<Response> {
	if (request.method !== 'POST') return methodNotAllowed(['POST']);
	const crossSite = crossSiteDenial(request);
	if (crossSite) return crossSite;
	const auth = signedIn(user);
	if (auth.denied) return auth.denied;
	const outcome = await flagMissing(db, benchId, auth.user.id);
	if (outcome === 'not_found') return deny(404, 'Bench not found.');
	return Response.json({ outcome, detail: await detailAfterWrite(db, benchId, auth.user) });
}
```

Run: `npx vitest run test/bench-api.test.ts test/http.test.ts`
Expected: all PASS.

- [ ] **Step 6: Add the route modules and register them**

Create `app/routes/api.benches.detail.ts`:

```ts
import { handleBenchDetail } from "~/.server/bench-api";
import { bindings, currentUser } from "~/.server/guard";
import { methodNotAllowed } from "~/.server/http";
import type { Route } from "./+types/api.benches.detail";

export function loader({ request, params, context }: Route.LoaderArgs) {
  return handleBenchDetail(
    request,
    params.id,
    currentUser(context),
    bindings().DB,
  );
}

export function action() {
  return methodNotAllowed(["GET"]);
}
```

Create `app/routes/api.benches.visit.ts`:

```ts
import { handleVisit } from "~/.server/bench-api";
import { bindings, currentUser } from "~/.server/guard";
import { methodNotAllowed } from "~/.server/http";
import { getModerator } from "~/.server/moderation";
import type { Route } from "./+types/api.benches.visit";

export function loader() {
  return methodNotAllowed(["POST", "DELETE"]);
}

export function action({ request, params, context }: Route.ActionArgs) {
  const env = bindings();
  return handleVisit(request, params.id, currentUser(context), {
    db: env.DB,
    bucket: env.PHOTOS,
    moderator: getModerator(env),
  });
}
```

Create `app/routes/api.benches.missing.ts`:

```ts
import { handleMissing } from "~/.server/bench-api";
import { bindings, currentUser } from "~/.server/guard";
import { methodNotAllowed } from "~/.server/http";
import type { Route } from "./+types/api.benches.missing";

export function loader() {
  return methodNotAllowed(["POST"]);
}

export function action({ request, params, context }: Route.ActionArgs) {
  return handleMissing(request, params.id, currentUser(context), bindings().DB);
}
```

In `app/routes.ts` replace the line `route("api/benches/:id/report", "routes/api.benches.report.ts"),` with:

```ts
  route("api/benches/:id", "routes/api.benches.detail.ts"),
  route("api/benches/:id/report", "routes/api.benches.report.ts"),
  route("api/benches/:id/visit", "routes/api.benches.visit.ts"),
  route("api/benches/:id/missing", "routes/api.benches.missing.ts"),
```

- [ ] **Step 7: Add the counts to the map API and share the capped read**

Replace `app/routes/api.benches.ts` with:

```ts
import { listPublishedInBox } from "~/.server/benches";
import { bindings, requireSameOrigin, requireUser } from "~/.server/guard";
import { readFormCapped } from "~/.server/http";
import { parseBbox, parseNumber } from "~/.server/input";
import { getModerator } from "~/.server/moderation";
import { createBench, LIMITS } from "~/.server/upload";
import type { Route } from "./+types/api.benches";

const bad = (message: string) => Response.json({ message }, { status: 400 });

export async function loader({ request }: Route.LoaderArgs) {
  const box = parseBbox(new URL(request.url).searchParams.get("bbox"));
  if (!box) return bad("bbox must be w,s,e,n in degrees.");

  const benches = await listPublishedInBox(bindings().DB, box);
  return Response.json(
    {
      type: "FeatureCollection",
      features: benches.map((b) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [b.lng, b.lat] },
        properties: {
          id: b.id,
          note: b.note,
          displayName: b.displayName,
          added: b.added,
          photoKey: b.photoKey,
          visitCount: b.visitCount,
          lastVisited: b.lastVisited,
          missing: b.missing,
        },
      })),
    },
    { headers: { "cache-control": "public, max-age=60" } },
  );
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const user = requireUser(context);
  const env = bindings();

  const form = await readFormCapped(request);
  if (form instanceof Response) return form;
  const main = form.get("main");
  const thumb = form.get("thumb");
  if (!(main instanceof File) || !(thumb instanceof File))
    return bad("Photo missing.");
  if (main.size > LIMITS.mainBytes) return bad("Photo is too large.");
  if (thumb.size > LIMITS.thumbBytes) return bad("Thumbnail is too large.");
  const lat = parseNumber(form.get("lat"));
  const lng = parseNumber(form.get("lng"));
  if (lat === null || lng === null) return bad("Location missing.");
  const noteField = form.get("note");

  const result = await createBench(
    { db: env.DB, bucket: env.PHOTOS, moderator: getModerator(env) },
    user,
    {
      main: new Uint8Array(await main.arrayBuffer()),
      thumb: new Uint8Array(await thumb.arrayBuffer()),
      lat,
      lng,
      note: typeof noteField === "string" ? noteField : null,
    },
  );

  if (result.kind === "error") {
    return Response.json(
      { message: result.message, resetAt: result.resetAt },
      { status: result.httpStatus },
    );
  }
  return Response.json(result, { status: 201 });
}
```

The map keeps its `public, max-age=60` cache, so after a visit another viewer may see the old counts for up to a minute; the visitor's own map is updated in place (Task 6).

Run: `npm run typecheck`
Expected: no errors (typegen creates the `+types` for the three new routes).

- [ ] **Step 8: Write the failing visit photo access tests**

In `test/access.test.ts`:

1. Replace the imports with:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { canViewPhoto, servePhoto, visitPhotoAccess } from '../app/.server/access';
import { getBench, setBenchStatus } from '../app/.server/benches';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import type { Verdict } from '../app/.server/types';
import { createBench } from '../app/.server/upload';
import { submitVisit } from '../app/.server/visit-upload';
import { markVisitPhotoRejected } from '../app/.server/visits';
import { buildJpeg, makeUser, visitRow } from './helpers';
```

2. Append:

```ts
describe('visit photo access', () => {
	const visitor = { id: 'v', displayName: 'V', role: 'user' as const, banned: false };
	const other = { id: 'x', displayName: 'X', role: 'user' as const, banned: false };
	const admin = { id: 'a', displayName: 'A', role: 'admin' as const, banned: false };

	it('follows the access table', () => {
		const published = { userId: 'v', photoStatus: 'published' as const };
		for (const benchStatus of ['published', 'gone'] as const) {
			expect(visitPhotoAccess({ ...published, benchStatus }, null)).toBe('public');
		}
		for (const benchStatus of ['pending', 'rejected'] as const) {
			expect(visitPhotoAccess({ ...published, benchStatus }, null)).toBeNull();
			expect(visitPhotoAccess({ ...published, benchStatus }, other)).toBeNull();
			expect(visitPhotoAccess({ ...published, benchStatus }, visitor)).toBe('private');
			expect(visitPhotoAccess({ ...published, benchStatus }, admin)).toBe('private');
		}
		for (const benchStatus of ['published', 'pending', 'rejected', 'gone'] as const) {
			const pending = { userId: 'v', photoStatus: 'pending' as const, benchStatus };
			expect(visitPhotoAccess(pending, null)).toBeNull();
			expect(visitPhotoAccess(pending, other)).toBeNull();
			expect(visitPhotoAccess(pending, visitor)).toBe('private');
			expect(visitPhotoAccess(pending, admin)).toBe('private');
		}
	});

	async function visitPhoto(verdict: Verdict = CLEAN) {
		const { bench } = await upload();
		const person = await makeUser();
		const result = await submitVisit({ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(verdict) }, person, bench.id, {
			main: buildJpeg(),
			thumb: buildJpeg({ width: 400, height: 300 })
		});
		if (result.kind !== 'visited') throw new Error(result.message);
		return { bench, person, key: (await visitRow(bench.id, person.id))!.photo_key! };
	}

	const fetchAs = async (viewer: Parameters<typeof servePhoto>[2], key: string) => {
		const res = await servePhoto(env.DB, env.PHOTOS, viewer, key, 'main');
		await res.arrayBuffer();
		return { status: res.status, cache: res.headers.get('cache-control'), type: res.headers.get('content-type') };
	};

	it('serves a published visit photo publicly for a published or gone bench', async () => {
		const { bench, key } = await visitPhoto();
		expect(await fetchAs(null, key)).toEqual({ status: 200, cache: 'public, max-age=86400', type: 'image/jpeg' });
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		expect(await fetchAs(null, key)).toMatchObject({ status: 200, cache: 'public, max-age=86400' });
	});

	it('limits a published visit photo on a pending or rejected bench to the visitor and admins', async () => {
		const { bench, person, key } = await visitPhoto();
		const adminUser = await makeUser({ role: 'admin' });
		for (const status of ['pending', 'rejected'] as const) {
			await setBenchStatus(env.DB, bench.id, status, 'Reported by users.');
			expect((await fetchAs(null, key)).status).toBe(404);
			expect((await fetchAs(await makeUser(), key)).status).toBe(404);
			expect(await fetchAs(person, key)).toMatchObject({ status: 200, cache: 'private, no-store' });
			expect(await fetchAs(adminUser, key)).toMatchObject({ status: 200, cache: 'private, no-store' });
		}
	});

	it('limits a pending visit photo to the visitor and admins', async () => {
		const { person, key } = await visitPhoto({ ...CLEAN, isBench: false });
		expect((await fetchAs(null, key)).status).toBe(404);
		expect(await fetchAs(person, key)).toMatchObject({ status: 200, cache: 'private, no-store' });
		expect(await fetchAs(await makeUser({ role: 'admin' }), key)).toMatchObject({ status: 200, cache: 'private, no-store' });
	});

	it('stops serving a visit photo once no visit holds its key, even if the objects remain', async () => {
		const { key } = await visitPhoto();
		await markVisitPhotoRejected(env.DB, key, 'Removed by a moderator.', 'published');
		const res = await servePhoto(env.DB, env.PHOTOS, null, key, 'main');
		expect(res.status).toBe(404);
		expect(res.headers.get('cache-control')).toBe('no-store');
	});
});
```

Run: `npx vitest run test/access.test.ts`
Expected: FAIL (`visitPhotoAccess` is not exported).

- [ ] **Step 9: Serve visit photos**

Replace `app/.server/access.ts` with:

```ts
import { getBenchByPhotoKey } from './benches';
import { getPhoto } from './photos';
import type { Bench, PhotoSize, User } from './types';
import { getVisitByPhotoKey, type VisitPhotoOwner } from './visits';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** One day, so a photo that is taken down leaves browser caches within a day. */
const PUBLIC_CACHE = 'public, max-age=86400';
const PRIVATE_CACHE = 'private, no-store';

/** Who may fetch a photo: anyone (and caches), only the uploader and admins (never cached), or nobody. */
export type PhotoAccess = 'public' | 'private' | null;

const isPublicBench = (status: Bench['status']) => status === 'published' || status === 'gone';
const mayReview = (uploaderId: string, viewer: User | null) => viewer !== null && (viewer.id === uploaderId || viewer.role === 'admin');

export function canViewPhoto(bench: Pick<Bench, 'status' | 'userId'>, viewer: User | null): boolean {
	if (isPublicBench(bench.status)) return true;
	if (bench.status === 'pending') return mayReview(bench.userId, viewer);
	return false;
}

/** The visit photo row of the spec's access table. */
export function visitPhotoAccess(visit: VisitPhotoOwner, viewer: User | null): PhotoAccess {
	if (visit.photoStatus === 'published' && isPublicBench(visit.benchStatus)) return 'public';
	if ((visit.photoStatus === 'published' || visit.photoStatus === 'pending') && mayReview(visit.userId, viewer)) return 'private';
	return null;
}

/** Looks the key up as a bench photo first, then as a visit photo. */
async function accessFor(db: D1Database, key: string, viewer: User | null): Promise<PhotoAccess> {
	const bench = await getBenchByPhotoKey(db, key);
	if (bench) {
		if (!canViewPhoto(bench, viewer)) return null;
		return isPublicBench(bench.status) ? 'public' : 'private';
	}
	const visit = await getVisitByPhotoKey(db, key);
	return visit ? visitPhotoAccess(visit, viewer) : null;
}

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export async function servePhoto(db: D1Database, bucket: R2Bucket, viewer: User | null, key: string, size: string): Promise<Response> {
	if (!UUID.test(key) || (size !== 'main' && size !== 'thumb')) return notFound();
	const access = await accessFor(db, key, viewer);
	if (!access) return notFound();
	const object = await getPhoto(bucket, key, size as PhotoSize);
	if (!object) return notFound();
	return new Response(object.body, {
		headers: {
			'content-type': 'image/jpeg',
			'x-content-type-options': 'nosniff',
			'cache-control': access === 'public' ? PUBLIC_CACHE : PRIVATE_CACHE
		}
	});
}
```

Run: `npx vitest run test/access.test.ts`
Expected: all PASS.

- [ ] **Step 10: Update the docs**

In `docs/architecture.md`:

1. Server modules table: replace the `guard.ts` row with ``| `guard.ts` | `bindings`, `currentUser`, `requireUser`, `requireAdmin`, `requireSignedIn`, `requireSameOrigin`; built on `http.ts` |``, and add after it:

```
| `http.ts` | Framework-free request checks (same origin, signed in, admin), the 405 response and the capped multipart read |
| `bench-api.ts` | The bench detail, visit and missing-flag resource routes, as plain functions of a `Request` |
```

2. Replace the `access.ts` row with: ``| `access.ts` | Who may see a photo (bench photos, then visit photos), and serving it with the right cache headers |``
3. Routes table: add after the `POST /api/benches/:id/report` row:

```
| `GET /api/benches/:id` | public (admins also see gone benches) | Drawer data: counts, the 20 latest visits, and the caller's own visit and flag; never cached |
| `POST /api/benches/:id/visit` | signed in, not suspended | Visit submission, with both photo sizes or neither |
| `DELETE /api/benches/:id/visit` | signed in (suspended users too) | Removes the caller's visit and its photo |
| `POST /api/benches/:id/missing` | signed in, not suspended | Flags the bench as missing |
```

and change the `GET /api/benches?bbox=w,s,e,n` description to `GeoJSON of published benches in the box, at most 2,000, with visit count, last visit month and the missing flag`.
4. Security table "Photo access" row: replace its text with ``/photos` looks the key up as a bench photo, then as a visit photo. Bench photo: published or gone is public and cached for a day; pending is the owner or an admin, never cached; rejected or unknown is 404. Visit photo: published on a published or gone bench is public; published on a pending or rejected bench, or pending, is the visitor or an admin, never cached; anything else is 404``.
5. Testing: replace `- Route modules have no automated tests of their own; they only parse input and call the tested server modules.` with ``- Page route modules have no automated tests of their own; they only parse input and call the tested server modules. The bench API resource routes hand the request to `bench-api.ts`, whose tests send real requests, including cross-site, signed-out, suspended and unsupported-method ones.``

In `docs/decision-log.md` add to the section 7 table:

```
| 77 | The new resource routes delegate the whole request to framework-free handlers in `bench-api.ts`; the request checks live in `http.ts`, which `guard.ts` now uses too | The tests cannot load React Router, so this is how route guards (origin, sign-in, suspension, methods, body cap) get tested | Two layers where v1 routes had one |
```

- [ ] **Step 11: Run all the checks**

Run every command in "Running the checks locally". Expected: all succeed.

- [ ] **Step 12: Commit**

```bash
git add app/.server/http.ts app/.server/bench-api.ts app/.server/guard.ts app/.server/access.ts app/routes/api.benches.detail.ts app/routes/api.benches.visit.ts app/routes/api.benches.missing.ts app/routes/api.benches.ts app/routes.ts test/http.test.ts test/bench-api.test.ts test/access.test.ts docs/architecture.md docs/decision-log.md
git commit -m "feat: add the bench detail, visit and missing-flag endpoints and serve visit photos" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 13: Open the pull request**

```bash
git push -u origin visits/5-api
```

Open a PR into `main` titled "Bench visits 5/7: API routes and visit photo access". Body: the endpoints and their guards, that a saved visit or flag is never reported as a failure when the bench cannot be read back, the access table, the `guard.ts` refactor (behaviour unchanged), and `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Wait for the checks and the council review.

---

### Task 6: Map markers and the bench drawer

Faded grey markers for benches reported missing, in-place marker updates that a late or cached area response cannot undo, and a drawer that loads the bench detail and lets signed-in users visit, update their photo, remove their visit, flag the bench and report it. The drawer lists every visit returned (name and month, with a thumbnail when there is a photo). Admins can remove a visit photo from the drawer, and `/?bench=<id>` opens a bench's drawer, which is how an admin reaches a bench just marked as gone. There is no browser test runner in this repo, so the pure copy helper gets a unit test and the pages are checked by hand as in v1 ("Local browser check").

**Files:**
- Modify: `app/lib/format.ts`
- Modify: `app/components/bench-map.tsx`
- Create: `app/components/bench-drawer.tsx`
- Modify: `app/routes/home.tsx`
- Modify: `app/routes/admin.tsx` (the "Open bench" link after "Mark as gone")
- Test: `test/format.test.ts` (new)
- Docs: `docs/architecture.md`, `docs/decision-log.md`

**Interfaces:**
- Consumes: Task 5 HTTP API (`GET /api/benches/:id` → `BenchDetail`, 404 for a bench the caller may not see, gone benches for admins; `POST /api/benches/:id/visit` → `{ photo, detail }` with `detail` possibly null, or `{ message, resetAt }`; `DELETE` → 204; `POST /api/benches/:id/missing` → `{ outcome, detail }`; bbox features with `visitCount`, `lastVisited`, `missing`); Task 4 `ConfirmDialog`, `/admin` intent `removeVisitPhoto` with `photoKey`, `MissingCard` and `Admin` in `app/routes/admin.tsx`; types `BenchDetail`, `PublicVisit` from `~/.server/benches` (type-only imports).
- Produces:
  - `describeBench(b: { displayName: string; added: string; visitCount: number; lastVisited: string | null }): string` in `app/lib/format.ts`
  - `BenchSummary` gains `visitCount`, `lastVisited`, `missing`; `BenchCounts`; `BenchMapHandle { updateBench(id, counts | null) }`; `BenchMap` takes `ref?: React.Ref<BenchMapHandle>`
  - `BenchDrawer({ bench, onClose, onChanged })` in `app/components/bench-drawer.tsx`
  - `/?bench=<id>` opens that bench's drawer on load

- [ ] **Step 1: Write the failing copy test**

Create `test/format.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { describeBench, formatMonth } from '../app/lib/format';

describe('bench copy', () => {
	it('formats a month in UK English', () => {
		expect(formatMonth('2026-11')).toBe('November 2026');
	});

	it('mentions visits only once someone has visited', () => {
		const bench = { displayName: 'Ada', added: '2026-11', visitCount: 0, lastVisited: null };
		expect(describeBench(bench)).toBe('Added by Ada, November 2026');
		expect(describeBench({ ...bench, visitCount: 4, lastVisited: '2027-03' })).toBe(
			'Added by Ada, November 2026 · Visited by 4, last in March 2027'
		);
	});
});
```

Run: `npx vitest run test/format.test.ts`
Expected: FAIL, `describeBench` is not exported.

- [ ] **Step 2: Add the copy helper**

Append to `app/lib/format.ts`:

```ts
/** "Added by Ada, November 2026 · Visited by 4, last in March 2027". The visit part only once someone has visited. */
export function describeBench(b: {
  displayName: string;
  added: string;
  visitCount: number;
  lastVisited: string | null;
}): string {
  const added = `Added by ${b.displayName}, ${formatMonth(b.added)}`;
  if (b.visitCount === 0 || !b.lastVisited) return added;
  return `${added} · Visited by ${b.visitCount}, last in ${formatMonth(b.lastVisited)}`;
}
```

Run: `npx vitest run test/format.test.ts`
Expected: 2 tests PASS.

- [ ] **Step 3: Teach the map about counts, missing benches and in-place updates**

Replace `app/components/bench-map.tsx` with (changes from v1: the `BenchSummary` fields, `BenchCounts`, `BenchMapHandle`, the `ref` prop, the `current` collection kept for in-place updates, the `overrides` laid over every area response for two minutes so a late or cached response cannot bring back an old marker, the grey faded paint for missing benches, and the new properties read on click):

```tsx
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type {
  GeoJSONSource,
  Map as MlMap,
  StyleSpecification,
} from "maplibre-gl";
import {
  type Box,
  contains,
  formatBox,
  paddedBox,
  visibleBox,
} from "~/lib/bbox";
import { collapseAttribution, loadMapLibre, STYLE_URL } from "~/lib/maplibre";

export interface BenchSummary {
  id: string;
  note: string | null;
  displayName: string;
  added: string;
  photoKey: string;
  visitCount: number;
  lastVisited: string | null;
  missing: boolean;
}

/** The fields of a bench that a visit, a flag or an admin action can change. */
export type BenchCounts = Pick<
  BenchSummary,
  "visitCount" | "lastVisited" | "missing"
>;

export interface BenchMapHandle {
  /** Changes one loaded bench in place, or removes it (null), without asking the server again. */
  updateBench(id: string, counts: BenchCounts | null): void;
}

type BenchFeature = {
  type: "Feature";
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: BenchSummary;
};
type BenchCollection = { type: "FeatureCollection"; features: BenchFeature[] };

// Map layers cannot read CSS variables. This is emerald-700, the same colour as --primary.
const GREEN = "#047857";
/** Benches reported missing: gray-400, drawn faded. */
const GREY = "#9ca3af";
const BLANK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [
    {
      id: "background",
      type: "background",
      paint: { "background-color": "#e9ecef" },
    },
  ],
};
const EMPTY: BenchCollection = { type: "FeatureCollection", features: [] };
/** The most benches `/api/benches` returns for one box. */
const MAX_FEATURES = 2000;
/**
 * How long a change made from the drawer outlives area responses: the area response's one-minute cache, plus a
 * minute for a slow response.
 */
const OVERRIDE_MS = 2 * 60_000;
const selectedFilter = (id: string | null) =>
  ["==", ["get", "id"], id ?? ""] as ["==", ["get", string], string];

export function BenchMap({
  selectedId,
  onSelect,
  initialCentre,
  ref,
}: {
  selectedId: string | null;
  onSelect: (bench: BenchSummary) => void;
  /** Where to open instead of the UK view, for example a bench just added. Read once, when the map is created. */
  initialCentre?: { lat: number; lng: number } | null;
  ref?: React.Ref<BenchMapHandle>;
}) {
  const initialCentreRef = useRef(initialCentre);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const onSelectRef = useRef(onSelect);
  const selectedIdRef = useRef(selectedId);
  const updateRef = useRef<BenchMapHandle["updateBench"]>(() => {});
  onSelectRef.current = onSelect;
  selectedIdRef.current = selectedId;
  const [baseMapFailed, setBaseMapFailed] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);

  useImperativeHandle(
    ref,
    () => ({ updateBench: (id, counts) => updateRef.current(id, counts) }),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    let map: MlMap | undefined;
    let inflight: AbortController | undefined;

    (async () => {
      const centre = initialCentreRef.current;
      let lib: typeof import("maplibre-gl");
      let m: MlMap;
      try {
        lib = await loadMapLibre();
        if (cancelled || !containerRef.current) return;
        // Throws when the browser cannot provide WebGL, before any map error handler exists.
        m = new lib.Map({
          container: containerRef.current,
          style: STYLE_URL,
          center: centre ? [centre.lng, centre.lat] : [-2, 54],
          zoom: centre ? 16 : 5,
          attributionControl: { compact: true },
        });
      } catch {
        if (!cancelled) setMapFailed(true);
        return;
      }
      map = m;
      mapRef.current = m;
      collapseAttribution(m);
      m.addControl(
        new lib.GeolocateControl({
          positionOptions: { enableHighAccuracy: true },
        }),
        "bottom-left",
      );

      let styleReady = false;
      let failed = false;
      m.on("error", () => {
        // Tile-level errors after the style has loaded are ignored; only a missing style is a base-map failure.
        if (styleReady) return;
        failed = true;
        setBaseMapFailed(true);
        m.setStyle(BLANK_STYLE);
      });

      // The last box loaded and how many benches it held. A view inside it needs no new request,
      // unless the response was cut off at the server's limit.
      let loaded: { box: Box; count: number } | null = null;
      // What the map is showing, so one bench can be changed in place after a visit, a flag or an admin action.
      let current: BenchCollection = EMPTY;
      // Changes the server confirmed after a visit, a flag or an admin action, by bench id. An area response that
      // was requested before the change, or comes from the browser cache, would otherwise bring back the old marker,
      // so every change is laid over every area response for OVERRIDE_MS.
      const overrides = new Map<
        string,
        { counts: BenchCounts | null; at: number }
      >();
      const withOverrides = (data: BenchCollection): BenchCollection => {
        const now = Date.now();
        for (const [id, change] of overrides) {
          if (now - change.at > OVERRIDE_MS) overrides.delete(id);
        }
        if (overrides.size === 0) return data;
        return {
          ...data,
          features: data.features.flatMap((f) => {
            const change = overrides.get(f.properties.id);
            if (!change) return [f];
            if (!change.counts) return [];
            return [
              { ...f, properties: { ...f.properties, ...change.counts } },
            ];
          }),
        };
      };
      const show = (data: BenchCollection) => {
        current = withOverrides(data);
        (m.getSource("benches") as GeoJSONSource | undefined)?.setData(current);
      };
      updateRef.current = (id, counts) => {
        overrides.set(id, { counts, at: Date.now() });
        show(current);
      };

      const refresh = async () => {
        const b = m.getBounds();
        const bounds = {
          west: b.getWest(),
          south: b.getSouth(),
          east: b.getEast(),
          north: b.getNorth(),
        };
        if (
          loaded &&
          loaded.count < MAX_FEATURES &&
          contains(loaded.box, visibleBox(bounds))
        ) {
          // Back inside the loaded area: a request started for a view we have left must not replace its benches.
          inflight?.abort();
          return;
        }
        const box = paddedBox(bounds);
        inflight?.abort();
        const controller = new AbortController();
        inflight = controller;
        try {
          const res = await fetch(`/api/benches?bbox=${formatBox(box)}`, {
            signal: controller.signal,
          });
          if (!res.ok) return;
          const data: { features?: unknown } = await res.json();
          if (cancelled || controller.signal.aborted) return;
          const features = Array.isArray(data?.features);
          show(features ? (data as BenchCollection) : EMPTY);
          loaded = {
            box,
            count: features
              ? (data as BenchCollection).features.length
              : MAX_FEATURES,
          };
        } catch {
          // Aborted, offline or malformed: keep showing the benches already on the map.
        }
      };

      m.on("style.load", () => {
        styleReady = true;
        m.addSource("benches", {
          type: "geojson",
          data: EMPTY,
          cluster: true,
          clusterRadius: 40,
          clusterMaxZoom: 14,
        });
        m.addLayer({
          id: "clusters",
          type: "circle",
          source: "benches",
          filter: ["has", "point_count"],
          paint: {
            "circle-color": GREEN,
            "circle-opacity": 0.85,
            "circle-radius": [
              "step",
              ["get", "point_count"],
              16,
              10,
              20,
              50,
              26,
            ],
          },
        });
        if (!failed) {
          m.addLayer({
            id: "cluster-count",
            type: "symbol",
            source: "benches",
            filter: ["has", "point_count"],
            layout: {
              "text-field": ["get", "point_count_abbreviated"],
              "text-size": 13,
              "text-font": ["Noto Sans Regular"],
            },
            paint: { "text-color": "#ffffff" },
          });
        }
        m.addLayer({
          id: "bench-selected",
          type: "circle",
          source: "benches",
          filter: selectedFilter(selectedIdRef.current),
          paint: {
            "circle-color": GREEN,
            "circle-opacity": 0.3,
            "circle-radius": 22,
          },
        });
        m.addLayer({
          id: "bench",
          type: "circle",
          source: "benches",
          filter: ["!", ["has", "point_count"]],
          paint: {
            // A bench reported missing by two or more people is grey and faded.
            "circle-color": [
              "case",
              ["boolean", ["get", "missing"], false],
              GREY,
              GREEN,
            ],
            "circle-opacity": [
              "case",
              ["boolean", ["get", "missing"], false],
              0.6,
              1,
            ],
            "circle-stroke-opacity": [
              "case",
              ["boolean", ["get", "missing"], false],
              0.6,
              1,
            ],
            "circle-radius": 11,
            "circle-stroke-width": 3,
            "circle-stroke-color": "#ffffff",
          },
        });
        // A new style starts with an empty source, so whatever was loaded before is gone.
        loaded = null;
        current = EMPTY;
        refresh();
      });

      m.on("moveend", refresh);

      m.on("click", "clusters", async (event) => {
        const feature = event.features?.[0];
        if (!feature) return;
        try {
          const source = m.getSource("benches") as GeoJSONSource;
          const zoom = await source.getClusterExpansionZoom(
            feature.properties.cluster_id,
          );
          m.easeTo({
            center: (feature.geometry as { coordinates: number[] })
              .coordinates as [number, number],
            zoom,
          });
        } catch {
          // The map was removed or the cluster no longer exists; nothing to zoom to.
        }
      });

      m.on("click", "bench", (event) => {
        const p = event.features?.[0]?.properties;
        if (!p) return;
        onSelectRef.current({
          id: String(p.id),
          note: typeof p.note === "string" ? p.note : null,
          displayName: String(p.displayName),
          added: String(p.added),
          photoKey: String(p.photoKey),
          visitCount: Number(p.visitCount ?? 0),
          // Null properties are dropped by the map, so a missing value means no visits yet.
          lastVisited: typeof p.lastVisited === "string" ? p.lastVisited : null,
          missing: p.missing === true,
        });
      });

      for (const layer of ["clusters", "bench"]) {
        m.on(
          "mouseenter",
          layer,
          () => (m.getCanvas().style.cursor = "pointer"),
        );
        m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
      }
    })();

    return () => {
      cancelled = true;
      inflight?.abort();
      updateRef.current = () => {};
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (map?.getLayer("bench-selected"))
      map.setFilter("bench-selected", selectedFilter(selectedId));
  }, [selectedId]);

  return (
    <>
      {mapFailed && (
        <p className="absolute inset-x-3 top-20 z-10 mx-auto max-w-md rounded-xl border bg-background px-3 py-2 text-center text-sm shadow-md">
          The map could not be shown in this browser.
        </p>
      )}
      {baseMapFailed && (
        <p className="absolute inset-x-3 top-20 z-10 mx-auto max-w-md rounded-xl border bg-background px-3 py-2 text-center text-sm shadow-md">
          The base map is unavailable right now. Benches are still shown.
        </p>
      )}
      <div ref={containerRef} className="size-full" />
    </>
  );
}
```

Run: `npm run typecheck`
Expected: no errors in `bench-map.tsx` (`home.tsx` still compiles: the new fields are only read, and `onSelect` receives the wider type).

- [ ] **Step 4: Write the drawer**

Create `app/components/bench-drawer.tsx`. It owns everything inside the drawer: loading the detail (shown only while that bench is open, but always passed to the map; one retry; "could not be loaded" kept apart from a 404), the list of visits, the visit sheet, the missing flag, the v1 report form and the admin "Remove photo".

```tsx
import {
  CameraIcon,
  CheckIcon,
  CircleAlertIcon,
  EllipsisIcon,
  FlagIcon,
  MapPinOffIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import type { BenchDetail, PublicVisit } from "~/.server/benches";
import type { BenchSummary } from "~/components/bench-map";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Drawer,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerPanel,
  DrawerPopup,
  DrawerTitle,
} from "~/components/ui/drawer";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import {
  Sheet,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from "~/components/ui/sheet";
import { Textarea } from "~/components/ui/textarea";
import { describeBench, formatMonth } from "~/lib/format";
import { PhotoError, prepareImages } from "~/lib/image";
import { useUser } from "~/lib/session";

type ReportState = "closed" | "open" | "sending" | "sent" | "failed";
type SaveResult = { ok: boolean; message: string };
type LoadResult = "loaded" | "not_found" | "failed";
type VisitResponse = {
  message?: string;
  photo?: { status: string; message: string } | null;
  detail?: BenchDetail | null;
};

const TRY_AGAIN = "Something went wrong. Please try again.";

export function BenchDrawer({
  bench,
  onClose,
  onChanged,
}: {
  /** The bench chosen on the map, or null when the drawer is closed. */
  bench: BenchSummary | null;
  onClose: () => void;
  /** Fresh data for a bench after loading or changing it, or null when it is no longer available. */
  onChanged: (id: string, detail: BenchDetail | null) => void;
}) {
  const user = useUser();
  const isAdmin = user?.role === "admin";
  const [detail, setDetail] = useState<BenchDetail | null>(null);
  /** The details could not be loaded, as opposed to the bench being gone. */
  const [loadFailed, setLoadFailed] = useState(false);
  /** The visit photo shown large, or null for the bench's own photo. */
  const [shown, setShown] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [report, setReport] = useState<ReportState>("closed");
  const [reason, setReason] = useState("");
  const openId = useRef<string | null>(null);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const removal = useFetcher<{ ok?: boolean; message?: string }>();
  const removalFor = useRef<string | null>(null);
  const benchId = bench?.id ?? null;

  /**
   * Takes fresh data for a bench. The map always hears about it, so its marker stays right even if the user has
   * since opened another bench; the drawer only shows it while that bench is still open.
   */
  const show = useCallback((id: string, next: BenchDetail | null) => {
    if (openId.current === id) setDetail(next);
    onChangedRef.current(id, next);
  }, []);

  /**
   * Fetches a bench's detail, trying once more if the request fails. Only a 404 means the bench is gone;
   * "failed" means the details could not be loaded and nothing is known about the bench.
   */
  const load = useCallback(
    async (id: string, signal?: AbortSignal): Promise<LoadResult> => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await fetch(`/api/benches/${id}`, { signal }).catch(
          () => null,
        );
        if (signal?.aborted) return "failed";
        if (res?.status === 404) {
          show(id, null);
          return "not_found";
        }
        const next = res?.ok
          ? ((await res.json().catch(() => null)) as BenchDetail | null)
          : null;
        if (next) {
          show(id, next);
          return "loaded";
        }
      }
      return "failed";
    },
    [show],
  );

  /** Loads the open bench, saying so in the drawer when its details cannot be loaded. */
  const reload = useCallback(
    async (id: string, signal?: AbortSignal) => {
      if (openId.current === id) setLoadFailed(false);
      const result = await load(id, signal);
      if (openId.current === id && !signal?.aborted)
        setLoadFailed(result === "failed");
    },
    [load],
  );

  useEffect(() => {
    openId.current = benchId;
    setDetail(null);
    setLoadFailed(false);
    setShown(null);
    setNotice(null);
    setBusy(false);
    setSheetOpen(false);
    setReport("closed");
    setReason("");
    if (!benchId) return;
    const controller = new AbortController();
    reload(benchId, controller.signal);
    return () => controller.abort();
  }, [benchId, reload]);

  // After an admin removes a visit photo, reload the bench so the photo leaves the drawer.
  useEffect(() => {
    const id = removalFor.current;
    if (removal.state !== "idle" || !removal.data || !id) return;
    removalFor.current = null;
    if (removal.data.ok) {
      if (openId.current === id) setShown(null);
      reload(id);
    } else if (openId.current === id) {
      setNotice(removal.data.message ?? "The photo could not be removed.");
    }
  }, [removal.state, removal.data, reload]);

  /** Takes the bench returned with a saved change, or fetches it when the server could not read it back. */
  async function changed(id: string, next: BenchDetail | null | undefined) {
    if (next) show(id, next);
    else await reload(id);
  }

  async function saveVisit(
    id: string,
    photo: File | null,
  ): Promise<SaveResult> {
    const form = new FormData();
    if (photo) {
      const { main, thumb } = await prepareImages(photo);
      form.set("main", main, "main.jpg");
      form.set("thumb", thumb, "thumb.jpg");
    }
    const res = await fetch(`/api/benches/${id}/visit`, {
      method: "POST",
      body: form,
    }).catch(() => null);
    if (!res) return { ok: false, message: TRY_AGAIN };
    const body = (await res.json().catch(() => ({}))) as VisitResponse;
    if (res.status === 404) {
      // A 404 here can also mean the caller is no longer allowed to visit (for example suspended mid-request),
      // so ask for the bench itself: load() removes the marker and closes the drawer only on a confirmed 404.
      const confirmed = await load(id);
      return confirmed === "not_found"
        ? { ok: true, message: "" }
        : { ok: false, message: body.message ?? TRY_AGAIN };
    }
    if (res.status === 429) {
      return {
        ok: false,
        message:
          "You have reached the daily limit of 20 photos. Remove the photo to save your visit without one.",
      };
    }
    if (!res.ok) return { ok: false, message: body.message ?? TRY_AGAIN };
    // The visit is saved, whether or not the bench came back with it.
    await changed(id, body.detail);
    const message = body.photo?.message ?? "Thanks for visiting.";
    if (openId.current === id) setNotice(message);
    return { ok: true, message };
  }

  async function visitAgain(id: string) {
    setBusy(true);
    const result = await saveVisit(id, null);
    if (openId.current !== id) return;
    setBusy(false);
    setNotice(result.message || null);
  }

  // In both handlers the map is updated from a successful response even if the user has opened another bench
  // meanwhile (load() and changed() always tell the map); only the drawer's own busy state and notices are
  // limited to the bench still open.
  async function removeVisit(id: string) {
    setBusy(true);
    const res = await fetch(`/api/benches/${id}/visit`, {
      method: "DELETE",
    }).catch(() => null);
    // reload() goes through load(), which always tells the map, and shows "Try again" if the bench cannot be read.
    if (res?.ok) await reload(id);
    if (openId.current !== id) return;
    setBusy(false);
    setNotice(
      res?.ok
        ? "Your visit has been removed."
        : "The visit could not be removed. Please try again.",
    );
  }

  async function flagMissing(id: string) {
    setBusy(true);
    const res = await fetch(`/api/benches/${id}/missing`, {
      method: "POST",
    }).catch(() => null);
    if (res?.ok) {
      const body = (await res.json().catch(() => ({}))) as VisitResponse;
      await changed(id, body.detail);
    } else if (res?.status === 404) {
      // As for visits: only a confirmed 404 from the bench itself removes the marker.
      await load(id);
    }
    if (openId.current !== id) return;
    setBusy(false);
    if (!res?.ok)
      setNotice("The bench could not be flagged. Please try again.");
  }

  async function sendReport(id: string) {
    if (!reason.trim()) return;
    setReport("sending");
    const res = await fetch(`/api/benches/${id}/report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason }),
    }).catch(() => null);
    if (openId.current !== id) return;
    setReport(res?.ok ? "sent" : "failed");
  }

  function removePhoto(id: string, photoKey: string) {
    removalFor.current = id;
    removal.submit(
      { intent: "removeVisitPhoto", photoKey },
      { method: "post", action: "/admin" },
    );
  }

  const summary = detail ?? bench;
  const visitPhotos = (detail?.visits ?? []).filter(
    (visit): visit is PublicVisit & { photoKey: string } =>
      visit.photoKey !== null,
  );
  const mine = detail?.myVisit ?? null;
  // Every visit returned, with or without a photo. Visits have no id, so a key is built from what is shown.
  const seen = new Map<string, number>();
  const visits = (detail?.visits ?? []).map((visit) => {
    const base = `${visit.displayName}|${visit.month}|${visit.photoKey ?? ""}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: `${base}|${n}`, visit };
  });

  return (
    <Drawer open={bench !== null} onOpenChange={(open) => !open && onClose()}>
      <DrawerPopup showBar className="mx-auto max-w-lg">
        {bench && summary && (
          <>
            <DrawerPanel className="flex flex-col gap-2 pt-7! pb-0!">
              <div className="relative">
                <img
                  src={`/photos/${shown ?? bench.photoKey}/main`}
                  alt={
                    shown
                      ? "The bench, taken by a visitor"
                      : (bench.note ?? "A bench")
                  }
                  className="aspect-4/3 w-full rounded-xl bg-muted object-cover"
                />
                {isAdmin && shown && (
                  <ConfirmDialog
                    trigger={
                      <Button
                        size="sm"
                        variant="destructive-outline"
                        className="absolute end-3 bottom-3 shadow-md"
                        disabled={removal.state !== "idle"}
                      >
                        <Trash2Icon />
                        Remove photo
                      </Button>
                    }
                    title="Remove this photo?"
                    description="The visit stays, but this photo is deleted. This cannot be undone."
                    action="Remove photo"
                    onConfirm={() => removePhoto(bench.id, shown)}
                  />
                )}
              </div>
              {visitPhotos.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  <Thumb
                    photoKey={bench.photoKey}
                    label="The bench photo"
                    selected={shown === null}
                    onClick={() => setShown(null)}
                  />
                  {visitPhotos.map((visit) => (
                    <Thumb
                      key={visit.photoKey}
                      photoKey={visit.photoKey}
                      label={`Photo by ${visit.displayName}, ${formatMonth(visit.month)}`}
                      selected={shown === visit.photoKey}
                      onClick={() => setShown(visit.photoKey)}
                    />
                  ))}
                </div>
              )}
            </DrawerPanel>
            <DrawerHeader>
              <DrawerTitle>{bench.note ?? "A bench"}</DrawerTitle>
              <DrawerDescription>{describeBench(summary)}</DrawerDescription>
            </DrawerHeader>
            {detail?.missing && (
              <DrawerPanel className="py-0!">
                <Alert variant="warning">
                  <TriangleAlertIcon />
                  <AlertDescription>
                    Reported missing by {detail.missingCount} people
                  </AlertDescription>
                </Alert>
              </DrawerPanel>
            )}
            {loadFailed && (
              <DrawerPanel className="flex items-center justify-between gap-2 py-0!">
                <p className="text-muted-foreground text-sm" role="status">
                  The bench's details could not be loaded.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => reload(bench.id)}
                >
                  Try again
                </Button>
              </DrawerPanel>
            )}
            {visits.length > 0 && (
              <DrawerPanel className="py-0!">
                <ul className="flex flex-col gap-2" aria-label="Visits">
                  {visits.map(({ key, visit }) => (
                    <li key={key} className="flex items-center gap-2 text-sm">
                      {visit.photoKey ? (
                        <img
                          src={`/photos/${visit.photoKey}/thumb`}
                          alt=""
                          className="size-8 shrink-0 rounded-md bg-muted object-cover"
                        />
                      ) : (
                        <span className="size-8 shrink-0" />
                      )}
                      <span className="min-w-0 truncate">
                        {visit.displayName}, {formatMonth(visit.month)}
                      </span>
                    </li>
                  ))}
                </ul>
              </DrawerPanel>
            )}
            {user && detail?.status === "published" && (
              <DrawerFooter>
                <div className="flex w-full flex-col gap-3">
                  {notice && (
                    <p className="text-muted-foreground text-sm" role="status">
                      {notice}
                    </p>
                  )}
                  {mine ? (
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 font-medium text-sm">
                          <CheckIcon className="size-4 text-success" />
                          Visited, {formatMonth(mine.month)}
                        </p>
                        {mine.photoStatus === "pending" && (
                          <p className="text-muted-foreground text-sm">
                            {mine.moderationReason ??
                              "Your photo is waiting for review."}
                          </p>
                        )}
                        {mine.photoStatus === "rejected" && (
                          <p className="text-destructive-foreground text-sm">
                            Your photo was not accepted.
                            {mine.moderationReason
                              ? ` ${mine.moderationReason}`
                              : ""}
                          </p>
                        )}
                      </div>
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              aria-label="Visit options"
                              size="icon"
                              variant="ghost"
                              disabled={busy}
                            />
                          }
                        >
                          <EllipsisIcon />
                        </MenuTrigger>
                        <MenuPopup align="end">
                          <MenuItem onClick={() => visitAgain(detail.id)}>
                            Visited again
                          </MenuItem>
                          <MenuItem onClick={() => setSheetOpen(true)}>
                            Update photo
                          </MenuItem>
                          <MenuItem
                            variant="destructive"
                            onClick={() => removeVisit(detail.id)}
                          >
                            Remove visit
                          </MenuItem>
                        </MenuPopup>
                      </Menu>
                    </div>
                  ) : (
                    <Button
                      size="lg"
                      disabled={busy}
                      onClick={() => setSheetOpen(true)}
                    >
                      <CheckIcon />
                      I've been here
                    </Button>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {detail.iFlaggedMissing ? (
                      <p className="text-muted-foreground text-sm">
                        Thanks, flagged as missing
                      </p>
                    ) : (
                      <ConfirmDialog
                        tone="default"
                        trigger={
                          <Button variant="ghost" size="sm" disabled={busy}>
                            <MapPinOffIcon />
                            Bench missing?
                          </Button>
                        }
                        title="Is this bench missing?"
                        description="If you were here and the bench has gone, let us know. When two people say so, the bench is shown as possibly missing."
                        action="Flag as missing"
                        onConfirm={() => flagMissing(detail.id)}
                      />
                    )}
                    {report === "closed" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setReport("open")}
                      >
                        <FlagIcon />
                        Report this bench
                      </Button>
                    )}
                  </div>
                  {report === "sent" && (
                    <p className="text-muted-foreground text-sm">
                      Reported, thank you.
                    </p>
                  )}
                  {(report === "open" ||
                    report === "sending" ||
                    report === "failed") && (
                    <div className="flex w-full flex-col gap-2">
                      <Textarea
                        value={reason}
                        maxLength={280}
                        rows={2}
                        disabled={report === "sending"}
                        placeholder="What is wrong with this bench or its photos?"
                        onChange={(event) => setReason(event.target.value)}
                      />
                      {report === "failed" && (
                        <p className="text-destructive-foreground text-sm">
                          The report could not be sent. Please try again.
                        </p>
                      )}
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={report === "sending"}
                          onClick={() => setReport("closed")}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          disabled={!reason.trim() || report === "sending"}
                          onClick={() => sendReport(detail.id)}
                        >
                          Send report
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </DrawerFooter>
            )}
          </>
        )}
      </DrawerPopup>
      <VisitSheet
        open={sheetOpen && bench !== null}
        title={mine ? "Update your photo" : "Record your visit"}
        onOpenChange={setSheetOpen}
        onSave={(photo) =>
          bench
            ? saveVisit(bench.id, photo)
            : Promise.resolve({ ok: true, message: "" })
        }
      />
    </Drawer>
  );
}

function Thumb({
  photoKey,
  label,
  selected,
  onClick,
}: {
  photoKey: string;
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={selected}
      className={`size-16 shrink-0 overflow-hidden rounded-lg border-2 ${selected ? "border-primary" : "border-transparent"}`}
    >
      <img
        src={`/photos/${photoKey}/thumb`}
        alt=""
        className="size-full object-cover"
      />
    </button>
  );
}

/** "I've been here": an optional photo, then Save visit. Resizing happens in the browser, as on /add. */
function VisitSheet({
  open,
  title,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  title: string;
  onOpenChange: (open: boolean) => void;
  onSave: (photo: File | null) => Promise<SaveResult>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => void (preview && URL.revokeObjectURL(preview)),
    [preview],
  );
  useEffect(() => {
    if (open) return;
    setFile(null);
    setPreview(null);
    setError(null);
  }, [open]);

  function pick(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (!picked) return;
    setFile(picked);
    setPreview(URL.createObjectURL(picked));
    setError(null);
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const result = await onSave(file);
      if (result.ok) onOpenChange(false);
      else setError(result.message);
    } catch (caught) {
      setError(caught instanceof PhotoError ? caught.message : TRY_AGAIN);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <SheetPopup side="bottom">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            Add a photo if you like. It is checked before anyone else sees it.
          </SheetDescription>
        </SheetHeader>
        <SheetPanel className="flex flex-col gap-3">
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={pick}
          />
          {preview && (
            <img
              src={preview}
              alt="The bench as you saw it"
              className="aspect-4/3 w-full rounded-xl object-cover"
            />
          )}
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              <CameraIcon />
              {file ? "Choose another photo" : "Add a photo"}
            </Button>
            {file && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setFile(null);
                  setPreview(null);
                }}
              >
                Remove photo
              </Button>
            )}
          </div>
          {error && (
            <Alert variant="error">
              <CircleAlertIcon />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </SheetPanel>
        <SheetFooter>
          <Button
            className="w-full"
            loading={busy}
            disabled={busy}
            onClick={save}
          >
            {busy && file ? "Checking your photo…" : "Save visit"}
          </Button>
        </SheetFooter>
      </SheetPopup>
    </Sheet>
  );
}
```

- [ ] **Step 5: Use the drawer on the home page**

Replace `app/routes/home.tsx` with:

```tsx
import { CameraIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { BenchDetail } from "~/.server/benches";
import { AppHeader } from "~/components/app-header";
import { BenchDrawer } from "~/components/bench-drawer";
import {
  BenchMap,
  type BenchMapHandle,
  type BenchSummary,
} from "~/components/bench-map";
import { Button } from "~/components/ui/button";
import { parseCentre } from "~/lib/bbox";
import { useUser } from "~/lib/session";

export function meta() {
  return [
    { title: "GeoBenching" },
    { name: "description", content: "A map of benches, one photo at a time." },
  ];
}

/** What the map would know about a bench, from its detail. */
function summaryOf(detail: BenchDetail): BenchSummary {
  return {
    id: detail.id,
    note: detail.note,
    displayName: detail.displayName,
    added: detail.added,
    photoKey: detail.photoKey,
    visitCount: detail.visitCount,
    lastVisited: detail.lastVisited,
    missing: detail.missing,
  };
}

export default function Home() {
  const signedIn = useUser() !== null;
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCentre = parseCentre(searchParams.get("at"));
  const linkedBench = searchParams.get("bench");
  const [selected, setSelected] = useState<BenchSummary | null>(null);
  const map = useRef<BenchMapHandle>(null);

  // `/?bench=<id>` opens that bench's drawer, for example from the review queue after "Mark as gone". The detail
  // API answers 404 for a bench the viewer may not see, and then nothing opens.
  useEffect(() => {
    if (!linkedBench) return;
    const controller = new AbortController();
    fetch(`/api/benches/${encodeURIComponent(linkedBench)}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<BenchDetail>) : null))
      .then((detail) => {
        if (detail) setSelected(summaryOf(detail));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [linkedBench]);

  function close() {
    setSelected(null);
    if (linkedBench) {
      setSearchParams(
        (params) => {
          params.delete("bench");
          return params;
        },
        { replace: true },
      );
    }
  }

  /** Keeps the marker in step with what the drawer learnt: new counts, or gone from the map. */
  function benchChanged(id: string, detail: BenchDetail | null) {
    if (detail?.status === "published") {
      map.current?.updateBench(id, {
        visitCount: detail.visitCount,
        lastVisited: detail.lastVisited,
        missing: detail.missing,
      });
      return;
    }
    map.current?.updateBench(id, null);
    // No longer available at all: close the drawer. An admin may keep looking at a bench that is gone.
    if (!detail)
      setSelected((current) => (current?.id === id ? null : current));
  }

  return (
    <div className="relative h-dvh w-full overflow-hidden">
      <AppHeader floating />

      <BenchMap
        ref={map}
        selectedId={selected?.id ?? null}
        onSelect={setSelected}
        initialCentre={initialCentre}
      />

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {signedIn ? (
          <Button
            size="xl"
            className="pointer-events-auto h-13 rounded-full px-6 shadow-lg"
            render={<Link to="/add" />}
          >
            <CameraIcon />
            Add a bench
          </Button>
        ) : (
          <Button
            size="xl"
            className="pointer-events-auto h-13 rounded-full px-6 shadow-lg"
            render={<a href="/auth/google" />}
          >
            <CameraIcon />
            Sign in to add a bench
          </Button>
        )}
      </div>

      <BenchDrawer bench={selected} onClose={close} onChanged={benchChanged} />
    </div>
  );
}
```

Run: `npm run check:fix && npm run typecheck && npm run build`
Expected: no errors. If the build reports a `.server` import from client code, check that every import from `~/.server/...` in `home.tsx` and `bench-drawer.tsx` is `import type`.

- [ ] **Step 6: Link to a bench just marked as gone**

In `app/routes/admin.tsx`:

1. Replace `import { useFetcher } from "react-router";` with:

```tsx
import { useState } from "react";
import { Link, useFetcher } from "react-router";
```

2. Replace the first lines of `MissingCard`, from `function MissingCard({ item }: { item: FlaggedBench }) {` to the end of its `send` function, with:

```tsx
/** Each flagged bench's fetcher has a stable key, so the page can read its response after the card has gone. */
const missingFetcherKey = (benchId: string) => `missing-${benchId}`;

function MissingCard({
  item,
  onMarkGone,
}: {
  item: FlaggedBench;
  /** Told which bench "Mark as gone" was sent for; the page then watches that fetcher's response. */
  onMarkGone: (benchId: string) => void;
}) {
  const fetcher = useFetcher({ key: missingFetcherKey(item.benchId) });
  const message = messageOf(fetcher.data);
  const busy = fetcher.state !== "idle";
  const send = (intent: "markGone" | "clearMissing") => {
    if (intent === "markGone") onMarkGone(item.benchId);
    fetcher.submit(
      { intent, benchId: item.benchId, revision: item.revision },
      { method: "post" },
    );
  };
```

3. In `Admin`, replace

```tsx
  const total = queue.length + heldPhotos.length + flagged.length;
```

with:

```tsx
  const total = queue.length + heldPhotos.length + flagged.length;
  const [markedGone, setMarkedGone] = useState<string | null>(null);
  // A successful "Mark as gone" removes the card on revalidation. Using the same fetcher key here keeps that
  // fetcher, and its response, after the card unmounts. Only the action's confirmed goneBenchId shows the link:
  // a refused request (409), or the card leaving the queue for another reason, never does.
  const goneFetcher = useFetcher({ key: missingFetcherKey(markedGone ?? "none") });
  const confirmed = (goneFetcher.data as { goneBenchId?: string } | undefined)?.goneBenchId;
  const goneId = markedGone && confirmed === markedGone ? markedGone : null;
```

4. In `Admin`, insert immediately before `{total === 0 && (`:

```tsx
        {goneId && (
          <Alert variant="success">
            <CircleCheckIcon />
            <AlertDescription>
              The bench is marked as gone.{" "}
              <Link to={`/?bench=${goneId}`} className="font-medium underline">
                Open bench
              </Link>
            </AlertDescription>
          </Alert>
        )}
```

5. In `Admin`, replace

```tsx
          <MissingCard key={item.benchId} item={item} />
```

with:

```tsx
          <MissingCard
            key={item.benchId}
            item={item}
            onMarkGone={setMarkedGone}
          />
```

Run: `npm run check:fix && npm run typecheck`
Expected: no errors.

- [ ] **Step 7: Check it in a real browser**

Follow "Local browser check", then confirm each of these:

1. As Ada, open a bench: the drawer shows the photo and "Added by Ada, <month>"; there is no visit text yet.
2. Tap **I've been here**, save without a photo: the meta line now ends "· Visited by 1, last in <month>", the drawer shows "Visited, <month>" with the menu, and a notice says "Thanks for visiting."
3. Menu > **Update photo**, choose a photo, save: the notice reads "Thanks for visiting. Your photo is on the bench." and a row of thumbnails appears under the photo; tapping one shows it large; tapping the first returns to the bench photo.
4. As Tom and then as Grace, open the same bench and use **Bench missing?** > **Flag as missing**. After the second flag the drawer shows "Reported missing by 2 people" and, after closing the drawer, the marker is grey and faded without reloading the page.
5. As Ada, open that bench and use Menu > **Visited again**: the warning disappears and the marker turns green again at once.
6. As Grace (admin), open the bench, tap Ada's visit photo, **Remove photo** > confirm: the thumbnail disappears.
7. Open one bench, then quickly another (tap two markers in quick succession, or throttle the network in developer tools): the drawer always shows the bench last tapped, never the first one's data.
8. As Ada, Menu > **Remove visit**: "Your visit has been removed." and the button returns to **I've been here**.
9. Signed out: the drawer shows the bench, its visit photos and the list of visits but no visit, missing or report controls.
10. The visit list: with Ada's visit (with a photo) and a photo-less visit from Tom, the drawer lists both, "Ada, <month>" with a thumbnail and "Tom, <month>" without one.
11. A late area response cannot undo a change: in developer tools set Network throttling to "Slow 4G" (or slower) and keep the Network panel open. Pan the map well outside the loaded area so a `/api/benches?bbox=…` request is pending, and while it is still pending open a bench in view that Tom and Grace flagged and use Menu > **Visited again** (or, on a green bench, have the second person flag it). When the area response arrives the marker keeps the colour the action gave it. Then pan away and back within a minute (the area response may now come from the browser cache, shown as "disk cache" in the Network panel): the marker still keeps that colour.
12. Details that cannot be loaded are not treated as a missing bench: set the Network panel to "Offline" and open a bench. The drawer stays open and says "The bench's details could not be loaded." with **Try again**, and the marker stays. Go back online and tap **Try again**: the details load. (A visit that was saved but whose bench could not be read back answers 200 with `detail: null`, covered by `test/bench-api.test.ts`; the drawer then fetches the bench as **Try again** does.)
13. Deep link: as Grace, flag a bench twice (Tom and Grace), then on `/admin` **Mark as gone**: the card goes and "The bench is marked as gone. Open bench" appears. **Open bench** goes to `/?bench=<id>` and the drawer opens on the gone bench, with no visit, missing or report controls; the bench has no marker. Closing the drawer removes `?bench` from the address. As Ada, `/?bench=<id>` opens nothing. Then, for a refused request: flag another bench twice, open `/admin` in two tabs, **Clear flag** in one and **Mark as gone** in the other: the second shows "This has changed since the page loaded. Reload and review it again." and no "Open bench" link appears.
14. Changes still reach the map after switching benches: with network throttling on, use **Remove visit** (or **Bench missing?** as the second person) and tap another marker before the response arrives. The first bench's marker still updates (count, or grey and faded).
15. The browser console shows no errors or Content Security Policy violations.

- [ ] **Step 8: Update the docs**

In `docs/architecture.md`:

1. Routes table, `/` row: replace the description with `Full-screen map of published benches (grey and faded when reported missing); \`?bench=<id>\` opens a bench's drawer (admins can open a gone bench); drawer with the photo, visit photos, who added it and the list of visits; signed-in users record or remove a visit, add a photo, flag the bench as missing or report it; admins can remove a visit photo`.
2. Under "Moderation after publishing", in the bullet that begins "Visit photos have no reports", replace "Any published visit photo on a reported bench can be removed by an admin from that bench's card." with "Any published visit photo can be removed by an admin from the bench drawer or from a reported bench's card. After \"Mark as gone\" the queue links to the bench (\`/?bench=<id>\`), whose drawer admins can still open."
3. Code layout: replace the `app/components/` line with `app/components/             bench-map, bench-drawer, confirm-dialog, pin-picker, app-header, and ui/ (coss)`.
4. At the end of "### Browsing", add: `Opening a bench fetches its detail, trying once more on failure; only a 404 closes the drawer. A response for a bench the user has since left is not shown, but still updates its marker. After a visit, a flag or an admin action the marker is updated in place from the response (counts, missing) or removed, without reloading the area, and the change is laid over every area response for two minutes, so a slow or cached response cannot bring back the old marker. Other people see the change on their next load; the area response is cached for a minute.`

In `docs/decision-log.md` add to the section 7 table:

```
| 78 | The drawer lives in its own component and loads `GET /api/benches/:id` on open; actions update the marker in place through a handle on the map | The map keeps its loaded-area cache (decision 48), so without this a visit would not clear the faded marker until the view moved | A visitor's own map can briefly disagree with a fresh load for up to the area cache's minute |
```

- [ ] **Step 9: Run all the checks**

Run every command in "Running the checks locally". Expected: all succeed.

- [ ] **Step 10: Commit**

```bash
git add app/lib/format.ts app/components/bench-map.tsx app/components/bench-drawer.tsx app/routes/home.tsx app/routes/admin.tsx test/format.test.ts docs/architecture.md docs/decision-log.md
git commit -m "feat: show visits and missing benches on the map and in the bench drawer" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 11: Open the pull request**

```bash
git push -u origin visits/6-map-drawer
```

Open a PR into `main` titled "Bench visits 6/7: map markers and bench drawer". Body: what changed, the results of the browser check (attach screenshots of the drawer with its visit list and photos, of a faded marker, and of a gone bench opened from `/admin`), and `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Wait for the checks and the council review.

---

### Task 7: My benches tabs and add-page copy

`/me` gets **Added** and **Visited** tabs, and `/add` says the daily limit covers visit photos too. (The `/admin` cards arrived in Task 4.)

**Files:**
- Create: `app/.server/my-visits.ts`
- Modify: `app/routes/me.tsx`
- Modify: `app/routes/add.tsx`
- Test: `test/my-visits.test.ts` (new)
- Docs: `docs/architecture.md`, `docs/decision-log.md`

**Interfaces:**
- Consumes: Task 1 `canViewPhoto`; Task 2 `listVisitsByUser`; Task 3 `removeVisit`; Task 4 `ConfirmDialog`; v1 `formatMonth`.
- Produces: `listMyVisits(db: D1Database, user: User): Promise<MyVisitRow[]>` with `MyVisitRow = { benchId; note: string | null; benchStatus: BenchStatus; benchPhotoKey: string | null; month; photoKey: string | null; photoStatus: VisitPhotoStatus | null; moderationReason: string | null }`; `/me` action intent `removeVisit` (field `benchId`).

- [ ] **Step 1: Write the failing test for the /me rows**

Create `test/my-visits.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { listMyVisits } from '../app/.server/my-visits';
import type { BenchStatus, User } from '../app/.server/types';
import { recordVisit } from '../app/.server/visits';
import { makeBench, makeUser } from './helpers';

/** Visits a published bench, then moves it to `status`. */
async function visited(visitor: User, status: BenchStatus, owner?: User) {
	const bench = await makeBench('published', owner);
	await recordVisit(env.DB, bench.id, visitor.id, Date.UTC(2026, 11, 3));
	if (status !== 'published') await env.DB.prepare('UPDATE benches SET status = ? WHERE id = ?').bind(status, bench.id).run();
	return bench;
}

describe('listMyVisits', () => {
	it('sends the bench photo and note only when the visitor may see them', async () => {
		const visitor = await makeUser();
		const published = await visited(visitor, 'published');
		const gone = await visited(visitor, 'gone');
		const pending = await visited(visitor, 'pending');
		const rejected = await visited(visitor, 'rejected');
		const ownPending = await visited(visitor, 'pending', visitor);

		const rows = new Map((await listMyVisits(env.DB, visitor)).map((row) => [row.benchId, row]));
		expect(rows.get(published.id)).toMatchObject({
			benchPhotoKey: published.photoKey,
			note: 'A bench',
			benchStatus: 'published',
			month: '2026-12'
		});
		expect(rows.get(gone.id)).toMatchObject({ benchPhotoKey: gone.photoKey, note: 'A bench', benchStatus: 'gone' });
		expect(rows.get(pending.id)).toMatchObject({ benchPhotoKey: null, note: null });
		expect(rows.get(rejected.id)).toMatchObject({ benchPhotoKey: null, note: null });
		expect(rows.get(ownPending.id)).toMatchObject({ benchPhotoKey: ownPending.photoKey });

		const json = JSON.stringify([...rows.values()]);
		expect(json).not.toContain(pending.photoKey);
		expect(json).not.toContain(rejected.photoKey);
		expect(json).not.toContain(pending.owner.id);
	});

	it('lets an admin see the photo of a pending bench they visited', async () => {
		const admin = await makeUser({ role: 'admin' });
		const pending = await visited(admin, 'pending');
		expect((await listMyVisits(env.DB, admin)).find((row) => row.benchId === pending.id)).toMatchObject({
			benchPhotoKey: pending.photoKey
		});
	});
});
```

Run: `npx vitest run test/my-visits.test.ts`
Expected: FAIL, cannot resolve `../app/.server/my-visits`.

- [ ] **Step 2: Write the /me rows**

Create `app/.server/my-visits.ts`:

```ts
import { canViewPhoto } from './access';
import type { BenchStatus, User, VisitPhotoStatus } from './types';
import { listVisitsByUser } from './visits';

export interface MyVisitRow {
	benchId: string;
	/** Only when the user may see the bench. */
	note: string | null;
	benchStatus: BenchStatus;
	/** Only when the user may see the bench photo; otherwise the row shows "No longer on the map". */
	benchPhotoKey: string | null;
	month: string;
	photoKey: string | null;
	photoStatus: VisitPhotoStatus | null;
	moderationReason: string | null;
}

/** The signed-in user's visits for /me. Never sends the photo key or note of a bench the user may not view. */
export async function listMyVisits(db: D1Database, user: User): Promise<MyVisitRow[]> {
	const visits = await listVisitsByUser(db, user.id);
	return visits.map((v) => {
		const visible = canViewPhoto({ status: v.benchStatus, userId: v.benchOwnerId }, user);
		return {
			benchId: v.benchId,
			note: visible ? v.benchNote : null,
			benchStatus: v.benchStatus,
			benchPhotoKey: visible ? v.benchPhotoKey : null,
			month: v.month,
			photoKey: v.photoKey,
			photoStatus: v.photoStatus,
			moderationReason: v.moderationReason
		};
	});
}
```

Run: `npx vitest run test/my-visits.test.ts`
Expected: 2 tests PASS.

- [ ] **Step 3: Add the tabs to /me**

Replace `app/routes/me.tsx` with:

```tsx
import {
  CameraIcon,
  ImageOffIcon,
  MapPinIcon,
  MapPinOffIcon,
  Trash2Icon,
} from "lucide-react";
import { data, Link, redirect, useFetcher, useSubmit } from "react-router";
import { clear, sessionCookie } from "~/.server/auth/cookies";
import { setDisplayName } from "~/.server/auth/users";
import { getBench, listByUser } from "~/.server/benches";
import { bindings, requireSameOrigin, requireSignedIn } from "~/.server/guard";
import { deleteAccount, removeBench, removeVisit } from "~/.server/lifecycle";
import { listMyVisits } from "~/.server/my-visits";
import { AppHeader } from "~/components/app-header";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardPanel,
  CardTitle,
} from "~/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Tabs, TabsList, TabsPanel, TabsTab } from "~/components/ui/tabs";
import { formatMonth } from "~/lib/format";
import type { Route } from "./+types/me";

export function meta() {
  return [{ title: "My benches · GeoBenching" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireSignedIn(context);
  const db = bindings().DB;
  const [benches, visits] = await Promise.all([
    listByUser(db, user.id),
    listMyVisits(db, user),
  ]);
  return {
    displayName: user.displayName,
    banned: user.banned,
    welcome: new URL(request.url).searchParams.has("welcome"),
    benches: benches.map((b) => ({
      id: b.id,
      note: b.note,
      status: b.status,
      reason: b.moderationReason,
      photoKey: b.status === "rejected" ? null : b.photoKey,
      added: new Date(b.createdAt).toISOString().slice(0, 10),
    })),
    visits,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const user = requireSignedIn(context);
  const env = bindings();
  const form = await request.formData();

  switch (form.get("intent")) {
    case "rename": {
      if (user.banned)
        return data(
          { error: "This account has been suspended." },
          { status: 403 },
        );
      const name = form.get("displayName");
      const result = await setDisplayName(
        env.DB,
        user.id,
        typeof name === "string" ? name : "",
      );
      return result.ok
        ? { saved: true }
        : data({ error: result.error }, { status: 400 });
    }
    case "deleteBench": {
      const id = form.get("benchId");
      const bench = typeof id === "string" ? await getBench(env.DB, id) : null;
      if (
        !bench ||
        bench.userId !== user.id ||
        !(await removeBench(env.DB, env.PHOTOS, bench.id, user))
      ) {
        return data({ error: "Bench not found." }, { status: 404 });
      }
      return { deleted: true };
    }
    case "removeVisit": {
      // Allowed for suspended users and for any bench status, like deleting the account.
      const id = form.get("benchId");
      if (typeof id !== "string" || !id)
        return data({ error: "Visit not found." }, { status: 400 });
      await removeVisit(env.DB, env.PHOTOS, id, user.id);
      return { removed: true };
    }
    case "deleteAccount":
      await deleteAccount(env.DB, env.PHOTOS, user.id);
      return redirect("/", {
        headers: { "Set-Cookie": await clear(sessionCookie) },
      });
    default:
      return data(
        { error: "That action could not be carried out." },
        { status: 400 },
      );
  }
}

type Bench = Route.ComponentProps["loaderData"]["benches"][number];
type Visit = Route.ComponentProps["loaderData"]["visits"][number];
type Variant = "success" | "warning" | "error" | "secondary";

const STATUS: Record<Bench["status"], { label: string; variant: Variant }> = {
  published: { label: "On the map", variant: "success" },
  pending: { label: "Waiting for review", variant: "warning" },
  rejected: { label: "Not accepted", variant: "error" },
  gone: { label: "No longer there", variant: "secondary" },
};

const PHOTO_STATUS: Record<
  NonNullable<Visit["photoStatus"]>,
  { label: string; variant: Variant }
> = {
  published: { label: "Photo published", variant: "success" },
  pending: { label: "Photo waiting for review", variant: "warning" },
  rejected: { label: "Photo not accepted", variant: "error" },
};

function BenchRow({ bench }: { bench: Bench }) {
  const fetcher = useFetcher();
  const status = STATUS[bench.status];
  const failure = (fetcher.data as { error?: string } | undefined)?.error;
  return (
    <li className="flex gap-3 py-4">
      {bench.photoKey ? (
        <img
          src={`/photos/${bench.photoKey}/thumb`}
          alt=""
          className="size-20 shrink-0 rounded-xl bg-muted object-cover"
        />
      ) : (
        <div className="flex size-20 shrink-0 flex-col items-center justify-center gap-1 rounded-xl bg-muted text-muted-foreground text-xs">
          <ImageOffIcon className="size-5" />
          Removed
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <Badge variant={status.variant}>{status.label}</Badge>
          <span className="text-muted-foreground text-xs">{bench.added}</span>
        </div>
        <p className="truncate font-medium text-sm">
          {bench.note ?? "No note"}
        </p>
        {bench.reason && (
          <p className="text-muted-foreground text-sm">{bench.reason}</p>
        )}
        {failure && (
          <p className="text-destructive-foreground text-sm">{failure}</p>
        )}
      </div>
      <ConfirmDialog
        trigger={
          <Button
            aria-label="Delete bench"
            size="icon"
            variant="ghost"
            disabled={fetcher.state !== "idle"}
          >
            <Trash2Icon />
          </Button>
        }
        title="Delete this bench?"
        description="The bench, its photo and the photos of everyone who visited it will be removed. This cannot be undone."
        action="Delete bench"
        onConfirm={() =>
          fetcher.submit(
            { intent: "deleteBench", benchId: bench.id },
            { method: "post" },
          )
        }
      />
    </li>
  );
}

function VisitRow({ visit }: { visit: Visit }) {
  const fetcher = useFetcher();
  const photo = visit.photoStatus ? PHOTO_STATUS[visit.photoStatus] : null;
  const failure = (fetcher.data as { error?: string } | undefined)?.error;
  return (
    <li className="flex gap-3 py-4">
      {visit.benchPhotoKey ? (
        <img
          src={`/photos/${visit.benchPhotoKey}/thumb`}
          alt=""
          className="size-20 shrink-0 rounded-xl bg-muted object-cover"
        />
      ) : (
        <div className="flex size-20 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <MapPinOffIcon className="size-5" />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          {visit.benchStatus === "gone" && (
            <Badge variant="secondary">No longer there</Badge>
          )}
          {photo && <Badge variant={photo.variant}>{photo.label}</Badge>}
          <span className="text-muted-foreground text-xs">
            Visited {formatMonth(visit.month)}
          </span>
        </div>
        <p className="truncate font-medium text-sm">
          {visit.benchPhotoKey
            ? (visit.note ?? "No note")
            : "No longer on the map"}
        </p>
        {visit.photoStatus !== "published" && visit.moderationReason && (
          <p className="text-muted-foreground text-sm">
            {visit.moderationReason}
          </p>
        )}
        {failure && (
          <p className="text-destructive-foreground text-sm">{failure}</p>
        )}
      </div>
      <ConfirmDialog
        trigger={
          <Button
            aria-label="Remove visit"
            size="icon"
            variant="ghost"
            disabled={fetcher.state !== "idle"}
          >
            <Trash2Icon />
          </Button>
        }
        title="Remove this visit?"
        description="Your visit and its photo will be removed. This cannot be undone."
        action="Remove visit"
        onConfirm={() =>
          fetcher.submit(
            { intent: "removeVisit", benchId: visit.benchId },
            { method: "post" },
          )
        }
      />
    </li>
  );
}

export default function Me({ loaderData }: Route.ComponentProps) {
  const { displayName, banned, welcome, benches, visits } = loaderData;
  const rename = useFetcher();
  const submit = useSubmit();
  const renamed = rename.data as
    | { saved?: boolean; error?: string }
    | undefined;
  const renameNote = renamed?.error ?? (renamed?.saved ? "Saved." : null);

  return (
    <div className="min-h-dvh">
      <AppHeader title="My benches" />
      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-5">
        {welcome && (
          <Alert variant="info">
            <AlertDescription>
              Welcome to GeoBenching. Your display name is shown publicly next
              to your benches and your visits. Change it below if you would
              like.
            </AlertDescription>
          </Alert>
        )}
        {banned && (
          <Alert variant="error">
            <AlertDescription>
              This account has been suspended. You can still remove your visits
              and delete your account below.
            </AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Display name</CardTitle>
            <CardDescription>
              Shown publicly next to the benches you add and the benches you
              visit.
            </CardDescription>
          </CardHeader>
          <CardPanel>
            <rename.Form method="post" className="flex items-end gap-2">
              <input type="hidden" name="intent" value="rename" />
              <Field className="flex-1">
                <FieldLabel className="sr-only">Display name</FieldLabel>
                <Input
                  name="displayName"
                  defaultValue={displayName}
                  maxLength={40}
                  required
                />
                {renameNote && (
                  <FieldDescription>{renameNote}</FieldDescription>
                )}
              </Field>
              <Button
                type="submit"
                variant="outline"
                disabled={rename.state !== "idle"}
                className={renameNote ? "mb-7" : undefined}
              >
                Save
              </Button>
            </rename.Form>
          </CardPanel>
        </Card>

        <Tabs defaultValue="added">
          <div className="flex items-center justify-between gap-2">
            <TabsList>
              <TabsTab value="added">
                Added{" "}
                <span className="text-muted-foreground">{benches.length}</span>
              </TabsTab>
              <TabsTab value="visited">
                Visited{" "}
                <span className="text-muted-foreground">{visits.length}</span>
              </TabsTab>
            </TabsList>
            <Button size="sm" render={<Link to="/add" />}>
              <CameraIcon />
              Add a bench
            </Button>
          </div>
          <TabsPanel value="added">
            {benches.length === 0 ? (
              <Empty className="py-12">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CameraIcon />
                  </EmptyMedia>
                  <EmptyTitle>No benches yet</EmptyTitle>
                  <EmptyDescription>
                    Find a good one and add it to the map.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button render={<Link to="/add" />}>
                    Add your first bench
                  </Button>
                </EmptyContent>
              </Empty>
            ) : (
              <ul className="divide-y">
                {benches.map((bench) => (
                  <BenchRow key={bench.id} bench={bench} />
                ))}
              </ul>
            )}
          </TabsPanel>
          <TabsPanel value="visited">
            {visits.length === 0 ? (
              <Empty className="py-12">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MapPinIcon />
                  </EmptyMedia>
                  <EmptyTitle>No visits yet</EmptyTitle>
                  <EmptyDescription>
                    Open a bench on the map and tap "I've been here".
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button render={<Link to="/" />}>Open the map</Button>
                </EmptyContent>
              </Empty>
            ) : (
              <ul className="divide-y">
                {visits.map((visit) => (
                  <VisitRow key={visit.benchId} visit={visit} />
                ))}
              </ul>
            )}
          </TabsPanel>
        </Tabs>

        <Card>
          <CardHeader>
            <CardTitle>Delete account</CardTitle>
            <CardDescription>
              Removes your account, all your benches, all your visits and all
              your photos.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <ConfirmDialog
              trigger={
                <Button variant="destructive-outline">Delete my account</Button>
              }
              title="Delete your account?"
              description="Your account, all your benches, all your visits and all your photos will be deleted. This cannot be undone."
              action="Delete account"
              onConfirm={() =>
                submit({ intent: "deleteAccount" }, { method: "post" })
              }
            />
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}
```

Run: `npm run check:fix && npm run typecheck`
Expected: no errors.

- [ ] **Step 4: Update the daily-limit copy on /add**

In `app/routes/add.tsx`:

1. In `OUTCOMES.limit`, replace `description: "You can add 20 benches a day.",` with `description: "You can add 20 photos a day, counting bench photos and visit photos.",`
2. In `submit()`, replace the template string `` `You can add 20 benches a day. You can upload again after ${when}.` `` with `` `You can add 20 photos a day, counting bench photos and visit photos. You can upload again after ${when}.` ``

- [ ] **Step 5: Check the pages in a real browser**

Follow "Local browser check", then confirm:

1. As Ada with at least one visit: `/me` shows **Added** and **Visited** tabs with counts; the Visited row shows the bench thumbnail, "Visited <month>" and a photo badge when the visit has a photo. **Remove visit** > confirm removes the row.
2. As Grace (admin), mark a bench Ada visited as gone (two flags from Tom and Grace, then **Mark as gone** on `/admin`): Ada's Visited row shows "No longer there" and still lets her remove the visit; Ada's Added tab (if she added it) shows the "No longer there" badge.
3. As Grace, report a bench with a published visit photo (an admin report takes it down at once): its `/admin` card lists the visit photo, now shown, with **Remove photo**, which works.
4. Upload a visit photo as Ada, then hold it by hand (the fake moderator publishes everything): `npx wrangler d1 execute geobenching --local --command "UPDATE visits SET photo_status = 'pending', moderation_reason = 'Held for review.' WHERE user_id = 'local-ada' AND photo_key IS NOT NULL;"`. Ada's Visited row shows "Photo waiting for review" and "Held for review.", and Grace's held visit photo card on `/admin` now shows the photo.
5. A visited bench whose owner Ada is banned: Tom's Visited row shows the placeholder and "No longer on the map", and the page source contains no photo key for that bench.
6. `/add`'s daily-limit message mentions visit photos. No console errors or Content Security Policy violations on `/me`, `/admin` or `/add`.

- [ ] **Step 6: Update the docs**

In `docs/architecture.md`:

1. Server modules table: add after the `visit-upload.ts` row: ``| `my-visits.ts` | The /me Visited rows: never sends the photo key or note of a bench the user may not view |``
2. Routes table: replace the `/me` description with `Display name; Added and Visited tabs (bench status, visit month, visit photo status); delete a bench, remove a visit, delete the account`.
3. Testing: replace `` `npm test` runs 142 tests in the Workers runtime`` with `` `npm test` runs the whole suite in the Workers runtime``.
4. Known limits: add the bullet `- Visits are on the honour system: nothing checks that the visitor was there, and anyone signed in can flag a bench missing or clear the flags by visiting.`

In `docs/decision-log.md` add to the section 7 table:

```
| 79 | `/me` sends the note and photo key of a visited bench only when the user may view that bench; otherwise the row says "No longer on the map" | A visit outlives the bench's publication, and a taken-down bench's note or photo must not leak through someone's visit list | None |
```

- [ ] **Step 7: Run all the checks**

Run every command in "Running the checks locally". Expected: all succeed.

- [ ] **Step 8: Commit**

```bash
git add app/.server/my-visits.ts app/routes/me.tsx app/routes/add.tsx test/my-visits.test.ts docs/architecture.md docs/decision-log.md
git commit -m "feat: add visit tabs to my benches and count visit photos in the daily limit copy" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 9: Open the pull request**

```bash
git push -u origin visits/7-me-add
```

Open a PR into `main` titled "Bench visits 7/7: my benches tabs and add-page copy". Body: what changed, the browser check results with screenshots of `/me` (both tabs), and `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Wait for the checks and the council review. After it merges the feature is complete.

---

## Spec coverage

| Spec section | Task |
|---|---|
| Decisions table (visibility, one visit, optional photo, honour system, missing threshold, data model, abuse, cache) | 1 (schema, cache), 2 (rules in SQL), 3 (photo), 4 (abuse) |
| Changes to v1 behaviour 1 (cache) and 2 (`gone`) | 1 |
| Changes to v1 behaviour 3 to 5 (bench delete, account delete, ban) | 4 |
| Data model, `CHECK`, indexes, R2 layout | 1 |
| Derived values | 2 |
| Rules: who, visit submission, revisits, remove, missing flag, stale updates | 2, 3 |
| Rules: admin missing and visit photos, banning a visitor, privacy | 2, 4, 7 |
| Endpoints, guards, 405s, `app/routes.ts` | 5 |
| Bench detail response | 2 (projection), 5 (endpoint) |
| Photo access table | 1 (bench, `gone`), 5 (visit photos) |
| Visit photo flow and its error table | 3 |
| UI: map and drawer (including the drawer for a gone bench, for admins) | 6 |
| UI: `/admin` | 4 (cards), 6 ("Open bench" after "Mark as gone") |
| UI: `/me`, `/add` | 7 |
| Units table (including moving the moderation helper to `moderation/check.ts`) | 1 to 5 |
| Error handling table | 3 (service), 4 (409s), 5 (HTTP statuses) |
| Testing list | Each task's tests; browser items in 4, 6 and 7 |
| Docs | Every task |
