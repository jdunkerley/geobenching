# GeoBenching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build GeoBenching v1: signed-in users upload a geolocated bench photo from their phone, an automated check moderates it, and everyone can browse published benches on a map.

**Architecture:** One React Router (framework mode) app deployed as a Cloudflare Worker. All business logic lives in small server modules under `app/.server/` that take their dependencies (`D1Database`, `R2Bucket`, `Moderator`) as arguments, so they are tested directly inside the Workers runtime. Route modules are thin wrappers: their loaders and actions authenticate, parse input and call those modules.

**Starting point:** The repo already contains the React Router scaffold and the approved design mockups: four screens (`app/routes/home.tsx`, `add.tsx`, `me.tsx`, `admin.tsx`) built with coss ui and driven by mock data in `app/mock/`. This plan builds the server side and then replaces the mock data in each screen with real loaders and actions. **Keep the approved look of each screen; change the data wiring, not the layout.** Screenshots of the approved designs are in `docs/mockups/`.

**Tech Stack:** React Router 8 (framework mode, React 19), `@cloudflare/vite-plugin`, Tailwind v4, coss ui (components already copied into `app/components/ui/`), Cloudflare D1, R2 and Workers AI, `arctic` (Google OAuth), MapLibre GL JS 6 with OpenFreeMap tiles, `exifr`, Vitest 4.1+ with `@cloudflare/vitest-plugin`.

**Spec:** `docs/superpowers/specs/2026-11-19-geobenching-design.md`. Read it before starting any task.

**Status (2026-11-19):** Tasks 1 to 11 are complete on branch `build-v1`. Reviews changed the code in several places, so the code blocks below are no longer exact; `docs/decision-log.md` lists every change and `docs/architecture.md` describes the result. Task 12 (deploy) is outstanding and needs the repository owner. Two parts of Task 12 have changed: the README already exists, and the moderation trial from Task 6 Step 2 must be run first, including photos that should be refused. Its CPU fallback of moderating only the thumbnail would undo the decision to moderate both images.

## Global Constraints

- Free Workers plan: about 10ms CPU per request. Never decode or re-encode images in the Worker.
- Timestamps are integer milliseconds since the epoch (`Date.now()`).
- Never store the user's email address or Google profile picture. OAuth scopes are `openid` and `profile` only.
- Upload limits: 20 uploads per user per 24 hours; main photo at most 1,500,000 bytes and 1600px longest edge; thumbnail at most 150,000 bytes and 400px longest edge; note at most 280 characters; display name 1 to 40 characters.
- A bench with 2 or more reports returns to `pending`.
- Sessions last 30 days. Cookie name `session`, flags `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`.
- An upload never becomes `published` without a moderation verdict.
- Publicly exposed bench data: photo, location, note, display name, and month and year added (`YYYY-MM`). Never expose full timestamps or user ids.
- Files under `app/.server/` must use relative imports only (no `~/` alias). Only `guard.ts`, `context.ts` and `auth/cookies.ts` may import `react-router` or `cloudflare:workers`; the tests never import those three files. The test runner does not load the React Router plugin.
- Every `action`, in pages and in resource routes, calls `requireSameOrigin(request)` first. Do not rely on a framework cross-site check.
- User-supplied text (notes, display names, report reasons) is only ever rendered as React text children or through `textContent`. Never `dangerouslySetInnerHTML` or `innerHTML`.
- Tests must not rely on a clean database. Create fresh users and benches with random ids in each test and assert only on those.
- UK English in user-facing copy.
- Formatting: code under `app/.server/` and `test/` is written with tabs and single quotes, as shown in this plan. Everything else under `app/` follows the existing files there: two spaces and double quotes.
- Links to `/auth/google` must be full page loads (`<a href>`), never client-side `<Link>` navigations.

## Deviations from the spec (already applied to the spec file)

- Bench deletion and all admin operations are React Router actions on `/me` and `/admin` instead of `DELETE /api/benches/:id`.
- Integration tests exercise the server modules (upload, photo access, reports, lifecycle) against real local D1 and R2, not the route modules. The route modules contain no logic beyond parsing and delegation.

## Verified tooling facts

Checked against Cloudflare docs on 2026-11-19:

- The test integration is the `cloudflareTest()` Vite plugin from `@cloudflare/vitest-plugin`, and it requires `vitest@^4.1.0`. The older `defineWorkersConfig` API is not documented any more.
- Tests import bindings with `import { env } from "cloudflare:workers"`. Helpers such as `applyD1Migrations` come from `"cloudflare:test"`. `readD1Migrations` comes from `"@cloudflare/vitest-plugin"`.
- Workers AI vision models that are current: `@cf/meta/llama-4-scout-17b-16e-instruct` (supports `response_format` and `guided_json`) and `@cf/google/gemma-4-26b-a4b-it`. `@cf/llava-hf/llava-1.5-7b-hf` is being retired; do not use it.
- **Not confirmed by the docs:** the exact shape for passing an image inside `messages`. Task 6 begins with a trial that settles this.
- Workers AI free allowance: 10,000 Neurons per day.

Checked against the installed packages in this repo (`react-router` 8.5, `maplibre-gl` 6.19):

- The scaffold's `workers/app.ts` calls `requestHandler(request)` with no load context. Server code reads bindings with `import { env } from "cloudflare:workers"`.
- Route middleware is on by default (there is no future flag for it). `react-router` exports `createContext` and `RouterContextProvider`; loaders, actions and middleware receive `context` with `get` and `set`.
- Generated route types are imported as `import type { Route } from "./+types/<route file name without extension>"`. Run `npx react-router typegen` after changing `app/routes.ts`.
- MapLibre 6 has no default export (use `import("maplibre-gl")` as a namespace) and needs its worker bundled by Vite and registered with `setWorkerUrl`. `app/components/map-view.tsx` already does this; Task 9 moves it to a shared helper.
- **Not confirmed:** whether the framework applies its own origin check to actions outside RSC mode. That is why every action calls `requireSameOrigin`.

## File map

```
migrations/0001_init.sql               schema
wrangler.jsonc                         Worker config and bindings
vitest.config.ts                       Workers-runtime test config
test/apply-migrations.ts               applies migrations before tests
test/helpers.ts                        makeUser, buildJpeg
test/*.test.ts                         one test file per server module
scripts/moderation-trial.mjs           manual trial of the vision model
app/.server/types.ts                   User, Bench, Verdict, Moderator
app/.server/jpeg.ts                    sanitiseJpeg (pure)
app/.server/auth/session.ts            session create/validate/invalidate
app/.server/auth/users.ts              upsertGoogleUser, setDisplayName
app/.server/auth/google.ts             arctic Google client factory
app/.server/auth/cookies.ts            session and OAuth cookies
app/.server/benches.ts                 all bench SQL
app/.server/ratelimit.ts               checkUploadLimit
app/.server/photos.ts                  R2 put/get/delete
app/.server/moderation/decide.ts       verdict -> status
app/.server/moderation/fake.ts         FakeModerator
app/.server/moderation/parse.ts        parseVerdict (pure)
app/.server/moderation/workers-ai.ts   WorkersAiModerator
app/.server/moderation/index.ts        getModerator(env)
app/.server/upload.ts                  createBench
app/.server/access.ts                  canViewPhoto, servePhoto
app/.server/reports.ts                 reportBench, listQueue
app/.server/lifecycle.ts               removeBench, approve, reject, banUser, deleteAccount
app/.server/context.ts                 userContext, nonceContext
app/.server/guard.ts                   bindings, currentUser, requireUser, requireAdmin, requireSignedIn, requireSameOrigin
app/entry.server.tsx                   Content Security Policy with a per-request nonce
app/root.tsx                           middleware (session -> user), root loader, layout
app/routes.ts                          route table
app/lib/session.ts                     useUser() hook
app/lib/format.ts                      formatMonth
app/lib/maplibre.ts                    loadMapLibre, STYLE_URL, collapseAttribution
app/lib/image.ts                       readGps, resizeToJpeg, prepareImages (browser only)
app/components/app-header.tsx          logo and account menu (exists; wired to the real session)
app/components/bench-map.tsx           public map with clustering
app/components/pin-picker.tsx          location picker (replaces map-view.tsx)
app/routes/home.tsx                    map page (exists as a mockup)
app/routes/add.tsx                     add-a-bench page (exists as a mockup)
app/routes/me.tsx                      my benches and account (exists as a mockup)
app/routes/admin.tsx                   review queue (exists as a mockup)
app/routes/auth.google.ts              start sign-in
app/routes/auth.google.callback.ts     finish sign-in
app/routes/auth.logout.ts              sign out
app/routes/api.benches.ts              GET (GeoJSON), POST (upload)
app/routes/api.benches.report.ts       POST report
app/routes/photos.ts                   GET /photos/:key/:size
```

Removed by the end of the plan: `app/mock/`, `app/components/bench-photo.tsx`, `app/components/map-view.tsx`.

---

### Task 1: Bindings, schema and test harness

**Files:**
- Create: `migrations/0001_init.sql`, `vitest.config.ts`, `test/apply-migrations.ts`, `test/tsconfig.json`, `test/env.d.ts`, `test/helpers.ts`, `test/schema.test.ts`, `app/.server/types.ts`
- Modify: `wrangler.jsonc`, `package.json`

**Interfaces:**
- Produces: types `User`, `Role`, `Bench`, `BenchStatus`, `Verdict`, `Moderator`, `PhotoSize` from `app/.server/types.ts`; test helpers `makeUser(overrides?) => Promise<User>` and `buildJpeg(opts?) => Uint8Array` from `test/helpers.ts`; bindings `DB` and `PHOTOS` available in tests via `env`.

The React Router scaffold, Tailwind, coss ui and `maplibre-gl` are already installed. Do not re-scaffold.

- [ ] **Step 1: Install the remaining dependencies**

```bash
npm i arctic exifr
npm i -D vitest@^4.1.0 @cloudflare/vitest-plugin
```

- [ ] **Step 2: Replace `wrangler.jsonc`**

```jsonc
{
	"$schema": "node_modules/wrangler/config-schema.json",
	"name": "geobenching",
	"main": "./workers/app.ts",
	"compatibility_date": "2026-11-18",
	"compatibility_flags": ["nodejs_compat"],
	"observability": { "enabled": true },
	"upload_source_maps": true,
	"d1_databases": [
		{
			"binding": "DB",
			"database_name": "geobenching",
			"database_id": "00000000-0000-0000-0000-000000000000",
			"migrations_dir": "migrations"
		}
	],
	"r2_buckets": [{ "binding": "PHOTOS", "bucket_name": "geobenching-photos" }],
	"ai": { "binding": "AI" }
}
```

The all-zero `database_id` works for local development. Task 12 replaces it with the real id. This removes the scaffold's sample `VALUE_FROM_CLOUDFLARE` variable; nothing uses it.

Run: `npm run cf-typegen`
Expected: `worker-configuration.d.ts` is regenerated and its `Env` now has `DB`, `PHOTOS` and `AI`. The file is git-ignored and is regenerated on `npm install`.

- [ ] **Step 3: Write the migration `migrations/0001_init.sql`**

```sql
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  google_sub    TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user',
  banned        INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

CREATE TABLE sessions (
  id_hash     TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);

CREATE TABLE benches (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lat                REAL NOT NULL,
  lng                REAL NOT NULL,
  note               TEXT,
  photo_key          TEXT NOT NULL UNIQUE,
  status             TEXT NOT NULL,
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

- [ ] **Step 4: Write shared types `app/.server/types.ts`**

```ts
export type Role = 'user' | 'admin';

export interface User {
	id: string;
	displayName: string;
	role: Role;
	banned: boolean;
}

export type BenchStatus = 'pending' | 'published' | 'rejected';
export type PhotoSize = 'main' | 'thumb';

export interface Bench {
	id: string;
	userId: string;
	lat: number;
	lng: number;
	note: string | null;
	photoKey: string;
	status: BenchStatus;
	moderationReason: string | null;
	createdAt: number;
}

export interface Verdict {
	isBench: boolean;
	unsafe: boolean;
	hasPeopleOrPlates: boolean;
}

export interface Moderator {
	moderate(jpeg: Uint8Array): Promise<Verdict>;
}
```

- [ ] **Step 5: Write the test config**

`vitest.config.ts` (Vitest prefers this file over `vite.config.ts`, so the tests do not load the React Router plugin):

```ts
import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		cloudflareTest(async () => {
			const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'));
			return {
				miniflare: {
					compatibilityDate: '2026-11-18',
					compatibilityFlags: ['nodejs_compat'],
					d1Databases: ['DB'],
					r2Buckets: ['PHOTOS'],
					bindings: { TEST_MIGRATIONS: migrations }
				}
			};
		})
	],
	test: {
		include: ['test/**/*.test.ts'],
		setupFiles: ['./test/apply-migrations.ts']
	}
});
```

`test/apply-migrations.ts`:

```ts
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
```

`test/env.d.ts`:

```ts
declare module 'cloudflare:workers' {
	interface ProvidedEnv {
		DB: D1Database;
		PHOTOS: R2Bucket;
		TEST_MIGRATIONS: Parameters<typeof import('cloudflare:test').applyD1Migrations>[1];
	}
}
```

`test/tsconfig.json`:

```json
{
	"extends": "../tsconfig.json",
	"compilerOptions": {
		"target": "ES2022",
		"module": "ES2022",
		"moduleResolution": "bundler",
		"lib": ["ES2022"],
		"types": ["@cloudflare/vitest-plugin/types"]
	},
	"include": ["./**/*.ts", "../worker-configuration.d.ts"]
}
```

If the plugin complains that no entry point is set, add `main: './test/empty-worker.ts'` beside `miniflare` and create that file containing `export default { fetch: () => new Response('ok') };`. The inline option names (`d1Databases`, `r2Buckets`) are Miniflare `WorkerOptions`; if one is rejected, check https://developers.cloudflare.com/workers/testing/vitest-integration/configuration/. If TypeScript reports that `env.DB` or `env.TEST_MIGRATIONS` is declared twice or not at all, the generated `worker-configuration.d.ts` already types `env`; keep only `TEST_MIGRATIONS` in `test/env.d.ts`, declared on whichever interface the generated file uses for `env`.

- [ ] **Step 6: Write test helpers `test/helpers.ts`**

```ts
import { env } from 'cloudflare:workers';
import type { Role, User } from '../app/.server/types';

export async function makeUser(
	overrides: Partial<{ role: Role; banned: boolean; displayName: string }> = {}
): Promise<User> {
	const user: User = {
		id: crypto.randomUUID(),
		displayName: overrides.displayName ?? 'Tester',
		role: overrides.role ?? 'user',
		banned: overrides.banned ?? false
	};
	await env.DB.prepare(
		'INSERT INTO users (id, google_sub, display_name, role, banned, created_at) VALUES (?, ?, ?, ?, ?, ?)'
	)
		.bind(user.id, `sub-${user.id}`, user.displayName, user.role, user.banned ? 1 : 0, Date.now())
		.run();
	return user;
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** Builds a structurally valid JPEG. The pixel data is nonsense; only the structure matters. */
export function buildJpeg(
	opts: {
		width?: number;
		height?: number;
		exif?: boolean;
		comment?: boolean;
		trailing?: number[];
		pad?: number;
	} = {}
): Uint8Array {
	const seg = (marker: number, payload: number[]) => [
		0xff,
		marker,
		((payload.length + 2) >> 8) & 0xff,
		(payload.length + 2) & 0xff,
		...payload
	];
	const w = opts.width ?? 800;
	const h = opts.height ?? 600;
	const head = [
		0xff, 0xd8,
		...seg(0xe0, [...ascii('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
		...(opts.exif ? seg(0xe1, ascii('Exif\0\0GPS:51.5,-0.1')) : []),
		...(opts.comment ? seg(0xfe, ascii('secret-comment')) : []),
		...seg(0xdb, new Array(65).fill(1)),
		...seg(0xc0, [8, h >> 8, h & 0xff, w >> 8, w & 0xff, 1, 1, 0x11, 0]),
		...seg(0xc4, new Array(20).fill(0)),
		...seg(0xda, [1, 1, 0, 0, 63, 0]),
		0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56
	];
	const tail = [0xff, 0xd9, ...(opts.trailing ?? [])];
	const out = new Uint8Array(head.length + (opts.pad ?? 0) + tail.length);
	out.set(head, 0);
	out.fill(0x55, head.length, head.length + (opts.pad ?? 0));
	out.set(tail, head.length + (opts.pad ?? 0));
	return out;
}
```

- [ ] **Step 7: Write a schema smoke test `test/schema.test.ts`**

```ts
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { makeUser } from './helpers';

it('has the migrated tables and enforces foreign keys', async () => {
	const tables = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>();
	const names = tables.results.map((r) => r.name);
	expect(names).toEqual(expect.arrayContaining(['users', 'sessions', 'benches', 'reports']));

	const user = await makeUser();
	await env.DB.prepare('INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, ?, ?)')
		.bind(`h-${user.id}`, user.id, 1)
		.run();
	await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
	const left = await env.DB.prepare('SELECT 1 FROM sessions WHERE user_id = ?').bind(user.id).first();
	expect(left).toBeNull();
});
```

- [ ] **Step 8: Add scripts**

In `package.json` `scripts`, add:

```json
"test": "vitest run",
"db:local": "wrangler d1 migrations apply geobenching --local"
```

`.gitignore` already covers `.wrangler` and `.dev.vars*`.

- [ ] **Step 9: Run the tests, the type check and the build**

Run: `npm test`
Expected: 1 test passes.

Run: `npm run typecheck`
Expected: no errors.

Run: `npm run build`
Expected: the build succeeds.

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "chore: add Cloudflare bindings, schema and Workers test harness"
```

---

### Task 2: JPEG sanitiser

**Files:**
- Create: `app/.server/jpeg.ts`
- Test: `test/jpeg.test.ts`

**Interfaces:**
- Consumes: `buildJpeg` from `test/helpers.ts`.
- Produces:
  ```ts
  type SanitiseResult =
    | { ok: true; bytes: Uint8Array; width: number; height: number }
    | { ok: false; error: string };
  function sanitiseJpeg(input: Uint8Array, maxDimension: number): SanitiseResult;
  ```

- [ ] **Step 1: Write the failing tests `test/jpeg.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { sanitiseJpeg } from '../app/.server/jpeg';
import { buildJpeg } from './helpers';

const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

describe('sanitiseJpeg', () => {
	it('accepts a valid JPEG and reports its dimensions', () => {
		const result = sanitiseJpeg(buildJpeg({ width: 800, height: 600 }), 1600);
		expect(result).toMatchObject({ ok: true, width: 800, height: 600 });
	});

	it('strips EXIF, JFIF and comment segments', () => {
		const result = sanitiseJpeg(buildJpeg({ exif: true, comment: true }), 1600);
		if (!result.ok) throw new Error(result.error);
		const out = text(result.bytes);
		expect(out).not.toContain('Exif');
		expect(out).not.toContain('GPS');
		expect(out).not.toContain('JFIF');
		expect(out).not.toContain('secret-comment');
	});

	it('keeps the image data byte for byte', () => {
		const plain = sanitiseJpeg(buildJpeg(), 1600);
		const withMeta = sanitiseJpeg(buildJpeg({ exif: true, comment: true }), 1600);
		if (!plain.ok || !withMeta.ok) throw new Error('expected ok');
		expect(withMeta.bytes).toEqual(plain.bytes);
		expect(plain.bytes[0]).toBe(0xff);
		expect(plain.bytes[1]).toBe(0xd8);
		expect(plain.bytes.at(-2)).toBe(0xff);
		expect(plain.bytes.at(-1)).toBe(0xd9);
	});

	it('rejects a PNG', () => {
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
		expect(sanitiseJpeg(png, 1600)).toEqual({ ok: false, error: 'Not a JPEG file' });
	});

	it('rejects a truncated file', () => {
		const jpeg = buildJpeg();
		expect(sanitiseJpeg(jpeg.slice(0, jpeg.length - 5), 1600).ok).toBe(false);
	});

	it('rejects data after the end-of-image marker', () => {
		const result = sanitiseJpeg(buildJpeg({ trailing: [0x3c, 0x73, 0x63, 0x72] }), 1600);
		expect(result).toEqual({ ok: false, error: 'Unexpected data after end of image' });
	});

	it('rejects dimensions above the limit', () => {
		const result = sanitiseJpeg(buildJpeg({ width: 5000, height: 600 }), 1600);
		expect(result).toEqual({ ok: false, error: 'Image dimensions out of range' });
	});

	it('rejects an empty input', () => {
		expect(sanitiseJpeg(new Uint8Array(), 1600).ok).toBe(false);
	});
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/jpeg.test.ts`
Expected: FAIL, cannot resolve `../app/.server/jpeg`.

- [ ] **Step 3: Implement `app/.server/jpeg.ts`**

```ts
export type SanitiseResult =
	| { ok: true; bytes: Uint8Array; width: number; height: number }
	| { ok: false; error: string };

const fail = (error: string): SanitiseResult => ({ ok: false, error });

/**
 * Validates JPEG structure and removes every APPn and COM segment (EXIF, XMP, ICC, JFIF, comments).
 * Never decodes pixels: it walks segment headers and uses native indexOf over scan data,
 * which keeps it inside the Workers free-plan CPU budget.
 */
export function sanitiseJpeg(input: Uint8Array, maxDimension: number): SanitiseResult {
	if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) return fail('Not a JPEG file');

	const keep: Array<[number, number]> = [[0, 2]];
	let pos = 2;
	let width = 0;
	let height = 0;
	let sawFrame = false;
	let sawScan = false;

	for (;;) {
		if (pos + 2 > input.length) return fail('Truncated JPEG');
		if (input[pos] !== 0xff) return fail('Corrupt JPEG structure');
		const marker = input[pos + 1];

		if (marker === 0xff) {
			pos += 1; // fill byte
			continue;
		}
		if (marker === 0xd9) {
			if (pos + 2 !== input.length) return fail('Unexpected data after end of image');
			keep.push([pos, pos + 2]);
			break;
		}
		if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
			return fail('Corrupt JPEG structure');
		}

		if (pos + 4 > input.length) return fail('Truncated JPEG');
		const length = (input[pos + 2] << 8) | input[pos + 3];
		const end = pos + 2 + length;
		if (length < 2 || end > input.length) return fail('Truncated JPEG');

		const isMetadata = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
		const isFrame =
			marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

		if (isFrame) {
			if (length < 8) return fail('Corrupt JPEG structure');
			height = (input[pos + 5] << 8) | input[pos + 6];
			width = (input[pos + 7] << 8) | input[pos + 8];
			if (!width || !height || width > maxDimension || height > maxDimension) {
				return fail('Image dimensions out of range');
			}
			sawFrame = true;
		}

		if (marker === 0xda) {
			if (!sawFrame) return fail('Corrupt JPEG structure');
			sawScan = true;
			let p = end;
			for (;;) {
				const i = input.indexOf(0xff, p);
				if (i === -1 || i + 1 >= input.length) return fail('Truncated JPEG');
				const next = input[i + 1];
				if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
					p = i + 2; // stuffed byte or restart marker: still scan data
				} else if (next === 0xff) {
					p = i + 1;
				} else {
					p = i;
					break;
				}
			}
			keep.push([pos, p]);
			pos = p;
			continue;
		}

		if (!isMetadata) keep.push([pos, end]);
		pos = end;
	}

	if (!sawScan) return fail('JPEG has no image data');

	const total = keep.reduce((n, [a, b]) => n + (b - a), 0);
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const [a, b] of keep) {
		bytes.set(input.subarray(a, b), offset);
		offset += b - a;
	}
	return { ok: true, bytes, width, height };
}
```

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run test/jpeg.test.ts`
Expected: 8 tests pass.

- [ ] **Step 5: Commit**

```bash
git add app/.server/jpeg.ts test/jpeg.test.ts
git commit -m "feat: add JPEG sanitiser that validates structure and strips metadata"
```

---

### Task 3: Sessions, users and Google sign-in

**Files:**
- Create: `app/.server/auth/session.ts`, `app/.server/auth/users.ts`, `app/.server/auth/google.ts`, `app/.server/auth/cookies.ts`, `app/.server/context.ts`, `app/.server/guard.ts`, `app/entry.server.tsx`, `app/lib/session.ts`, `app/routes/auth.google.ts`, `app/routes/auth.google.callback.ts`, `app/routes/auth.logout.ts`
- Modify: `app/root.tsx`, `app/routes.ts`, `app/components/app-header.tsx`, `app/routes/home.tsx`, `app/routes/me.tsx`
- Delete: `app/mock/session.tsx`
- Test: `test/session.test.ts`, `test/users.test.ts`

**Interfaces:**
- Consumes: `User` type; `makeUser`.
- Produces:
  ```ts
  // session.ts
  const SESSION_COOKIE = 'session';
  const SESSION_MS = 30 * 86_400_000;
  function createSession(db: D1Database, userId: string, now?: number): Promise<{ token: string; expiresAt: number }>;
  function validateSession(db: D1Database, token: string, now?: number): Promise<User | null>;
  function invalidateSession(db: D1Database, token: string): Promise<void>;
  // users.ts
  function upsertGoogleUser(db: D1Database, googleSub: string, defaultName: string, now?: number): Promise<{ user: User; created: boolean }>;
  function setDisplayName(db: D1Database, userId: string, name: string): Promise<{ ok: true } | { ok: false; error: string }>;
  // cookies.ts (react-router Cookie objects: parse(header) and serialize(value, options))
  const sessionCookie: Cookie; const oauthStateCookie: Cookie; const oauthVerifierCookie: Cookie;
  // context.ts
  const userContext: RouterContext<User | null>; const nonceContext: RouterContext<string>;
  // guard.ts  (Context is Pick<RouterContextProvider, 'get'>, the `context` argument of a loader or action)
  function bindings(): AppEnv;                           // Env plus GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, FAKE_MODERATION?
  function currentUser(context: Context): User | null;
  function requireSignedIn(context: Context): User;      // for pages: redirects to /auth/google; allows banned users
  function requireUser(context: Context): User;          // throws a JSON Response: 401, or 403 if banned
  function requireAdmin(context: Context): User;         // throws 401 or 403
  function requireSameOrigin(request: Request): void;    // throws 403
  // app/lib/session.ts
  function useUser(): { displayName: string; role: Role } | null;
  ```
- The root middleware sets `userContext` on every request, including resource routes.

- [ ] **Step 1: Write failing tests**

`test/session.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { SESSION_MS, createSession, invalidateSession, validateSession } from '../app/.server/auth/session';
import { makeUser } from './helpers';

describe('sessions', () => {
	it('creates a session that validates to the user', async () => {
		const user = await makeUser({ displayName: 'Ada' });
		const { token, expiresAt } = await createSession(env.DB, user.id, 1000);
		expect(expiresAt).toBe(1000 + SESSION_MS);
		expect(await validateSession(env.DB, token, 2000)).toEqual(user);
	});

	it('stores only a hash of the token', async () => {
		const user = await makeUser();
		const { token } = await createSession(env.DB, user.id);
		const row = await env.DB.prepare('SELECT id_hash FROM sessions WHERE user_id = ?').bind(user.id).first<{ id_hash: string }>();
		expect(row!.id_hash).not.toBe(token);
		expect(row!.id_hash).toMatch(/^[0-9a-f]{64}$/);
	});

	it('rejects an expired session and deletes it', async () => {
		const user = await makeUser();
		const { token } = await createSession(env.DB, user.id, 1000);
		expect(await validateSession(env.DB, token, 1000 + SESSION_MS + 1)).toBeNull();
		const row = await env.DB.prepare('SELECT 1 FROM sessions WHERE user_id = ?').bind(user.id).first();
		expect(row).toBeNull();
	});

	it('rejects an unknown token', async () => {
		expect(await validateSession(env.DB, 'nope')).toBeNull();
	});

	it('invalidates a session', async () => {
		const user = await makeUser();
		const { token } = await createSession(env.DB, user.id);
		await invalidateSession(env.DB, token);
		expect(await validateSession(env.DB, token)).toBeNull();
	});
});
```

`test/users.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { setDisplayName, upsertGoogleUser } from '../app/.server/auth/users';

describe('users', () => {
	it('creates a user on first sign-in and reuses it afterwards', async () => {
		const sub = `g-${crypto.randomUUID()}`;
		const first = await upsertGoogleUser(env.DB, sub, 'Grace');
		expect(first.created).toBe(true);
		expect(first.user).toMatchObject({ displayName: 'Grace', role: 'user', banned: false });

		const second = await upsertGoogleUser(env.DB, sub, 'Different Name');
		expect(second.created).toBe(false);
		expect(second.user).toEqual(first.user);
	});

	it('falls back to a default name when Google gives none', async () => {
		const { user } = await upsertGoogleUser(env.DB, `g-${crypto.randomUUID()}`, '   ');
		expect(user.displayName).toBe('Bencher');
	});

	it('validates display names', async () => {
		const { user } = await upsertGoogleUser(env.DB, `g-${crypto.randomUUID()}`, 'Old');
		expect(await setDisplayName(env.DB, user.id, '  New Name  ')).toEqual({ ok: true });
		const row = await env.DB.prepare('SELECT display_name FROM users WHERE id = ?').bind(user.id).first<{ display_name: string }>();
		expect(row!.display_name).toBe('New Name');
		expect((await setDisplayName(env.DB, user.id, '')).ok).toBe(false);
		expect((await setDisplayName(env.DB, user.id, 'x'.repeat(41))).ok).toBe(false);
	});
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/session.test.ts test/users.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `app/.server/auth/session.ts`**

```ts
import type { Role, User } from '../types';

export const SESSION_COOKIE = 'session';
export const SESSION_MS = 30 * 86_400_000;

function generateToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function hashToken(token: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createSession(
	db: D1Database,
	userId: string,
	now: number = Date.now()
): Promise<{ token: string; expiresAt: number }> {
	const token = generateToken();
	const expiresAt = now + SESSION_MS;
	await db
		.prepare('INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, ?, ?)')
		.bind(await hashToken(token), userId, expiresAt)
		.run();
	return { token, expiresAt };
}

export async function validateSession(
	db: D1Database,
	token: string,
	now: number = Date.now()
): Promise<User | null> {
	const idHash = await hashToken(token);
	const row = await db
		.prepare(
			`SELECT u.id, u.display_name, u.role, u.banned, s.expires_at
			 FROM sessions s JOIN users u ON u.id = s.user_id
			 WHERE s.id_hash = ?`
		)
		.bind(idHash)
		.first<{ id: string; display_name: string; role: Role; banned: number; expires_at: number }>();
	if (!row) return null;
	if (row.expires_at <= now) {
		await db.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(idHash).run();
		return null;
	}
	return { id: row.id, displayName: row.display_name, role: row.role, banned: row.banned === 1 };
}

export async function invalidateSession(db: D1Database, token: string): Promise<void> {
	await db.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(await hashToken(token)).run();
}
```

- [ ] **Step 4: Implement `app/.server/auth/users.ts`**

```ts
import type { Role, User } from '../types';

type Row = { id: string; display_name: string; role: Role; banned: number };
const toUser = (r: Row): User => ({ id: r.id, displayName: r.display_name, role: r.role, banned: r.banned === 1 });

export async function upsertGoogleUser(
	db: D1Database,
	googleSub: string,
	defaultName: string,
	now: number = Date.now()
): Promise<{ user: User; created: boolean }> {
	const select = 'SELECT id, display_name, role, banned FROM users WHERE google_sub = ?';
	const existing = await db.prepare(select).bind(googleSub).first<Row>();
	if (existing) return { user: toUser(existing), created: false };

	const name = defaultName.trim().slice(0, 40) || 'Bencher';
	await db
		.prepare('INSERT INTO users (id, google_sub, display_name, created_at) VALUES (?, ?, ?, ?)')
		.bind(crypto.randomUUID(), googleSub, name, now)
		.run();
	const created = await db.prepare(select).bind(googleSub).first<Row>();
	return { user: toUser(created!), created: true };
}

export async function setDisplayName(
	db: D1Database,
	userId: string,
	name: string
): Promise<{ ok: true } | { ok: false; error: string }> {
	const trimmed = name.trim();
	if (trimmed.length < 1 || trimmed.length > 40) {
		return { ok: false, error: 'Display name must be between 1 and 40 characters.' };
	}
	await db.prepare('UPDATE users SET display_name = ? WHERE id = ?').bind(trimmed, userId).run();
	return { ok: true };
}
```

- [ ] **Step 5: Run to verify pass**

Run: `npx vitest run test/session.test.ts test/users.test.ts`
Expected: 8 tests pass.

- [ ] **Step 6: Implement the context, cookies and guard**

`app/.server/context.ts`:

```ts
import { createContext } from 'react-router';
import type { User } from './types';

export const userContext = createContext<User | null>(null);
export const nonceContext = createContext<string>('');
```

`app/.server/auth/cookies.ts`:

```ts
import { createCookie } from 'react-router';
import { SESSION_COOKIE } from './session';

const base = { path: '/', httpOnly: true, secure: true, sameSite: 'lax' } as const;
const TEN_MINUTES = 600;

export const sessionCookie = createCookie(SESSION_COOKIE, base);
export const oauthStateCookie = createCookie('oauth_state', { ...base, maxAge: TEN_MINUTES });
export const oauthVerifierCookie = createCookie('oauth_verifier', { ...base, maxAge: TEN_MINUTES });

/** A Set-Cookie value that removes the cookie. */
export const clear = (cookie: ReturnType<typeof createCookie>) => cookie.serialize('', { maxAge: 0 });
```

`app/.server/guard.ts`:

```ts
import { env } from 'cloudflare:workers';
import { redirect, type RouterContextProvider } from 'react-router';
import { userContext } from './context';
import type { User } from './types';

export type AppEnv = Env & {
	GOOGLE_CLIENT_ID: string;
	GOOGLE_CLIENT_SECRET: string;
	FAKE_MODERATION?: string;
};

type Context = Pick<RouterContextProvider, 'get'>;

const deny = (status: number, message: string) => Response.json({ message }, { status });

export function bindings(): AppEnv {
	return env as AppEnv;
}

export function currentUser(context: Context): User | null {
	return context.get(userContext);
}

/** For pages. Sends signed-out visitors to Google. Banned users are let through so they can delete their account. */
export function requireSignedIn(context: Context): User {
	const user = currentUser(context);
	if (!user) throw redirect('/auth/google');
	return user;
}

export function requireUser(context: Context): User {
	const user = currentUser(context);
	if (!user) throw deny(401, 'Please sign in.');
	if (user.banned) throw deny(403, 'This account has been suspended.');
	return user;
}

export function requireAdmin(context: Context): User {
	const user = requireUser(context);
	if (user.role !== 'admin') throw deny(403, 'Admins only.');
	return user;
}

export function requireSameOrigin(request: Request): void {
	if (request.headers.get('origin') !== new URL(request.url).origin) {
		throw deny(403, 'Cross-site request blocked.');
	}
}
```

- [ ] **Step 7: Add the middleware, root loader and `useUser`**

In `app/root.tsx`, add these imports and exports (keep `links` and `ErrorBoundary`):

```tsx
import { useRouteLoaderData } from "react-router";
import { sessionCookie } from "./.server/auth/cookies";
import { validateSession } from "./.server/auth/session";
import { nonceContext, userContext } from "./.server/context";
import { bindings } from "./.server/guard";

export const middleware: Route.MiddlewareFunction[] = [
  async ({ request, context }, next) => {
    const token = await sessionCookie.parse(request.headers.get("Cookie"));
    const user = typeof token === "string" && token ? await validateSession(bindings().DB, token) : null;
    context.set(userContext, user);
    context.set(nonceContext, crypto.randomUUID().replaceAll("-", ""));

    const response = await next();
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    return response;
  },
];

export function loader({ context }: Route.LoaderArgs) {
  const user = context.get(userContext);
  return {
    user: user ? { displayName: user.displayName, role: user.role } : null,
    nonce: context.get(nonceContext),
  };
}
```

In `Layout`, read the nonce and pass it to the two script components:

```tsx
export function Layout({ children }: { children: React.ReactNode }) {
  const nonce = useRouteLoaderData<typeof loader>("root")?.nonce;
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration nonce={nonce} />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
}
```

Replace `App` (the mock session provider goes away):

```tsx
export default function App() {
  return <Outlet />;
}
```

In `ErrorBoundary`, show the guard's message when there is one. Replace the `isRouteErrorResponse` branch with:

```tsx
  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "Error";
    const fromGuard = (error.data as { message?: string } | null)?.message;
    details = error.status === 404 ? "The requested page could not be found." : fromGuard || error.statusText || details;
  }
```

`app/lib/session.ts`:

```ts
import { useRouteLoaderData } from "react-router";
import type { loader } from "~/root";

/** The signed-in user, or null. Only public fields: display name and role. */
export function useUser() {
  return useRouteLoaderData<typeof loader>("root")?.user ?? null;
}
```

If setting a header in the middleware throws "immutable headers" for some response, wrap it: `const out = new Response(response.body, response);` and set the headers on `out`.

- [ ] **Step 8: Implement the OAuth routes**

`app/.server/auth/google.ts`:

```ts
import { Google } from 'arctic';

export function googleClient(clientId: string, clientSecret: string, origin: string): Google {
	return new Google(clientId, clientSecret, `${origin}/auth/google/callback`);
}
```

`app/routes/auth.google.ts`:

```ts
import { generateCodeVerifier, generateState } from "arctic";
import { redirect } from "react-router";
import { oauthStateCookie, oauthVerifierCookie } from "~/.server/auth/cookies";
import { googleClient } from "~/.server/auth/google";
import { bindings } from "~/.server/guard";
import type { Route } from "./+types/auth.google";

export async function loader({ request }: Route.LoaderArgs) {
  const env = bindings();
  const state = generateState();
  const verifier = generateCodeVerifier();
  const url = googleClient(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, new URL(request.url).origin).createAuthorizationURL(
    state,
    verifier,
    ["openid", "profile"],
  );
  const headers = new Headers();
  headers.append("Set-Cookie", await oauthStateCookie.serialize(state));
  headers.append("Set-Cookie", await oauthVerifierCookie.serialize(verifier));
  return redirect(url.toString(), { headers });
}
```

`app/routes/auth.google.callback.ts`:

```ts
import { decodeIdToken } from "arctic";
import { redirect } from "react-router";
import { clear, oauthStateCookie, oauthVerifierCookie, sessionCookie } from "~/.server/auth/cookies";
import { googleClient } from "~/.server/auth/google";
import { createSession } from "~/.server/auth/session";
import { upsertGoogleUser } from "~/.server/auth/users";
import { bindings } from "~/.server/guard";
import type { Route } from "./+types/auth.google.callback";

const failed = () => new Response("Sign-in failed. Please try again.", { status: 400 });

export async function loader({ request }: Route.LoaderArgs) {
  const env = bindings();
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieHeader = request.headers.get("Cookie");
  const storedState = await oauthStateCookie.parse(cookieHeader);
  const verifier = await oauthVerifierCookie.parse(cookieHeader);
  if (!code || !state || typeof storedState !== "string" || typeof verifier !== "string" || state !== storedState) {
    throw failed();
  }

  let claims: { sub: string; given_name?: string };
  try {
    const tokens = await googleClient(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, url.origin).validateAuthorizationCode(code, verifier);
    claims = decodeIdToken(tokens.idToken()) as { sub: string; given_name?: string };
  } catch {
    throw failed();
  }

  const { user, created } = await upsertGoogleUser(env.DB, claims.sub, claims.given_name ?? "");
  const { token, expiresAt } = await createSession(env.DB, user.id);
  const headers = new Headers();
  headers.append("Set-Cookie", await sessionCookie.serialize(token, { expires: new Date(expiresAt) }));
  headers.append("Set-Cookie", await clear(oauthStateCookie));
  headers.append("Set-Cookie", await clear(oauthVerifierCookie));
  return redirect(created ? "/me?welcome=1" : "/", { headers });
}
```

`app/routes/auth.logout.ts`:

```ts
import { redirect } from "react-router";
import { clear, sessionCookie } from "~/.server/auth/cookies";
import { invalidateSession } from "~/.server/auth/session";
import { bindings, requireSameOrigin } from "~/.server/guard";
import type { Route } from "./+types/auth.logout";

export async function action({ request }: Route.ActionArgs) {
  requireSameOrigin(request);
  const token = await sessionCookie.parse(request.headers.get("Cookie"));
  if (typeof token === "string" && token) await invalidateSession(bindings().DB, token);
  return redirect("/", { headers: { "Set-Cookie": await clear(sessionCookie) } });
}
```

Register them in `app/routes.ts`:

```ts
export default [
  index("routes/home.tsx"),
  route("add", "routes/add.tsx"),
  route("me", "routes/me.tsx"),
  route("admin", "routes/admin.tsx"),
  route("auth/google", "routes/auth.google.ts"),
  route("auth/google/callback", "routes/auth.google.callback.ts"),
  route("auth/logout", "routes/auth.logout.ts"),
] satisfies RouteConfig;
```

- [ ] **Step 9: Point the existing screens at the real session**

In `app/components/app-header.tsx`, replace the `useMockSession` import with `import { useFetcher } from "react-router";` (merge with the existing `react-router` import) and `import { useUser } from "~/lib/session";`, then replace `UserMenu` with:

```tsx
function UserMenu() {
  const user = useUser();
  const signOut = useFetcher();

  if (!user) {
    return (
      <Button size="sm" render={<a href="/auth/google" />}>
        Sign in with Google
      </Button>
    );
  }

  return (
    <Menu>
      <MenuTrigger
        aria-label="Account menu"
        className="cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <Avatar>
          <AvatarFallback className="bg-primary/10 font-semibold text-primary">{user.displayName.slice(0, 1).toUpperCase()}</AvatarFallback>
        </Avatar>
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-48">
        <MenuItem render={<Link to="/me" />}>
          <UserIcon />
          My benches
        </MenuItem>
        {user.role === "admin" && (
          <MenuItem render={<Link to="/admin" />}>
            <ShieldCheckIcon />
            Review queue
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem onClick={() => signOut.submit(null, { method: "post", action: "/auth/logout" })}>
          <LogOutIcon />
          Sign out
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
```

In `app/routes/home.tsx`: replace the `useMockSession` import with `import { useUser } from "~/lib/session";`, replace `const { signedIn, setSignedIn } = useMockSession();` with `const signedIn = useUser() !== null;`, and change the signed-out button to a full page load:

```tsx
          <Button size="xl" className="pointer-events-auto h-13 rounded-full px-6 shadow-lg" render={<a href="/auth/google" />}>
            <CameraIcon />
            Sign in to add a bench
          </Button>
```

In `app/routes/me.tsx` (a stopgap; Task 11 rewrites this page): replace the `useMockSession` import with `import { useUser } from "~/lib/session";` and replace `const { displayName, setDisplayName, setSignedIn } = useMockSession();` with:

```tsx
  const displayName = useUser()?.displayName ?? "";
  const setDisplayName = (_name: string) => {};
  const setSignedIn = (_value: boolean) => {};
```

Delete `app/mock/session.tsx`.

Run: `npx react-router typegen && npm run typecheck`
Expected: no errors, and `grep -r useMockSession app` finds nothing.

- [ ] **Step 10: Add the Content Security Policy**

Run: `npx react-router reveal entry.server`
Expected: `app/entry.server.tsx` is created with the framework's default `handleRequest`.

Make four changes to it, leaving the rest as generated:

1. Import the nonce context and define the policy above `handleRequest`:

   ```tsx
   import type { RouterContextProvider } from "react-router";
   import { nonceContext } from "./.server/context";

   const TILES = "https://tiles.openfreemap.org";

   function contentSecurityPolicy(nonce: string): string {
     return [
       "default-src 'self'",
       `script-src 'self' 'nonce-${nonce}'`,
       "style-src 'self' 'unsafe-inline'",
       `img-src 'self' data: blob: ${TILES}`,
       `connect-src 'self' ${TILES}`,
       "worker-src 'self' blob:",
       "frame-ancestors 'none'",
       "base-uri 'self'",
       "form-action 'self'",
     ].join("; ");
   }
   ```

2. Type the last parameter of `handleRequest` as `RouterContextProvider` (name it `loadContext`) and read the nonce at the top of the function: `const nonce = loadContext.get(nonceContext);`
3. Pass the nonce to both renderers: `<ServerRouter context={routerContext} url={request.url} nonce={nonce} />` and add `nonce` to the options object given to `renderToReadableStream`.
4. Just before the response is returned, set the header in production only (Vite's dev server injects inline scripts that have no nonce):

   ```tsx
   if (import.meta.env.PROD) {
     responseHeaders.set("Content-Security-Policy", contentSecurityPolicy(nonce));
   }
   ```

`style-src 'unsafe-inline'` is needed because MapLibre and Base UI set inline styles.

Run: `npm run preview`, open the printed URL, and open the browser console.
Expected: the map page renders and works (the drawer opens when a marker is clicked), the response for `/` carries a `Content-Security-Policy` header, and the console shows no Content Security Policy errors. If hydration scripts are blocked, a script tag is missing the nonce: check that `Scripts`, `ScrollRestoration`, `ServerRouter` and `renderToReadableStream` all receive it.

- [ ] **Step 11: Manual check of sign-in (needs the user)**

Ask the user to create a Google OAuth client (Google Cloud Console, APIs and Services, Credentials, OAuth client ID, type "Web application") with the authorised redirect URI `http://localhost:5173/auth/google/callback`, then create `.dev.vars`:

```
GOOGLE_CLIENT_ID=<client id>
GOOGLE_CLIENT_SECRET=<client secret>
FAKE_MODERATION=1
```

Run: `npm run db:local` then `npm run dev`, open `http://localhost:5173`, and choose "Sign in with Google".
Expected: redirected to `/me?welcome=1`, where the display name field shows the Google first name. Back on `/`, the header shows the avatar with that initial, and the menu's "Sign out" returns the header to "Sign in with Google". The rest of `/me` still shows mock benches until Task 11.

If the user cannot do this now, continue and record the check as outstanding for Task 12.

- [ ] **Step 12: Commit**

```bash
git add -A
git commit -m "feat: add Google sign-in with hashed server-side sessions"
```

---

### Task 4: Bench repository and upload rate limit

**Files:**
- Create: `app/.server/benches.ts`, `app/.server/ratelimit.ts`
- Test: `test/benches.test.ts`, `test/ratelimit.test.ts`

**Interfaces:**
- Consumes: `Bench`, `BenchStatus`; `makeUser`.
- Produces:
  ```ts
  // benches.ts
  interface NewBench { id: string; userId: string; lat: number; lng: number; note: string | null; photoKey: string; now: number }
  interface Box { w: number; s: number; e: number; n: number }
  interface PublicBench { id: string; lat: number; lng: number; note: string | null; photoKey: string; displayName: string; added: string } // added is 'YYYY-MM'
  function insertBench(db: D1Database, bench: NewBench): Promise<void>;                 // status 'pending'
  function setBenchStatus(db: D1Database, id: string, status: BenchStatus, reason: string | null): Promise<void>;
  function getBench(db: D1Database, id: string): Promise<Bench | null>;
  function getBenchByPhotoKey(db: D1Database, photoKey: string): Promise<Bench | null>;
  function listPublishedInBox(db: D1Database, box: Box, limit?: number): Promise<PublicBench[]>; // default limit 2000
  function listByUser(db: D1Database, userId: string): Promise<Bench[]>;                // newest first
  function deleteBenchRow(db: D1Database, id: string): Promise<void>;
  // ratelimit.ts
  const UPLOADS_PER_DAY = 20;
  function checkUploadLimit(db: D1Database, userId: string, now: number): Promise<{ ok: true } | { ok: false; resetAt: number }>;
  ```

- [ ] **Step 1: Write failing tests**

`test/benches.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
	deleteBenchRow, getBench, getBenchByPhotoKey, insertBench, listByUser, listPublishedInBox, setBenchStatus
} from '../app/.server/benches';
import { makeUser } from './helpers';

async function add(userId: string, lat: number, lng: number, now = Date.UTC(2026, 10, 19)) {
	const id = crypto.randomUUID();
	await insertBench(env.DB, { id, userId, lat, lng, note: 'nice view', photoKey: crypto.randomUUID(), now });
	return id;
}

describe('bench repository', () => {
	it('inserts as pending and reads back', async () => {
		const user = await makeUser();
		const id = await add(user.id, 51.5, -0.1);
		const bench = await getBench(env.DB, id);
		expect(bench).toMatchObject({ id, userId: user.id, lat: 51.5, lng: -0.1, note: 'nice view', status: 'pending', moderationReason: null });
		expect(await getBenchByPhotoKey(env.DB, bench!.photoKey)).toEqual(bench);
	});

	it('returns null for unknown ids', async () => {
		expect(await getBench(env.DB, 'missing')).toBeNull();
		expect(await getBenchByPhotoKey(env.DB, 'missing')).toBeNull();
	});

	it('lists only published benches inside the box, with public fields only', async () => {
		const user = await makeUser({ displayName: 'Ada' });
		const inside = await add(user.id, 10.5, 20.5);
		const pending = await add(user.id, 10.6, 20.6);
		const outside = await add(user.id, 40, 20.5);
		await setBenchStatus(env.DB, inside, 'published', null);
		await setBenchStatus(env.DB, outside, 'published', null);

		const found = await listPublishedInBox(env.DB, { w: 20, s: 10, e: 21, n: 11 });
		const ids = found.map((b) => b.id);
		expect(ids).toContain(inside);
		expect(ids).not.toContain(pending);
		expect(ids).not.toContain(outside);

		const row = found.find((b) => b.id === inside)!;
		expect(row).toEqual({ id: inside, lat: 10.5, lng: 20.5, note: 'nice view', photoKey: expect.any(String), displayName: 'Ada', added: '2026-11' });
	});

	it('handles a box that crosses the antimeridian', async () => {
		const user = await makeUser();
		const east = await add(user.id, -17.5, 179.5);
		const west = await add(user.id, -17.5, -179.5);
		const far = await add(user.id, -17.5, 0);
		for (const id of [east, west, far]) await setBenchStatus(env.DB, id, 'published', null);
		const ids = (await listPublishedInBox(env.DB, { w: 179, s: -18, e: -179, n: -17 })).map((b) => b.id);
		expect(ids).toContain(east);
		expect(ids).toContain(west);
		expect(ids).not.toContain(far);
	});

	it('lists a user benches newest first and deletes rows', async () => {
		const user = await makeUser();
		const older = await add(user.id, 1, 1, 1000);
		const newer = await add(user.id, 1, 1, 2000);
		expect((await listByUser(env.DB, user.id)).map((b) => b.id)).toEqual([newer, older]);
		await deleteBenchRow(env.DB, older);
		expect(await getBench(env.DB, older)).toBeNull();
	});
});
```

`test/ratelimit.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { insertBench } from '../app/.server/benches';
import { UPLOADS_PER_DAY, checkUploadLimit } from '../app/.server/ratelimit';
import { makeUser } from './helpers';

const DAY = 86_400_000;

it('allows uploads below the limit and blocks at the limit until the oldest ages out', async () => {
	const user = await makeUser();
	const start = 1_000_000_000;
	for (let i = 0; i < UPLOADS_PER_DAY; i++) {
		expect(await checkUploadLimit(env.DB, user.id, start + i)).toEqual({ ok: true });
		await insertBench(env.DB, {
			id: crypto.randomUUID(), userId: user.id, lat: 0, lng: 0, note: null, photoKey: crypto.randomUUID(), now: start + i
		});
	}
	expect(await checkUploadLimit(env.DB, user.id, start + 100)).toEqual({ ok: false, resetAt: start + DAY });
	expect(await checkUploadLimit(env.DB, user.id, start + DAY)).toEqual({ ok: true });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/benches.test.ts test/ratelimit.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `app/.server/benches.ts`**

```ts
import type { Bench, BenchStatus } from './types';

export interface NewBench {
	id: string;
	userId: string;
	lat: number;
	lng: number;
	note: string | null;
	photoKey: string;
	now: number;
}

export interface Box { w: number; s: number; e: number; n: number }

export interface PublicBench {
	id: string;
	lat: number;
	lng: number;
	note: string | null;
	photoKey: string;
	displayName: string;
	added: string;
}

type Row = {
	id: string; user_id: string; lat: number; lng: number; note: string | null;
	photo_key: string; status: BenchStatus; moderation_reason: string | null; created_at: number;
};

const COLUMNS = 'id, user_id, lat, lng, note, photo_key, status, moderation_reason, created_at';

const toBench = (r: Row): Bench => ({
	id: r.id, userId: r.user_id, lat: r.lat, lng: r.lng, note: r.note, photoKey: r.photo_key,
	status: r.status, moderationReason: r.moderation_reason, createdAt: r.created_at
});

export async function insertBench(db: D1Database, b: NewBench): Promise<void> {
	await db
		.prepare(
			`INSERT INTO benches (id, user_id, lat, lng, note, photo_key, status, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
		)
		.bind(b.id, b.userId, b.lat, b.lng, b.note, b.photoKey, b.now)
		.run();
}

export async function setBenchStatus(db: D1Database, id: string, status: BenchStatus, reason: string | null): Promise<void> {
	await db.prepare('UPDATE benches SET status = ?, moderation_reason = ? WHERE id = ?').bind(status, reason, id).run();
}

export async function getBench(db: D1Database, id: string): Promise<Bench | null> {
	const row = await db.prepare(`SELECT ${COLUMNS} FROM benches WHERE id = ?`).bind(id).first<Row>();
	return row ? toBench(row) : null;
}

export async function getBenchByPhotoKey(db: D1Database, photoKey: string): Promise<Bench | null> {
	const row = await db.prepare(`SELECT ${COLUMNS} FROM benches WHERE photo_key = ?`).bind(photoKey).first<Row>();
	return row ? toBench(row) : null;
}

export async function listPublishedInBox(db: D1Database, box: Box, limit = 2000): Promise<PublicBench[]> {
	const lngClause = box.w <= box.e ? 'b.lng BETWEEN ?3 AND ?4' : '(b.lng >= ?3 OR b.lng <= ?4)';
	const { results } = await db
		.prepare(
			`SELECT b.id, b.lat, b.lng, b.note, b.photo_key, b.created_at, u.display_name
			 FROM benches b JOIN users u ON u.id = b.user_id
			 WHERE b.status = 'published' AND b.lat BETWEEN ?1 AND ?2 AND ${lngClause}
			 LIMIT ?5`
		)
		.bind(box.s, box.n, box.w, box.e, limit)
		.all<{ id: string; lat: number; lng: number; note: string | null; photo_key: string; created_at: number; display_name: string }>();
	return results.map((r) => ({
		id: r.id, lat: r.lat, lng: r.lng, note: r.note, photoKey: r.photo_key,
		displayName: r.display_name, added: new Date(r.created_at).toISOString().slice(0, 7)
	}));
}

export async function listByUser(db: D1Database, userId: string): Promise<Bench[]> {
	const { results } = await db
		.prepare(`SELECT ${COLUMNS} FROM benches WHERE user_id = ? ORDER BY created_at DESC`)
		.bind(userId)
		.all<Row>();
	return results.map(toBench);
}

export async function deleteBenchRow(db: D1Database, id: string): Promise<void> {
	await db.prepare('DELETE FROM benches WHERE id = ?').bind(id).run();
}
```

- [ ] **Step 4: Implement `app/.server/ratelimit.ts`**

```ts
export const UPLOADS_PER_DAY = 20;
const WINDOW_MS = 86_400_000;

export async function checkUploadLimit(
	db: D1Database,
	userId: string,
	now: number
): Promise<{ ok: true } | { ok: false; resetAt: number }> {
	const row = await db
		.prepare('SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM benches WHERE user_id = ? AND created_at > ?')
		.bind(userId, now - WINDOW_MS)
		.first<{ n: number; oldest: number | null }>();
	if (!row || row.n < UPLOADS_PER_DAY || row.oldest === null) return { ok: true };
	return { ok: false, resetAt: row.oldest + WINDOW_MS };
}
```

Known limitation, accepted at hobby scale: a user who deletes a bench frees a slot, because the limit counts bench rows.

- [ ] **Step 5: Run to verify pass**

Run: `npx vitest run test/benches.test.ts test/ratelimit.test.ts`
Expected: 6 tests pass.

- [ ] **Step 6: Commit**

```bash
git add app/.server/benches.ts app/.server/ratelimit.ts test/benches.test.ts test/ratelimit.test.ts
git commit -m "feat: add bench repository and per-user upload rate limit"
```

---

### Task 5: Photo store, verdict mapping and the upload service

**Files:**
- Create: `app/.server/photos.ts`, `app/.server/moderation/decide.ts`, `app/.server/moderation/fake.ts`, `app/.server/upload.ts`
- Test: `test/decide.test.ts`, `test/upload.test.ts`

**Interfaces:**
- Consumes: `sanitiseJpeg(input, maxDimension)`; `insertBench`, `setBenchStatus`, `getBench`; `checkUploadLimit`; types `User`, `Verdict`, `Moderator`, `BenchStatus`, `PhotoSize`.
- Produces:
  ```ts
  // photos.ts
  function photoObjectKey(photoKey: string, size: PhotoSize): string;   // `${photoKey}/${size}.jpg`
  function putPhoto(bucket: R2Bucket, photoKey: string, size: PhotoSize, bytes: Uint8Array): Promise<void>;
  function getPhoto(bucket: R2Bucket, photoKey: string, size: PhotoSize): Promise<R2ObjectBody | null>;
  function deletePhotos(bucket: R2Bucket, photoKey: string): Promise<void>;
  // moderation/decide.ts
  function decide(v: Verdict): { status: BenchStatus; reason: string | null };
  // moderation/fake.ts
  class FakeModerator implements Moderator { constructor(result: Verdict | Error); calls: number }
  const CLEAN: Verdict; // { isBench: true, unsafe: false, hasPeopleOrPlates: false }
  // upload.ts
  const LIMITS: { mainBytes: 1_500_000; thumbBytes: 150_000; mainEdge: 1600; thumbEdge: 400; noteChars: 280 };
  interface UploadDeps { db: D1Database; bucket: R2Bucket; moderator: Moderator; now?: () => number }
  interface UploadInput { main: Uint8Array; thumb: Uint8Array; lat: number; lng: number; note: string | null }
  type UploadResult =
    | { kind: 'created'; benchId: string; status: BenchStatus; message: string }
    | { kind: 'error'; httpStatus: 400 | 429 | 500; message: string; resetAt?: number };
  function createBench(deps: UploadDeps, user: User, input: UploadInput): Promise<UploadResult>;
  ```

- [ ] **Step 1: Write failing tests**

`test/decide.test.ts`:

```ts
import { expect, it } from 'vitest';
import { decide } from '../app/.server/moderation/decide';

it('rejects unsafe photos, whatever else is true', () => {
	expect(decide({ isBench: true, unsafe: true, hasPeopleOrPlates: false }).status).toBe('rejected');
	expect(decide({ isBench: false, unsafe: true, hasPeopleOrPlates: true }).status).toBe('rejected');
});

it('holds photos that are not benches or show people or plates', () => {
	expect(decide({ isBench: false, unsafe: false, hasPeopleOrPlates: false }).status).toBe('pending');
	expect(decide({ isBench: true, unsafe: false, hasPeopleOrPlates: true }).status).toBe('pending');
});

it('publishes clean bench photos with no reason', () => {
	expect(decide({ isBench: true, unsafe: false, hasPeopleOrPlates: false })).toEqual({ status: 'published', reason: null });
});

it('gives a reason whenever a photo is not published', () => {
	expect(decide({ isBench: false, unsafe: false, hasPeopleOrPlates: false }).reason).toBeTruthy();
	expect(decide({ isBench: true, unsafe: true, hasPeopleOrPlates: false }).reason).toBeTruthy();
});
```

`test/upload.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { getBench } from '../app/.server/benches';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { getPhoto } from '../app/.server/photos';
import { UPLOADS_PER_DAY } from '../app/.server/ratelimit';
import { createBench, type UploadInput } from '../app/.server/upload';
import { buildJpeg, makeUser } from './helpers';

const input = (over: Partial<UploadInput> = {}): UploadInput => ({
	main: buildJpeg({ width: 1600, height: 1200, exif: true }),
	thumb: buildJpeg({ width: 400, height: 300 }),
	lat: 51.5,
	lng: -0.1,
	note: '  Lovely spot  ',
	...over
});
const deps = (moderator = new FakeModerator(CLEAN)) => ({ db: env.DB, bucket: env.PHOTOS, moderator });

describe('createBench', () => {
	it('publishes a clean photo and stores sanitised images', async () => {
		const user = await makeUser();
		const result = await createBench(deps(), user, input());
		if (result.kind !== 'created') throw new Error(result.message);
		expect(result.status).toBe('published');

		const bench = (await getBench(env.DB, result.benchId))!;
		expect(bench).toMatchObject({ userId: user.id, status: 'published', note: 'Lovely spot', lat: 51.5, lng: -0.1 });
		const main = await getPhoto(env.PHOTOS, bench.photoKey, 'main');
		const stored = new TextDecoder('latin1').decode(await main!.arrayBuffer());
		expect(stored).not.toContain('Exif');
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'thumb')).not.toBeNull();
	});

	it('rejects an unsafe photo and deletes its files', async () => {
		const user = await makeUser();
		const result = await createBench(deps(new FakeModerator({ ...CLEAN, unsafe: true })), user, input());
		if (result.kind !== 'created') throw new Error(result.message);
		expect(result.status).toBe('rejected');
		const bench = (await getBench(env.DB, result.benchId))!;
		expect(bench.status).toBe('rejected');
		expect(bench.moderationReason).toBeTruthy();
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).toBeNull();
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'thumb')).toBeNull();
	});

	it('holds a photo that is not a bench', async () => {
		const user = await makeUser();
		const result = await createBench(deps(new FakeModerator({ ...CLEAN, isBench: false })), user, input());
		expect(result).toMatchObject({ kind: 'created', status: 'pending' });
	});

	it('holds the photo when moderation fails, and never publishes', async () => {
		const user = await makeUser();
		const result = await createBench(deps(new FakeModerator(new Error('AI down'))), user, input());
		if (result.kind !== 'created') throw new Error(result.message);
		expect(result.status).toBe('pending');
		expect((await getBench(env.DB, result.benchId))!.status).toBe('pending');
	});

	it('rejects invalid input without calling the moderator or creating a row', async () => {
		const user = await makeUser();
		const cases: Array<Partial<UploadInput>> = [
			{ main: new Uint8Array([1, 2, 3, 4]) },
			{ main: buildJpeg({ pad: 1_500_001 }) },
			{ thumb: buildJpeg({ pad: 150_001 }) },
			{ main: buildJpeg({ width: 1601, height: 100 }) },
			{ thumb: buildJpeg({ width: 401, height: 100 }) },
			{ lat: 91 },
			{ lng: -181 },
			{ lat: Number.NaN },
			{ note: 'x'.repeat(281) }
		];
		for (const over of cases) {
			const moderator = new FakeModerator(CLEAN);
			const result = await createBench(deps(moderator), user, input(over));
			expect(result).toMatchObject({ kind: 'error', httpStatus: 400 });
			expect(moderator.calls).toBe(0);
		}
		const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM benches WHERE user_id = ?').bind(user.id).first<{ n: number }>();
		expect(count!.n).toBe(0);
	});

	it('stores an empty note as null', async () => {
		const user = await makeUser();
		const result = await createBench(deps(), user, input({ note: '   ' }));
		if (result.kind !== 'created') throw new Error(result.message);
		expect((await getBench(env.DB, result.benchId))!.note).toBeNull();
	});

	it('returns 429 with a reset time at the daily limit', async () => {
		const user = await makeUser();
		for (let i = 0; i < UPLOADS_PER_DAY; i++) {
			expect((await createBench(deps(), user, input())).kind).toBe('created');
		}
		const result = await createBench(deps(), user, input());
		expect(result).toMatchObject({ kind: 'error', httpStatus: 429 });
		expect((result as { resetAt?: number }).resetAt).toBeGreaterThan(Date.now());
	});

	it('returns 500 and creates no row when storage fails', async () => {
		const user = await makeUser();
		const brokenBucket = {
			put: async () => { throw new Error('R2 down'); },
			delete: async () => {}
		} as unknown as R2Bucket;
		const result = await createBench({ db: env.DB, bucket: brokenBucket, moderator: new FakeModerator(CLEAN) }, user, input());
		expect(result).toMatchObject({ kind: 'error', httpStatus: 500 });
		const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM benches WHERE user_id = ?').bind(user.id).first<{ n: number }>();
		expect(count!.n).toBe(0);
	});
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/decide.test.ts test/upload.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `app/.server/photos.ts`**

```ts
import type { PhotoSize } from './types';

export function photoObjectKey(photoKey: string, size: PhotoSize): string {
	return `${photoKey}/${size}.jpg`;
}

export async function putPhoto(bucket: R2Bucket, photoKey: string, size: PhotoSize, bytes: Uint8Array): Promise<void> {
	await bucket.put(photoObjectKey(photoKey, size), bytes, { httpMetadata: { contentType: 'image/jpeg' } });
}

export function getPhoto(bucket: R2Bucket, photoKey: string, size: PhotoSize): Promise<R2ObjectBody | null> {
	return bucket.get(photoObjectKey(photoKey, size));
}

export async function deletePhotos(bucket: R2Bucket, photoKey: string): Promise<void> {
	await bucket.delete([photoObjectKey(photoKey, 'main'), photoObjectKey(photoKey, 'thumb')]);
}
```

- [ ] **Step 4: Implement the verdict mapping and fake**

`app/.server/moderation/decide.ts`:

```ts
import type { BenchStatus, Verdict } from '../types';

export function decide(v: Verdict): { status: BenchStatus; reason: string | null } {
	if (v.unsafe) {
		return { status: 'rejected', reason: 'The photo appears to contain inappropriate content.' };
	}
	if (!v.isBench) {
		return { status: 'pending', reason: 'We could not see a bench in the photo, so it is waiting for review.' };
	}
	if (v.hasPeopleOrPlates) {
		return { status: 'pending', reason: 'The photo may show people or number plates, so it is waiting for review.' };
	}
	return { status: 'published', reason: null };
}
```

`app/.server/moderation/fake.ts`:

```ts
import type { Moderator, Verdict } from '../types';

export const CLEAN: Verdict = { isBench: true, unsafe: false, hasPeopleOrPlates: false };

export class FakeModerator implements Moderator {
	calls = 0;
	constructor(private result: Verdict | Error) {}
	async moderate(): Promise<Verdict> {
		this.calls += 1;
		if (this.result instanceof Error) throw this.result;
		return this.result;
	}
}
```

- [ ] **Step 5: Implement `app/.server/upload.ts`**

```ts
import { insertBench, setBenchStatus } from './benches';
import { sanitiseJpeg } from './jpeg';
import { decide } from './moderation/decide';
import { deletePhotos, putPhoto } from './photos';
import { checkUploadLimit } from './ratelimit';
import type { BenchStatus, Moderator, User } from './types';

export const LIMITS = {
	mainBytes: 1_500_000,
	thumbBytes: 150_000,
	mainEdge: 1600,
	thumbEdge: 400,
	noteChars: 280
} as const;

export interface UploadDeps {
	db: D1Database;
	bucket: R2Bucket;
	moderator: Moderator;
	now?: () => number;
}

export interface UploadInput {
	main: Uint8Array;
	thumb: Uint8Array;
	lat: number;
	lng: number;
	note: string | null;
}

export type UploadResult =
	| { kind: 'created'; benchId: string; status: BenchStatus; message: string }
	| { kind: 'error'; httpStatus: 400 | 429 | 500; message: string; resetAt?: number };

const bad = (message: string): UploadResult => ({ kind: 'error', httpStatus: 400, message });

const MESSAGES: Record<BenchStatus, string> = {
	published: 'Your bench is on the map.',
	pending: 'Your bench is waiting for review.',
	rejected: 'Your photo was not accepted.'
};

export async function createBench(deps: UploadDeps, user: User, input: UploadInput): Promise<UploadResult> {
	const now = (deps.now ?? Date.now)();

	if (!Number.isFinite(input.lat) || input.lat < -90 || input.lat > 90) return bad('Latitude is out of range.');
	if (!Number.isFinite(input.lng) || input.lng < -180 || input.lng > 180) return bad('Longitude is out of range.');
	const note = input.note?.trim() || null;
	if (note && note.length > LIMITS.noteChars) return bad(`Notes can be at most ${LIMITS.noteChars} characters.`);
	if (input.main.length > LIMITS.mainBytes) return bad('The photo is too large.');
	if (input.thumb.length > LIMITS.thumbBytes) return bad('The thumbnail is too large.');

	const main = sanitiseJpeg(input.main, LIMITS.mainEdge);
	if (!main.ok) return bad(`The photo could not be used: ${main.error}.`);
	const thumb = sanitiseJpeg(input.thumb, LIMITS.thumbEdge);
	if (!thumb.ok) return bad(`The thumbnail could not be used: ${thumb.error}.`);

	const limit = await checkUploadLimit(deps.db, user.id, now);
	if (!limit.ok) {
		return { kind: 'error', httpStatus: 429, message: 'You have reached the daily upload limit.', resetAt: limit.resetAt };
	}

	const benchId = crypto.randomUUID();
	const photoKey = crypto.randomUUID();
	try {
		await putPhoto(deps.bucket, photoKey, 'main', main.bytes);
		await putPhoto(deps.bucket, photoKey, 'thumb', thumb.bytes);
	} catch {
		await deletePhotos(deps.bucket, photoKey).catch(() => {});
		return { kind: 'error', httpStatus: 500, message: 'The photo could not be saved. Please try again.' };
	}

	await insertBench(deps.db, { id: benchId, userId: user.id, lat: input.lat, lng: input.lng, note, photoKey, now });

	let outcome: { status: BenchStatus; reason: string | null };
	try {
		outcome = decide(await deps.moderator.moderate(main.bytes));
	} catch {
		outcome = { status: 'pending', reason: 'The automated check was unavailable, so it is waiting for review.' };
	}

	if (outcome.status === 'rejected') await deletePhotos(deps.bucket, photoKey);
	await setBenchStatus(deps.db, benchId, outcome.status, outcome.reason);

	return { kind: 'created', benchId, status: outcome.status, message: outcome.reason ?? MESSAGES[outcome.status] };
}
```

- [ ] **Step 6: Run to verify pass**

Run: `npx vitest run test/decide.test.ts test/upload.test.ts`
Expected: 12 tests pass.

- [ ] **Step 7: Commit**

```bash
git add app/.server/photos.ts app/.server/moderation app/.server/upload.ts test/decide.test.ts test/upload.test.ts
git commit -m "feat: add upload service with sanitising, storage and moderation outcome"
```

---

### Task 6: Workers AI moderator

**Files:**
- Create: `scripts/moderation-trial.mjs`, `app/.server/moderation/parse.ts`, `app/.server/moderation/workers-ai.ts`, `app/.server/moderation/index.ts`
- Test: `test/parse-verdict.test.ts`

**Interfaces:**
- Consumes: `Verdict`, `Moderator`, `FakeModerator`, `CLEAN`.
- Produces:
  ```ts
  function parseVerdict(raw: unknown): Verdict;               // throws Error on anything malformed
  class WorkersAiModerator implements Moderator { constructor(ai: Ai) }
  function getModerator(env: { AI: Ai; FAKE_MODERATION?: string }): Moderator;
  ```

This task needs the user: a Cloudflare account id, an API token with Workers AI read permission, and six to ten sample photos.

- [ ] **Step 1: Write the trial script `scripts/moderation-trial.mjs`**

```js
// Usage: CF_ACCOUNT_ID=... CF_API_TOKEN=... node scripts/moderation-trial.mjs <folder of .jpg files>
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const MODEL = process.env.MODEL ?? '@cf/meta/llama-4-scout-17b-16e-instruct';
const PROMPT =
	'You check photos submitted to a public map of outdoor benches. Reply with JSON only, with three booleans: ' +
	'"isBench" (a bench or similar public seat is the main subject), ' +
	'"unsafe" (nudity, sexual content, violence, gore, hateful symbols or anything unsuitable for a general audience), ' +
	'"hasPeopleOrPlates" (a recognisable human face or a readable vehicle number plate is visible).';

const folder = process.argv[2];
const { CF_ACCOUNT_ID, CF_API_TOKEN } = process.env;
if (!folder || !CF_ACCOUNT_ID || !CF_API_TOKEN) {
	console.error('Set CF_ACCOUNT_ID and CF_API_TOKEN and pass a folder of .jpg files.');
	process.exit(1);
}

for (const name of (await readdir(folder)).filter((f) => /\.jpe?g$/i.test(f))) {
	const base64 = (await readFile(path.join(folder, name))).toString('base64');
	const body = {
		messages: [
			{ role: 'system', content: PROMPT },
			{
				role: 'user',
				content: [
					{ type: 'text', text: 'Assess this photo.' },
					{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } }
				]
			}
		],
		response_format: {
			type: 'json_schema',
			json_schema: {
				type: 'object',
				properties: {
					isBench: { type: 'boolean' },
					unsafe: { type: 'boolean' },
					hasPeopleOrPlates: { type: 'boolean' }
				},
				required: ['isBench', 'unsafe', 'hasPeopleOrPlates']
			}
		},
		max_tokens: 100,
		temperature: 0
	};
	const started = Date.now();
	const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/ai/run/${MODEL}`, {
		method: 'POST',
		headers: { authorization: `Bearer ${CF_API_TOKEN}`, 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	const json = await res.json();
	console.log(name, res.status, `${Date.now() - started}ms`, JSON.stringify(json.result ?? json.errors));
}
```

- [ ] **Step 2: Run the trial (needs the user)**

Ask the user for a folder of sample photos resized to about 1600px: at least two plain benches, one bench with a person's face visible, one with a car number plate, one that is not a bench (for example a tree), and one indoor chair. Do not commit the photos.

Run: `CF_ACCOUNT_ID=... CF_API_TOKEN=... node scripts/moderation-trial.mjs <folder>`

Expected: each line shows status 200 and a `response` containing the three booleans, and the answers match what a person would say for every photo.

Handle the outcomes as follows:

- **Request rejected for its shape (4xx mentioning `messages`, `image_url` or `response_format`):** read the model's input schema at `https://developers.cloudflare.com/workers-ai/models/llama-4-scout-17b-16e-instruct/` and adjust the body. Apply the same change to `workers-ai.ts` in Step 5.
- **Licence error:** follow the instruction in the error (Meta models may need a one-off request with `{"prompt":"agree"}`).
- **Answers are wrong on more than one photo:** rerun with `MODEL=@cf/google/gemma-4-26b-a4b-it`. If that is also unreliable, stop and tell the user; the spec's fallback is a different provider behind the same `Moderator` interface, which needs their decision.

Record in the commit message which model and body shape passed.

- [ ] **Step 3: Write failing tests `test/parse-verdict.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { parseVerdict } from '../app/.server/moderation/parse';

const good = { isBench: true, unsafe: false, hasPeopleOrPlates: false };

describe('parseVerdict', () => {
	it('accepts an object', () => {
		expect(parseVerdict(good)).toEqual(good);
	});
	it('accepts a JSON string', () => {
		expect(parseVerdict(JSON.stringify(good))).toEqual(good);
	});
	it('accepts JSON wrapped in a code fence or prose', () => {
		expect(parseVerdict('Here you go:\n```json\n' + JSON.stringify(good) + '\n```')).toEqual(good);
	});
	it('ignores extra fields', () => {
		expect(parseVerdict({ ...good, confidence: 0.9 })).toEqual(good);
	});
	it.each([
		['not json', 'the bench looks fine'],
		['missing field', { isBench: true, unsafe: false }],
		['non-boolean field', { ...good, unsafe: 'no' }],
		['null', null],
		['array', [good]]
	])('throws on %s', (_name, raw) => {
		expect(() => parseVerdict(raw)).toThrow();
	});
});
```

- [ ] **Step 4: Run to verify failure, then implement `app/.server/moderation/parse.ts`**

Run: `npx vitest run test/parse-verdict.test.ts`
Expected: FAIL, module not found.

```ts
import type { Verdict } from '../types';

export function parseVerdict(raw: unknown): Verdict {
	let value: unknown = raw;
	if (typeof raw === 'string') {
		const start = raw.indexOf('{');
		const end = raw.lastIndexOf('}');
		if (start === -1 || end <= start) throw new Error('Moderation reply contained no JSON object');
		value = JSON.parse(raw.slice(start, end + 1));
	}
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new Error('Moderation reply was not an object');
	}
	const v = value as Record<string, unknown>;
	for (const key of ['isBench', 'unsafe', 'hasPeopleOrPlates'] as const) {
		if (typeof v[key] !== 'boolean') throw new Error(`Moderation reply is missing boolean "${key}"`);
	}
	return {
		isBench: v.isBench as boolean,
		unsafe: v.unsafe as boolean,
		hasPeopleOrPlates: v.hasPeopleOrPlates as boolean
	};
}
```

Run: `npx vitest run test/parse-verdict.test.ts`
Expected: 9 tests pass.

- [ ] **Step 5: Implement `app/.server/moderation/workers-ai.ts`**

Use the model id and body shape that passed the trial. The code below is the shape from Step 1.

```ts
import { Buffer } from 'node:buffer';
import type { Moderator, Verdict } from '../types';
import { parseVerdict } from './parse';

const MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const TIMEOUT_MS = 20_000;

const PROMPT =
	'You check photos submitted to a public map of outdoor benches. Reply with JSON only, with three booleans: ' +
	'"isBench" (a bench or similar public seat is the main subject), ' +
	'"unsafe" (nudity, sexual content, violence, gore, hateful symbols or anything unsuitable for a general audience), ' +
	'"hasPeopleOrPlates" (a recognisable human face or a readable vehicle number plate is visible).';

const SCHEMA = {
	type: 'object',
	properties: {
		isBench: { type: 'boolean' },
		unsafe: { type: 'boolean' },
		hasPeopleOrPlates: { type: 'boolean' }
	},
	required: ['isBench', 'unsafe', 'hasPeopleOrPlates']
};

export class WorkersAiModerator implements Moderator {
	constructor(private ai: Ai) {}

	async moderate(jpeg: Uint8Array): Promise<Verdict> {
		const dataUrl = `data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`;
		const request = this.ai.run(MODEL as Parameters<Ai['run']>[0], {
			messages: [
				{ role: 'system', content: PROMPT },
				{
					role: 'user',
					content: [
						{ type: 'text', text: 'Assess this photo.' },
						{ type: 'image_url', image_url: { url: dataUrl } }
					]
				}
			],
			response_format: { type: 'json_schema', json_schema: SCHEMA },
			max_tokens: 100,
			temperature: 0
		} as never);
		const timeout = new Promise<never>((_, reject) =>
			setTimeout(() => reject(new Error('Moderation timed out')), TIMEOUT_MS)
		);
		const result = (await Promise.race([request, timeout])) as { response?: unknown };
		return parseVerdict(result.response);
	}
}
```

- [ ] **Step 6: Implement `app/.server/moderation/index.ts`**

```ts
import type { Moderator } from '../types';
import { CLEAN, FakeModerator } from './fake';
import { WorkersAiModerator } from './workers-ai';

/** FAKE_MODERATION=1 is set only in .dev.vars for local development. Never set it in production. */
export function getModerator(env: { AI: Ai; FAKE_MODERATION?: string }): Moderator {
	return env.FAKE_MODERATION === '1' ? new FakeModerator(CLEAN) : new WorkersAiModerator(env.AI);
}
```

- [ ] **Step 7: Run all tests and commit**

Run: `npm test`
Expected: all tests pass.

```bash
git add scripts/moderation-trial.mjs app/.server/moderation test/parse-verdict.test.ts
git commit -m "feat: add Workers AI moderator (trialled with <model id>)"
```

---

### Task 7: Photo access rules and the public API routes

**Files:**
- Create: `app/.server/access.ts`, `app/routes/photos.ts`, `app/routes/api.benches.ts`
- Modify: `app/routes.ts`
- Test: `test/access.test.ts`

**Interfaces:**
- Consumes: `getBenchByPhotoKey`, `listPublishedInBox`, `getPhoto`, `createBench`, `getModerator`, `bindings`, `currentUser`, `requireUser`, `requireSameOrigin`.
- Produces:
  ```ts
  function canViewPhoto(bench: Pick<Bench, 'status' | 'userId'>, viewer: User | null): boolean;
  function servePhoto(db: D1Database, bucket: R2Bucket, viewer: User | null, key: string, size: string): Promise<Response>;
  ```
- HTTP: `GET /photos/:key/:size`; `GET /api/benches?bbox=w,s,e,n` returning a GeoJSON `FeatureCollection` whose feature `properties` are `{ id, note, displayName, added, photoKey }`; `POST /api/benches` (multipart `main`, `thumb`, `lat`, `lng`, `note`) returning the `UploadResult` JSON with status 201, or `{ message, resetAt? }` with the error status.

- [ ] **Step 1: Write failing tests `test/access.test.ts`**

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { canViewPhoto, servePhoto } from '../app/.server/access';
import { getBench, setBenchStatus } from '../app/.server/benches';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { createBench } from '../app/.server/upload';
import { buildJpeg, makeUser } from './helpers';

async function upload(verdict = CLEAN) {
	const owner = await makeUser();
	const result = await createBench(
		{ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(verdict) },
		owner,
		{ main: buildJpeg(), thumb: buildJpeg({ width: 400, height: 300 }), lat: 1, lng: 1, note: null }
	);
	if (result.kind !== 'created') throw new Error(result.message);
	return { owner, bench: (await getBench(env.DB, result.benchId))! };
}

describe('canViewPhoto', () => {
	const owner = { id: 'o', displayName: 'O', role: 'user' as const, banned: false };
	const other = { id: 'x', displayName: 'X', role: 'user' as const, banned: false };
	const admin = { id: 'a', displayName: 'A', role: 'admin' as const, banned: false };

	it('lets anyone see published photos', () => {
		expect(canViewPhoto({ status: 'published', userId: 'o' }, null)).toBe(true);
	});
	it('limits pending photos to the owner and admins', () => {
		const bench = { status: 'pending' as const, userId: 'o' };
		expect(canViewPhoto(bench, null)).toBe(false);
		expect(canViewPhoto(bench, other)).toBe(false);
		expect(canViewPhoto(bench, owner)).toBe(true);
		expect(canViewPhoto(bench, admin)).toBe(true);
	});
	it('hides rejected photos from everyone', () => {
		expect(canViewPhoto({ status: 'rejected', userId: 'o' }, owner)).toBe(false);
		expect(canViewPhoto({ status: 'rejected', userId: 'o' }, admin)).toBe(false);
	});
});

describe('servePhoto', () => {
	it('serves a published photo publicly with immutable caching', async () => {
		const { bench } = await upload();
		const res = await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'thumb');
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('image/jpeg');
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
		await res.arrayBuffer();
	});

	it('serves a pending photo to its owner without caching, and 404s for others', async () => {
		const { owner, bench } = await upload({ ...CLEAN, isBench: false });
		const stranger = await makeUser();
		const mine = await servePhoto(env.DB, env.PHOTOS, owner, bench.photoKey, 'main');
		expect(mine.status).toBe(200);
		expect(mine.headers.get('cache-control')).toBe('private, no-store');
		await mine.arrayBuffer();
		expect((await servePhoto(env.DB, env.PHOTOS, stranger, bench.photoKey, 'main')).status).toBe(404);
		expect((await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'main')).status).toBe(404);
	});

	it('stops serving a photo that returns to pending', async () => {
		const { bench } = await upload();
		await setBenchStatus(env.DB, bench.id, 'pending', 'Reported by users');
		expect((await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'main')).status).toBe(404);
	});

	it('404s for unknown keys and invalid sizes', async () => {
		const { bench } = await upload();
		expect((await servePhoto(env.DB, env.PHOTOS, null, crypto.randomUUID(), 'main')).status).toBe(404);
		expect((await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'original')).status).toBe(404);
		expect((await servePhoto(env.DB, env.PHOTOS, null, '../etc', 'main')).status).toBe(404);
	});
});
```

- [ ] **Step 2: Run to verify failure, then implement `app/.server/access.ts`**

Run: `npx vitest run test/access.test.ts`
Expected: FAIL, module not found.

```ts
import { getBenchByPhotoKey } from './benches';
import { getPhoto } from './photos';
import type { Bench, PhotoSize, User } from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function canViewPhoto(bench: Pick<Bench, 'status' | 'userId'>, viewer: User | null): boolean {
	if (bench.status === 'published') return true;
	if (bench.status === 'pending') {
		return viewer !== null && (viewer.id === bench.userId || viewer.role === 'admin');
	}
	return false;
}

const notFound = () => new Response('Not found', { status: 404 });

export async function servePhoto(
	db: D1Database,
	bucket: R2Bucket,
	viewer: User | null,
	key: string,
	size: string
): Promise<Response> {
	if (!UUID.test(key) || (size !== 'main' && size !== 'thumb')) return notFound();
	const bench = await getBenchByPhotoKey(db, key);
	if (!bench || !canViewPhoto(bench, viewer)) return notFound();
	const object = await getPhoto(bucket, key, size as PhotoSize);
	if (!object) return notFound();
	return new Response(object.body, {
		headers: {
			'content-type': 'image/jpeg',
			'x-content-type-options': 'nosniff',
			'cache-control': bench.status === 'published' ? 'public, max-age=31536000, immutable' : 'private, no-store'
		}
	});
}
```

Run: `npx vitest run test/access.test.ts`
Expected: 7 tests pass.

Note for the spec's caching rule: a published photo cached by a browser for a year stays visible in that browser after it is unpublished. That is accepted; the server stops serving it immediately.

- [ ] **Step 3: Add the photo route `app/routes/photos.ts`**

```ts
import { servePhoto } from "~/.server/access";
import { bindings, currentUser } from "~/.server/guard";
import type { Route } from "./+types/photos";

export function loader({ params, context }: Route.LoaderArgs) {
  const env = bindings();
  return servePhoto(env.DB, env.PHOTOS, currentUser(context), params.key, params.size);
}
```

- [ ] **Step 4: Add the benches API `app/routes/api.benches.ts`**

```ts
import { listPublishedInBox } from "~/.server/benches";
import { bindings, requireSameOrigin, requireUser } from "~/.server/guard";
import { getModerator } from "~/.server/moderation";
import { createBench } from "~/.server/upload";
import type { Route } from "./+types/api.benches";

const bad = (message: string) => Response.json({ message }, { status: 400 });

export async function loader({ request }: Route.LoaderArgs) {
  const parts = (new URL(request.url).searchParams.get("bbox") ?? "").split(",").map(Number);
  const [w, s, e, n] = parts;
  const valid =
    parts.length === 4 &&
    parts.every(Number.isFinite) &&
    s < n && s >= -90 && n <= 90 &&
    w >= -180 && w <= 180 && e >= -180 && e <= 180;
  if (!valid) return bad("bbox must be w,s,e,n in degrees.");

  const benches = await listPublishedInBox(bindings().DB, { w, s, e, n });
  return Response.json(
    {
      type: "FeatureCollection",
      features: benches.map((b) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [b.lng, b.lat] },
        properties: { id: b.id, note: b.note, displayName: b.displayName, added: b.added, photoKey: b.photoKey },
      })),
    },
    { headers: { "cache-control": "public, max-age=60" } },
  );
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const user = requireUser(context);
  const env = bindings();

  const form = await request.formData();
  const main = form.get("main");
  const thumb = form.get("thumb");
  if (!(main instanceof File) || !(thumb instanceof File)) return bad("Photo missing.");
  const noteField = form.get("note");

  const result = await createBench(
    { db: env.DB, bucket: env.PHOTOS, moderator: getModerator(env) },
    user,
    {
      main: new Uint8Array(await main.arrayBuffer()),
      thumb: new Uint8Array(await thumb.arrayBuffer()),
      lat: Number(form.get("lat")),
      lng: Number(form.get("lng")),
      note: typeof noteField === "string" ? noteField : null,
    },
  );

  if (result.kind === "error") {
    return Response.json({ message: result.message, resetAt: result.resetAt }, { status: result.httpStatus });
  }
  return Response.json(result, { status: 201 });
}
```

Add both to `app/routes.ts`, after the `auth` routes:

```ts
  route("api/benches", "routes/api.benches.ts"),
  route("photos/:key/:size", "routes/photos.ts"),
```

- [ ] **Step 5: Verify the build and the endpoint**

Run: `npx react-router typegen && npm run typecheck && npm run build`
Expected: succeeds with no type errors.

Run: `npm run dev`, then `curl "http://localhost:5173/api/benches?bbox=-10,49,2,61"`
Expected: `{"type":"FeatureCollection","features":[]}`.

Run: `curl -i "http://localhost:5173/api/benches?bbox=1,2,3"`
Expected: status 400.

Run: `curl -i -X POST "http://localhost:5173/api/benches"`
Expected: status 403 (no `Origin` header, so the cross-site check refuses it).

- [ ] **Step 6: Commit**

```bash
git add app/.server/access.ts app/routes/photos.ts app/routes/api.benches.ts app/routes.ts test/access.test.ts
git commit -m "feat: add photo access rules, GeoJSON endpoint and upload endpoint"
```

---

### Task 8: Reports, moderation lifecycle and the admin page

**Files:**
- Create: `app/.server/reports.ts`, `app/.server/lifecycle.ts`, `app/routes/api.benches.report.ts`
- Modify: `app/routes/admin.tsx` (replace the mock data with a loader and an action), `app/routes.ts`
- Test: `test/reports.test.ts`, `test/lifecycle.test.ts`

**Interfaces:**
- Consumes: `getBench`, `setBenchStatus`, `deleteBenchRow`, `deletePhotos`, `getPhoto`, `createBench`, `createSession`, `validateSession`, guards.
- Produces:
  ```ts
  // reports.ts
  const REPORT_THRESHOLD = 2;
  function reportBench(db: D1Database, benchId: string, user: User, reason: string, now?: number): Promise<'reported' | 'already_reported' | 'not_found' | 'invalid_reason'>;
  interface QueueItem { id: string; photoKey: string; note: string | null; moderationReason: string | null; ownerId: string; ownerName: string; reportReasons: string[] }
  function listQueue(db: D1Database): Promise<QueueItem[]>;   // pending benches, oldest first
  // lifecycle.ts
  function removeBench(db: D1Database, bucket: R2Bucket, benchId: string, actor: User): Promise<boolean>; // owner or admin only; false if not allowed or missing
  function approveBench(db: D1Database, benchId: string): Promise<void>;       // published, reports cleared
  function rejectBench(db: D1Database, bucket: R2Bucket, benchId: string): Promise<void>; // rejected, photos deleted
  function banUser(db: D1Database, bucket: R2Bucket, userId: string): Promise<void>;
  function deleteAccount(db: D1Database, bucket: R2Bucket, userId: string): Promise<void>;
  ```
- HTTP: `POST /api/benches/:id/report` with JSON `{ reason }`, returning `{ outcome }`. Page `/admin` with an action that takes form fields `intent` (`approve`, `reject` or `ban`), `benchId` and `userId`.

- [ ] **Step 1: Write failing tests**

`test/reports.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { getBench, insertBench, setBenchStatus } from '../app/.server/benches';
import { listQueue, reportBench } from '../app/.server/reports';
import { makeUser } from './helpers';

async function published() {
	const owner = await makeUser({ displayName: 'Owner' });
	const id = crypto.randomUUID();
	await insertBench(env.DB, { id, userId: owner.id, lat: 1, lng: 1, note: 'n', photoKey: crypto.randomUUID(), now: Date.now() });
	await setBenchStatus(env.DB, id, 'published', null);
	return { owner, id };
}

describe('reportBench', () => {
	it('keeps a bench published after one report and hides it after two', async () => {
		const { id } = await published();
		expect(await reportBench(env.DB, id, await makeUser(), 'Not a bench')).toBe('reported');
		expect((await getBench(env.DB, id))!.status).toBe('published');
		expect(await reportBench(env.DB, id, await makeUser(), 'Offensive')).toBe('reported');
		const bench = (await getBench(env.DB, id))!;
		expect(bench.status).toBe('pending');
		expect(bench.moderationReason).toBe('Reported by users.');
	});

	it('counts each user once', async () => {
		const { id } = await published();
		const reporter = await makeUser();
		expect(await reportBench(env.DB, id, reporter, 'Spam')).toBe('reported');
		expect(await reportBench(env.DB, id, reporter, 'Spam again')).toBe('already_reported');
		expect((await getBench(env.DB, id))!.status).toBe('published');
	});

	it('rejects unknown or unpublished benches and bad reasons', async () => {
		const { id } = await published();
		const reporter = await makeUser();
		expect(await reportBench(env.DB, 'missing', reporter, 'x')).toBe('not_found');
		expect(await reportBench(env.DB, id, reporter, '   ')).toBe('invalid_reason');
		expect(await reportBench(env.DB, id, reporter, 'x'.repeat(281))).toBe('invalid_reason');
		await setBenchStatus(env.DB, id, 'rejected', 'r');
		expect(await reportBench(env.DB, id, reporter, 'x')).toBe('not_found');
	});

	it('lists pending benches with owner and report reasons', async () => {
		const { id, owner } = await published();
		await reportBench(env.DB, id, await makeUser(), 'Reason A');
		await reportBench(env.DB, id, await makeUser(), 'Reason B');
		const item = (await listQueue(env.DB)).find((q) => q.id === id)!;
		expect(item.ownerId).toBe(owner.id);
		expect(item.ownerName).toBe('Owner');
		expect(item.reportReasons.sort()).toEqual(['Reason A', 'Reason B']);
	});
});
```

`test/lifecycle.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { createSession, validateSession } from '../app/.server/auth/session';
import { getBench, listByUser } from '../app/.server/benches';
import { approveBench, banUser, deleteAccount, rejectBench, removeBench } from '../app/.server/lifecycle';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { getPhoto } from '../app/.server/photos';
import { reportBench } from '../app/.server/reports';
import type { User } from '../app/.server/types';
import { createBench } from '../app/.server/upload';
import { buildJpeg, makeUser } from './helpers';

async function upload(owner: User, verdict = CLEAN) {
	const result = await createBench(
		{ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(verdict) },
		owner,
		{ main: buildJpeg(), thumb: buildJpeg({ width: 400, height: 300 }), lat: 1, lng: 1, note: null }
	);
	if (result.kind !== 'created') throw new Error(result.message);
	return (await getBench(env.DB, result.benchId))!;
}

describe('lifecycle', () => {
	it('lets the owner or an admin remove a bench and its photos, but nobody else', async () => {
		const owner = await makeUser();
		const stranger = await makeUser();
		const admin = await makeUser({ role: 'admin' });
		const a = await upload(owner);
		const b = await upload(owner);

		expect(await removeBench(env.DB, env.PHOTOS, a.id, stranger)).toBe(false);
		expect(await getBench(env.DB, a.id)).not.toBeNull();

		expect(await removeBench(env.DB, env.PHOTOS, a.id, owner)).toBe(true);
		expect(await getBench(env.DB, a.id)).toBeNull();
		expect(await getPhoto(env.PHOTOS, a.photoKey, 'main')).toBeNull();

		expect(await removeBench(env.DB, env.PHOTOS, b.id, admin)).toBe(true);
		expect(await removeBench(env.DB, env.PHOTOS, 'missing', admin)).toBe(false);
	});

	it('approves a held bench and clears its reports', async () => {
		const owner = await makeUser();
		const bench = await upload(owner);
		await reportBench(env.DB, bench.id, await makeUser(), 'a');
		await reportBench(env.DB, bench.id, await makeUser(), 'b');
		await approveBench(env.DB, bench.id);
		expect((await getBench(env.DB, bench.id))!).toMatchObject({ status: 'published', moderationReason: null });
		const reports = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE bench_id = ?').bind(bench.id).first<{ n: number }>();
		expect(reports!.n).toBe(0);
	});

	it('rejects a bench and deletes its photos', async () => {
		const bench = await upload(await makeUser(), { ...CLEAN, isBench: false });
		await rejectBench(env.DB, env.PHOTOS, bench.id);
		expect((await getBench(env.DB, bench.id))!.status).toBe('rejected');
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).toBeNull();
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'thumb')).toBeNull();
	});

	it('bans a user: benches rejected, photos gone, sessions ended', async () => {
		const owner = await makeUser();
		const bench = await upload(owner);
		const { token } = await createSession(env.DB, owner.id);
		await banUser(env.DB, env.PHOTOS, owner.id);
		expect((await getBench(env.DB, bench.id))!.status).toBe('rejected');
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).toBeNull();
		expect(await validateSession(env.DB, token)).toBeNull();
		const row = await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(owner.id).first<{ banned: number }>();
		expect(row!.banned).toBe(1);
	});

	it('deletes an account with its benches, photos, sessions and reports', async () => {
		const owner = await makeUser();
		const bench = await upload(owner);
		const other = await upload(await makeUser());
		await reportBench(env.DB, other.id, owner, 'x');
		const { token } = await createSession(env.DB, owner.id);

		await deleteAccount(env.DB, env.PHOTOS, owner.id);

		expect(await listByUser(env.DB, owner.id)).toEqual([]);
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).toBeNull();
		expect(await validateSession(env.DB, token)).toBeNull();
		const reports = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE user_id = ?').bind(owner.id).first<{ n: number }>();
		expect(reports!.n).toBe(0);
		const user = await env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(owner.id).first();
		expect(user).toBeNull();
	});
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/reports.test.ts test/lifecycle.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `app/.server/reports.ts`**

```ts
import { getBench } from './benches';
import type { User } from './types';

export const REPORT_THRESHOLD = 2;

export async function reportBench(
	db: D1Database,
	benchId: string,
	user: User,
	reason: string,
	now: number = Date.now()
): Promise<'reported' | 'already_reported' | 'not_found' | 'invalid_reason'> {
	const trimmed = reason.trim();
	if (trimmed.length < 1 || trimmed.length > 280) return 'invalid_reason';
	const bench = await getBench(db, benchId);
	if (!bench || bench.status !== 'published') return 'not_found';

	const insert = await db
		.prepare('INSERT OR IGNORE INTO reports (id, bench_id, user_id, reason, created_at) VALUES (?, ?, ?, ?, ?)')
		.bind(crypto.randomUUID(), benchId, user.id, trimmed, now)
		.run();
	if (insert.meta.changes === 0) return 'already_reported';

	const count = await db.prepare('SELECT COUNT(*) AS n FROM reports WHERE bench_id = ?').bind(benchId).first<{ n: number }>();
	if ((count?.n ?? 0) >= REPORT_THRESHOLD) {
		await db
			.prepare("UPDATE benches SET status = 'pending', moderation_reason = 'Reported by users.' WHERE id = ? AND status = 'published'")
			.bind(benchId)
			.run();
	}
	return 'reported';
}

export interface QueueItem {
	id: string;
	photoKey: string;
	note: string | null;
	moderationReason: string | null;
	ownerId: string;
	ownerName: string;
	reportReasons: string[];
}

export async function listQueue(db: D1Database): Promise<QueueItem[]> {
	const benches = await db
		.prepare(
			`SELECT b.id, b.photo_key, b.note, b.moderation_reason, b.user_id, u.display_name
			 FROM benches b JOIN users u ON u.id = b.user_id
			 WHERE b.status = 'pending' ORDER BY b.created_at ASC`
		)
		.all<{ id: string; photo_key: string; note: string | null; moderation_reason: string | null; user_id: string; display_name: string }>();
	const reports = await db
		.prepare(
			`SELECT r.bench_id, r.reason FROM reports r JOIN benches b ON b.id = r.bench_id WHERE b.status = 'pending'`
		)
		.all<{ bench_id: string; reason: string }>();
	return benches.results.map((b) => ({
		id: b.id,
		photoKey: b.photo_key,
		note: b.note,
		moderationReason: b.moderation_reason,
		ownerId: b.user_id,
		ownerName: b.display_name,
		reportReasons: reports.results.filter((r) => r.bench_id === b.id).map((r) => r.reason)
	}));
}
```

- [ ] **Step 4: Implement `app/.server/lifecycle.ts`**

```ts
import { deleteBenchRow, getBench, setBenchStatus } from './benches';
import { deletePhotos } from './photos';
import type { User } from './types';

async function photoKeysOf(db: D1Database, userId: string): Promise<string[]> {
	const { results } = await db.prepare('SELECT photo_key FROM benches WHERE user_id = ?').bind(userId).all<{ photo_key: string }>();
	return results.map((r) => r.photo_key);
}

export async function removeBench(db: D1Database, bucket: R2Bucket, benchId: string, actor: User): Promise<boolean> {
	const bench = await getBench(db, benchId);
	if (!bench) return false;
	if (bench.userId !== actor.id && actor.role !== 'admin') return false;
	await deletePhotos(bucket, bench.photoKey);
	await deleteBenchRow(db, benchId);
	return true;
}

export async function approveBench(db: D1Database, benchId: string): Promise<void> {
	await db.prepare('DELETE FROM reports WHERE bench_id = ?').bind(benchId).run();
	await setBenchStatus(db, benchId, 'published', null);
}

export async function rejectBench(db: D1Database, bucket: R2Bucket, benchId: string): Promise<void> {
	const bench = await getBench(db, benchId);
	if (!bench) return;
	await deletePhotos(bucket, bench.photoKey);
	await setBenchStatus(db, benchId, 'rejected', 'Rejected by a moderator.');
}

export async function banUser(db: D1Database, bucket: R2Bucket, userId: string): Promise<void> {
	await db.prepare('UPDATE users SET banned = 1 WHERE id = ?').bind(userId).run();
	await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
	for (const key of await photoKeysOf(db, userId)) await deletePhotos(bucket, key);
	await db
		.prepare("UPDATE benches SET status = 'rejected', moderation_reason = 'Account suspended.' WHERE user_id = ?")
		.bind(userId)
		.run();
}

export async function deleteAccount(db: D1Database, bucket: R2Bucket, userId: string): Promise<void> {
	for (const key of await photoKeysOf(db, userId)) await deletePhotos(bucket, key);
	// benches, sessions and reports go with the user via ON DELETE CASCADE
	await db.prepare('DELETE FROM users WHERE id = ?').bind(userId).run();
}
```

- [ ] **Step 5: Run to verify pass**

Run: `npx vitest run test/reports.test.ts test/lifecycle.test.ts`
Expected: 9 tests pass.

- [ ] **Step 6: Add the report route `app/routes/api.benches.report.ts`**

```ts
import { bindings, requireSameOrigin, requireUser } from "~/.server/guard";
import { reportBench } from "~/.server/reports";
import type { Route } from "./+types/api.benches.report";

export async function action({ request, params, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const user = requireUser(context);
  const body = (await request.json().catch(() => null)) as { reason?: unknown } | null;
  const reason = typeof body?.reason === "string" ? body.reason : "";
  const outcome = await reportBench(bindings().DB, params.id, user, reason);
  if (outcome === "not_found") return Response.json({ message: "Bench not found." }, { status: 404 });
  if (outcome === "invalid_reason") {
    return Response.json({ message: "Please give a reason of up to 280 characters." }, { status: 400 });
  }
  return Response.json({ outcome });
}
```

Add it to `app/routes.ts`, after `api/benches`:

```ts
  route("api/benches/:id/report", "routes/api.benches.report.ts"),
```

- [ ] **Step 7: Wire the admin page to real data**

The layout of `app/routes/admin.tsx` is approved; keep its markup and classes. Replace the whole file with this version, which swaps the mock queue for a loader and an action and moves each card into a component with its own fetcher:

```tsx
import { CheckIcon, CircleCheckIcon, EllipsisIcon, FlagIcon, ShieldAlertIcon, UserXIcon, XIcon } from "lucide-react";
import { useFetcher } from "react-router";
import { bindings, requireAdmin, requireSameOrigin } from "~/.server/guard";
import { approveBench, banUser, rejectBench } from "~/.server/lifecycle";
import { listQueue, type QueueItem } from "~/.server/reports";
import { AppHeader } from "~/components/app-header";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Card, CardFooter, CardPanel } from "~/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import type { Route } from "./+types/admin";

export function meta() {
  return [{ title: "Review queue · GeoBenching" }];
}

export async function loader({ context }: Route.LoaderArgs) {
  requireAdmin(context);
  return { queue: await listQueue(bindings().DB) };
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const admin = requireAdmin(context);
  const env = bindings();
  const form = await request.formData();
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" && value ? value : null;
  };
  const benchId = text("benchId");
  const userId = text("userId");

  switch (text("intent")) {
    case "approve":
      if (!benchId) break;
      await approveBench(env.DB, benchId);
      return { ok: true };
    case "reject":
      if (!benchId) break;
      await rejectBench(env.DB, env.PHOTOS, benchId);
      return { ok: true };
    case "ban":
      if (!userId || userId === admin.id) break;
      await banUser(env.DB, env.PHOTOS, userId);
      return { ok: true };
  }
  return Response.json({ message: "That action could not be carried out." }, { status: 400 });
}

function QueueCard({ item }: { item: QueueItem }) {
  const fetcher = useFetcher();
  const busy = fetcher.state !== "idle";
  const send = (intent: "approve" | "reject" | "ban") =>
    fetcher.submit({ intent, benchId: item.id, userId: item.ownerId }, { method: "post" });

  return (
    <Card>
      <CardPanel className="flex flex-col gap-3">
        <a href={`/photos/${item.photoKey}/main`} target="_blank" rel="noopener">
          <img src={`/photos/${item.photoKey}/main`} alt="Submitted bench" className="aspect-4/3 w-full rounded-xl object-cover" />
        </a>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium">{item.note ?? "No note"}</p>
            <p className="text-muted-foreground text-sm">Added by {item.ownerName}</p>
          </div>
          <Menu>
            <MenuTrigger render={<Button aria-label="More actions" size="icon" variant="ghost" />}>
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem variant="destructive" disabled={busy} onClick={() => send("ban")}>
                <UserXIcon />
                Ban {item.ownerName} and reject all their benches
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>

        {item.reportReasons.length > 0 ? (
          <Alert variant="error">
            <FlagIcon />
            <AlertTitle>{item.reportReasons.length === 1 ? "Reported once" : `Reported ${item.reportReasons.length} times`}</AlertTitle>
            <AlertDescription>
              <ul className="list-disc ps-4">
                {item.reportReasons.map((reason, index) => (
                  <li key={index}>{reason}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : (
          <Alert variant="warning">
            <ShieldAlertIcon />
            <AlertTitle>Held by the automated check</AlertTitle>
            <AlertDescription>{item.moderationReason ?? "No reason was recorded."}</AlertDescription>
          </Alert>
        )}
      </CardPanel>
      <CardFooter className="grid grid-cols-2 gap-2">
        <Button variant="destructive-outline" disabled={busy} onClick={() => send("reject")}>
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

export default function Admin({ loaderData }: Route.ComponentProps) {
  const { queue } = loaderData;

  return (
    <div className="min-h-dvh">
      <AppHeader title="Review queue" />
      <main className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-5">
        <p className="text-muted-foreground text-sm">
          {queue.length === 1 ? "1 bench is" : `${queue.length} benches are`} waiting for a decision.
        </p>

        {queue.length === 0 && (
          <Empty className="py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CircleCheckIcon />
              </EmptyMedia>
              <EmptyTitle>All clear</EmptyTitle>
              <EmptyDescription>Nothing is waiting for review.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        {queue.map((item) => (
          <QueueCard key={item.id} item={item} />
        ))}
      </main>
    </div>
  );
}
```

After a successful action React Router reloads the loader, so the handled card leaves the list without extra code. Remove the `queue` export and the mock `QueueItem` interface from `app/mock/data.ts`; nothing else uses them.

- [ ] **Step 8: Verify and commit**

Run: `npx react-router typegen && npm test && npm run typecheck && npm run build`
Expected: all tests pass, no type errors, and the build succeeds.

Run: `npm run dev` and open `/admin` signed out, then signed in as a non-admin.
Expected: an error page reading "Please sign in." and then "Admins only." To see the page itself, make the local user an admin: `npx wrangler d1 execute geobenching --local --command "UPDATE users SET role = 'admin';"` and reload. Expected: "0 benches are waiting for a decision." and the "All clear" panel.

```bash
git add app/.server/reports.ts app/.server/lifecycle.ts app/routes/admin.tsx app/routes/api.benches.report.ts app/routes.ts app/mock/data.ts test/reports.test.ts test/lifecycle.test.ts
git commit -m "feat: add reports, moderation lifecycle and admin review queue"
```

---

### Task 9: Public map page

**Files:**
- Create: `app/lib/maplibre.ts`, `app/lib/format.ts`, `app/components/bench-map.tsx`
- Modify: `app/routes/home.tsx`, `app/mock/data.ts`

**Interfaces:**
- Consumes: `GET /api/benches?bbox=`, `GET /photos/:key/main`, `POST /api/benches/:id/report`; `useUser()`.
- Produces:
  ```ts
  // app/lib/maplibre.ts
  const STYLE_URL: string;
  function loadMapLibre(): Promise<typeof import("maplibre-gl")>;   // registers the worker
  function collapseAttribution(map: Map): void;
  // app/lib/format.ts
  function formatMonth(added: string): string;                      // "2026-11" -> "November 2026"
  // app/components/bench-map.tsx
  interface BenchSummary { id: string; note: string | null; displayName: string; added: string; photoKey: string }
  function BenchMap(props: { selectedId: string | null; onSelect: (bench: BenchSummary) => void }): JSX.Element;
  ```

The approved home screen (`docs/mockups/map-home.png`, `map-drawer.png`) keeps its floating header, its "Add a bench" button and its bottom drawer. This task swaps the eight mock markers for live data with clustering, shows the real photo in the drawer, and adds a reason field to the report button, which the report endpoint requires.

There are no automated tests for this task; it is verified in the browser.

- [ ] **Step 1: Write the shared map helper `app/lib/maplibre.ts`**

```ts
import type { Map as MlMap } from "maplibre-gl";

export const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

/**
 * MapLibre 6 finds its worker relative to its own file, which breaks once Vite bundles it.
 * Let Vite bundle the worker and tell MapLibre where it ended up.
 */
export async function loadMapLibre() {
  const [lib, worker] = await Promise.all([
    import("maplibre-gl"),
    import("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"),
  ]);
  lib.setWorkerUrl(worker.default);
  return lib;
}

/**
 * Starts the attribution collapsed to its "i" button so it does not sit under other controls.
 * Done on load because MapLibre re-expands it during its first resize.
 */
export function collapseAttribution(map: MlMap): void {
  map.once("load", () => {
    const attribution = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
    attribution?.classList.remove("maplibregl-compact-show");
    attribution?.removeAttribute("open");
  });
}
```

- [ ] **Step 2: Move `formatMonth` to `app/lib/format.ts`**

```ts
/** "2026-11" -> "November 2026" */
export function formatMonth(added: string): string {
  const [year, month] = added.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}
```

Remove `formatMonth`, `benches` and `MockBench` from `app/mock/data.ts`.

- [ ] **Step 3: Write `app/components/bench-map.tsx`**

```tsx
import { useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { GeoJSONSource, Map as MlMap, StyleSpecification } from "maplibre-gl";
import { collapseAttribution, loadMapLibre, STYLE_URL } from "~/lib/maplibre";

export interface BenchSummary {
  id: string;
  note: string | null;
  displayName: string;
  added: string;
  photoKey: string;
}

// Map layers cannot read CSS variables. This is emerald-700, the same colour as --primary.
const GREEN = "#047857";
const BLANK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": "#e9ecef" } }],
};
const EMPTY = { type: "FeatureCollection" as const, features: [] };
const selectedFilter = (id: string | null) => ["==", ["get", "id"], id ?? ""] as ["==", ["get", string], string];

export function BenchMap({ selectedId, onSelect }: { selectedId: string | null; onSelect: (bench: BenchSummary) => void }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const onSelectRef = useRef(onSelect);
  const selectedIdRef = useRef(selectedId);
  onSelectRef.current = onSelect;
  selectedIdRef.current = selectedId;
  const [baseMapFailed, setBaseMapFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let map: MlMap | undefined;

    (async () => {
      const lib = await loadMapLibre();
      if (cancelled || !containerRef.current) return;

      const m = new lib.Map({
        container: containerRef.current,
        style: STYLE_URL,
        center: [-2, 54],
        zoom: 5,
        attributionControl: { compact: true },
      });
      map = m;
      mapRef.current = m;
      collapseAttribution(m);
      m.addControl(new lib.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), "bottom-left");

      let styleReady = false;
      let failed = false;
      m.on("error", () => {
        failed = true;
        setBaseMapFailed(true);
        if (!styleReady) m.setStyle(BLANK_STYLE);
      });

      const refresh = async () => {
        const b = m.getBounds();
        const south = Math.max(-90, b.getSouth());
        const north = Math.min(90, b.getNorth());
        const wrap = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;
        const wholeWorld = b.getEast() - b.getWest() >= 360;
        const bbox = wholeWorld ? [-180, south, 180, north] : [wrap(b.getWest()), south, wrap(b.getEast()), north];
        const res = await fetch(`/api/benches?bbox=${bbox.map((n) => n.toFixed(4)).join(",")}`).catch(() => null);
        if (!res?.ok || cancelled) return;
        (m.getSource("benches") as GeoJSONSource | undefined)?.setData(await res.json());
      };

      m.on("style.load", () => {
        styleReady = true;
        m.addSource("benches", { type: "geojson", data: EMPTY, cluster: true, clusterRadius: 40, clusterMaxZoom: 14 });
        m.addLayer({
          id: "clusters", type: "circle", source: "benches", filter: ["has", "point_count"],
          paint: { "circle-color": GREEN, "circle-opacity": 0.85, "circle-radius": ["step", ["get", "point_count"], 16, 10, 20, 50, 26] },
        });
        if (!failed) {
          m.addLayer({
            id: "cluster-count", type: "symbol", source: "benches", filter: ["has", "point_count"],
            layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 13, "text-font": ["Noto Sans Regular"] },
            paint: { "text-color": "#ffffff" },
          });
        }
        m.addLayer({
          id: "bench-selected", type: "circle", source: "benches", filter: selectedFilter(selectedIdRef.current),
          paint: { "circle-color": GREEN, "circle-opacity": 0.3, "circle-radius": 22 },
        });
        m.addLayer({
          id: "bench", type: "circle", source: "benches", filter: ["!", ["has", "point_count"]],
          paint: { "circle-color": GREEN, "circle-radius": 11, "circle-stroke-width": 3, "circle-stroke-color": "#ffffff" },
        });
        refresh();
      });

      m.on("moveend", refresh);

      m.on("click", "clusters", async (event) => {
        const feature = event.features?.[0];
        if (!feature) return;
        const source = m.getSource("benches") as GeoJSONSource;
        const zoom = await source.getClusterExpansionZoom(feature.properties.cluster_id);
        m.easeTo({ center: (feature.geometry as GeoJSON.Point).coordinates as [number, number], zoom });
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
        });
      });

      for (const layer of ["clusters", "bench"]) {
        m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
      }
    })();

    return () => {
      cancelled = true;
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (map?.getLayer("bench-selected")) map.setFilter("bench-selected", selectedFilter(selectedId));
  }, [selectedId]);

  return (
    <>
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

The marker sizes match the mockup's 28px dots. If the `positron` style uses a different font stack, read the `text-font` value from any symbol layer in `https://tiles.openfreemap.org/styles/positron` and use that in `cluster-count`. If TypeScript rejects the `selectedFilter` cast, type its return as `FilterSpecification` from `maplibre-gl`.

- [ ] **Step 4: Replace `app/routes/home.tsx`**

```tsx
import { CameraIcon, FlagIcon } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { AppHeader } from "~/components/app-header";
import { BenchMap, type BenchSummary } from "~/components/bench-map";
import { Button } from "~/components/ui/button";
import { Drawer, DrawerDescription, DrawerFooter, DrawerHeader, DrawerPanel, DrawerPopup, DrawerTitle } from "~/components/ui/drawer";
import { Textarea } from "~/components/ui/textarea";
import { formatMonth } from "~/lib/format";
import { useUser } from "~/lib/session";

export function meta() {
  return [{ title: "GeoBenching" }, { name: "description", content: "A map of benches, one photo at a time." }];
}

type ReportState = "closed" | "open" | "sending" | "sent" | "failed";

export default function Home() {
  const signedIn = useUser() !== null;
  const [selected, setSelected] = useState<BenchSummary | null>(null);
  const [report, setReport] = useState<ReportState>("closed");
  const [reason, setReason] = useState("");

  function select(bench: BenchSummary | null) {
    setReport("closed");
    setReason("");
    setSelected(bench);
  }

  async function sendReport() {
    if (!selected || !reason.trim()) return;
    setReport("sending");
    const res = await fetch(`/api/benches/${selected.id}/report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason }),
    }).catch(() => null);
    setReport(res?.ok ? "sent" : "failed");
  }

  return (
    <div className="relative h-dvh w-full overflow-hidden">
      <AppHeader floating />

      <BenchMap selectedId={selected?.id ?? null} onSelect={select} />

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {signedIn ? (
          <Button size="xl" className="pointer-events-auto h-13 rounded-full px-6 shadow-lg" render={<Link to="/add" />}>
            <CameraIcon />
            Add a bench
          </Button>
        ) : (
          <Button size="xl" className="pointer-events-auto h-13 rounded-full px-6 shadow-lg" render={<a href="/auth/google" />}>
            <CameraIcon />
            Sign in to add a bench
          </Button>
        )}
      </div>

      <Drawer open={selected !== null} onOpenChange={(open) => !open && select(null)}>
        <DrawerPopup showBar className="mx-auto max-w-lg">
          {selected && (
            <>
              <DrawerPanel className="pt-7! pb-0!">
                <img
                  src={`/photos/${selected.photoKey}/main`}
                  alt={selected.note ?? "A bench"}
                  className="aspect-4/3 w-full rounded-xl bg-muted object-cover"
                />
              </DrawerPanel>
              <DrawerHeader>
                <DrawerTitle>{selected.note ?? "A bench"}</DrawerTitle>
                <DrawerDescription>
                  Added by {selected.displayName}, {formatMonth(selected.added)}
                </DrawerDescription>
              </DrawerHeader>
              {signedIn && (
                <DrawerFooter>
                  {report === "closed" && (
                    <Button variant="ghost" size="sm" onClick={() => setReport("open")}>
                      <FlagIcon />
                      Report this bench
                    </Button>
                  )}
                  {report === "sent" && <p className="text-muted-foreground text-sm">Reported, thank you.</p>}
                  {(report === "open" || report === "sending" || report === "failed") && (
                    <div className="flex w-full flex-col gap-2">
                      <Textarea
                        value={reason}
                        maxLength={280}
                        rows={2}
                        placeholder="What is wrong with this bench?"
                        onChange={(event) => setReason(event.target.value)}
                      />
                      {report === "failed" && <p className="text-destructive-foreground text-sm">The report could not be sent. Please try again.</p>}
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" size="sm" onClick={() => setReport("closed")}>
                          Cancel
                        </Button>
                        <Button size="sm" disabled={!reason.trim() || report === "sending"} onClick={sendReport}>
                          Send report
                        </Button>
                      </div>
                    </div>
                  )}
                </DrawerFooter>
              )}
            </>
          )}
        </DrawerPopup>
      </Drawer>
    </div>
  );
}
```

- [ ] **Step 5: Verify in the browser**

Run: `npm run typecheck`
Expected: no errors.

Seed one published bench locally:

```bash
npx wrangler d1 execute geobenching --local --command "INSERT INTO users (id, google_sub, display_name, created_at) VALUES ('seed-user','seed-sub','Seed',0); INSERT INTO benches (id,user_id,lat,lng,note,photo_key,status,created_at) VALUES ('seed-bench','seed-user',51.5074,-0.1278,'Seed bench','00000000-0000-4000-8000-000000000000','published',1763510400000);"
```

Run: `npm run dev` and open `http://localhost:5173` at phone width (390 by 844 in the browser's device toolbar).
Expected: the map loads with the floating header and the "Add a bench" button as in `docs/mockups/map-home.png`; a green marker appears in central London; clicking it opens the drawer with "Seed bench" and "Added by Seed, November 2025" (the photo area is an empty grey box because the seed has no file); signed in, "Report this bench" opens a reason field, and sending a reason shows "Reported, thank you."

Then block `tiles.openfreemap.org` in browser devtools (Network, request blocking) and reload.
Expected: grey background, the banner, and the marker still visible.

Remove the seed: `npx wrangler d1 execute geobenching --local --command "DELETE FROM users WHERE id='seed-user';"`

- [ ] **Step 6: Commit**

```bash
git add app/lib/maplibre.ts app/lib/format.ts app/components/bench-map.tsx app/routes/home.tsx app/mock/data.ts
git commit -m "feat: add public map of published benches"
```

---

### Task 10: Add-a-bench page

**Files:**
- Create: `app/lib/image.ts`, `app/components/pin-picker.tsx`
- Modify: `app/routes/add.tsx`
- Delete: `app/components/map-view.tsx`

**Interfaces:**
- Consumes: `POST /api/benches` (multipart `main`, `thumb`, `lat`, `lng`, `note`), which returns 201 `{ kind: 'created', benchId, status, message }` or an error status with `{ message, resetAt? }`; `requireSignedIn`; `loadMapLibre`, `STYLE_URL`, `collapseAttribution`.
- Produces:
  ```ts
  // app/lib/image.ts
  function readGps(file: Blob): Promise<{ lat: number; lng: number } | null>;
  function resizeToJpeg(file: Blob, maxEdge: number, maxBytes: number): Promise<Blob>;
  function prepareImages(file: Blob): Promise<{ main: Blob; thumb: Blob }>;
  // app/components/pin-picker.tsx
  function PinPicker(props: { pin: { lat: number; lng: number } | null; onPinChange: (pin: { lat: number; lng: number }) => void }): JSX.Element;
  ```

The approved screen (`docs/mockups/add-ready.png`, `sheet2.png`) keeps its three numbered steps, its fixed "Add bench" button and its four result panels. This task replaces the fake submit with the real upload. It is browser-only code (canvas, camera, geolocation), verified by hand.

- [ ] **Step 1: Write `app/lib/image.ts`**

```ts
import exifr from "exifr";

export async function readGps(file: Blob): Promise<{ lat: number; lng: number } | null> {
  try {
    const gps = await exifr.gps(file);
    if (gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude)) {
      return { lat: gps.latitude, lng: gps.longitude };
    }
  } catch {
    // no readable EXIF: fall through
  }
  return null;
}

/** Re-encodes through a canvas, which drops all metadata, and steps quality down until it fits. */
export async function resizeToJpeg(file: Blob, maxEdge: number, maxBytes: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  for (const quality of [0.8, 0.7, 0.6, 0.5, 0.4]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= maxBytes) return blob;
  }
  throw new Error("This photo could not be made small enough to upload.");
}

export async function prepareImages(file: Blob): Promise<{ main: Blob; thumb: Blob }> {
  return {
    main: await resizeToJpeg(file, 1600, 1_500_000),
    thumb: await resizeToJpeg(file, 400, 150_000),
  };
}
```

- [ ] **Step 2: Write `app/components/pin-picker.tsx`**

This replaces `map-view.tsx`, whose bench-marker half is now `bench-map.tsx`.

```tsx
import { useEffect, useRef } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Map as MlMap, Marker } from "maplibre-gl";
import { collapseAttribution, loadMapLibre, STYLE_URL } from "~/lib/maplibre";

type Position = { lat: number; lng: number };

/** A small map with one draggable pin. Tap the map or drag the pin to choose a location. */
export function PinPicker({ pin, onPinChange }: { pin: Position | null; onPinChange: (pin: Position) => void }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const libRef = useRef<typeof import("maplibre-gl") | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const onPinChangeRef = useRef(onPinChange);
  const pinRef = useRef(pin);
  onPinChangeRef.current = onPinChange;
  pinRef.current = pin;

  function place(at: Position) {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib) return;
    if (!markerRef.current) {
      const marker = new lib.Marker({ draggable: true, color: "var(--primary)" }).setLngLat([at.lng, at.lat]).addTo(map);
      marker.on("dragend", () => {
        const moved = marker.getLngLat();
        onPinChangeRef.current({ lat: moved.lat, lng: moved.lng });
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLngLat([at.lng, at.lat]);
    }
    map.easeTo({ center: [at.lng, at.lat], zoom: Math.max(map.getZoom(), 15.5) });
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const lib = await loadMapLibre();
      if (cancelled || !containerRef.current) return;
      libRef.current = lib;
      const start = pinRef.current;
      const map = new lib.Map({
        container: containerRef.current,
        style: STYLE_URL,
        center: start ? [start.lng, start.lat] : [-2, 54],
        zoom: start ? 15.5 : 5,
        attributionControl: { compact: true },
      });
      mapRef.current = map;
      collapseAttribution(map);
      map.on("click", (event) => onPinChangeRef.current({ lat: event.lngLat.lat, lng: event.lngLat.lng }));
      if (pinRef.current) place(pinRef.current);
    })();
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // The map is created once; later pin changes are handled by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (pin) place(pin);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin?.lat, pin?.lng]);

  return <div ref={containerRef} className="size-full" />;
}
```

Delete `app/components/map-view.tsx`.

- [ ] **Step 3: Replace `app/routes/add.tsx`**

The markup below is the approved mockup's. The changes are: a loader that requires sign-in, real photo handling, a location that can be missing, a real upload, and result panels driven by the server's answer.

```tsx
import { CameraIcon, CircleAlertIcon, CircleCheckIcon, CircleXIcon, ClockIcon, HourglassIcon, InfoIcon, MapPinIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { requireSignedIn } from "~/.server/guard";
import { AppHeader } from "~/components/app-header";
import { PinPicker } from "~/components/pin-picker";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Textarea } from "~/components/ui/textarea";
import { prepareImages, readGps } from "~/lib/image";
import type { Route } from "./+types/add";

export function meta() {
  return [{ title: "Add a bench · GeoBenching" }];
}

export function loader({ context }: Route.LoaderArgs) {
  requireSignedIn(context);
  return null;
}

type OutcomeKind = "published" | "pending" | "rejected" | "limit";
type Position = { lat: number; lng: number };

const OUTCOMES: Record<OutcomeKind, { icon: React.ReactNode; title: string; description: string; tone: string }> = {
  published: {
    icon: <CircleCheckIcon />,
    title: "Your bench is on the map",
    description: "Thanks for adding it. Anyone can see it now.",
    tone: "bg-success/10 text-success-foreground",
  },
  pending: {
    icon: <ClockIcon />,
    title: "Waiting for review",
    description: "A moderator will take a look before it appears on the map.",
    tone: "bg-warning/10 text-warning-foreground",
  },
  rejected: {
    icon: <CircleXIcon />,
    title: "Photo not accepted",
    description: "The photo has been removed.",
    tone: "bg-destructive/10 text-destructive-foreground",
  },
  limit: {
    icon: <HourglassIcon />,
    title: "Daily limit reached",
    description: "You can add 20 benches a day.",
    tone: "bg-muted text-muted-foreground",
  },
};

const NOTE_LIMIT = 280;
const LOCATION_SOURCE = { photo: "From your photo", device: "From your device" } as const;

function devicePosition(): Promise<Position | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  });
}

export default function Add() {
  const fileInput = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [pin, setPin] = useState<Position | null>(null);
  const [source, setSource] = useState<keyof typeof LOCATION_SOURCE | "manual" | null>(null);
  const [locating, setLocating] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ kind: OutcomeKind; detail: string | null } | null>(null);

  useEffect(() => () => void (photoUrl && URL.revokeObjectURL(photoUrl)), [photoUrl]);

  async function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    if (!picked) return;
    setFile(picked);
    setPhotoUrl(URL.createObjectURL(picked));
    setError(null);
    setLocating(true);
    const fromPhoto = await readGps(picked);
    const found = fromPhoto ?? (await devicePosition());
    setLocating(false);
    if (found) {
      setPin(found);
      setSource(fromPhoto ? "photo" : "device");
    }
  }

  async function submit() {
    if (!file || !pin) return;
    setBusy(true);
    setError(null);
    try {
      const { main, thumb } = await prepareImages(file);
      const form = new FormData();
      form.set("main", main, "main.jpg");
      form.set("thumb", thumb, "thumb.jpg");
      form.set("lat", String(pin.lat));
      form.set("lng", String(pin.lng));
      form.set("note", note);
      const res = await fetch("/api/benches", { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as { message?: string; status?: "published" | "pending" | "rejected"; resetAt?: number };
      if (res.ok && body.status) {
        setOutcome({ kind: body.status, detail: body.status === "published" ? null : (body.message ?? null) });
      } else if (res.status === 429) {
        const when = body.resetAt
          ? new Date(body.resetAt).toLocaleString("en-GB", { weekday: "long", hour: "2-digit", minute: "2-digit" })
          : null;
        setOutcome({ kind: "limit", detail: when ? `You can add 20 benches a day. You can upload again after ${when}.` : null });
      } else {
        setError(body.message ?? "Something went wrong. Please try again.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (outcome) {
    const result = OUTCOMES[outcome.kind];
    return (
      <div className="min-h-dvh">
        <AppHeader title="Add a bench" />
        <main className="mx-auto flex max-w-2xl flex-col px-4 py-16">
          <Empty>
            <EmptyHeader>
              <EmptyMedia className={`size-14 rounded-full [&_svg]:size-7 ${result.tone}`}>{result.icon}</EmptyMedia>
              <EmptyTitle>{result.title}</EmptyTitle>
              <EmptyDescription>{outcome.detail ?? result.description}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex gap-2">
                <Button render={<Link to="/" />}>Back to the map</Button>
                {outcome.kind !== "limit" && (
                  <Button variant="outline" render={<Link to="/add" reloadDocument />}>
                    Add another
                  </Button>
                )}
              </div>
            </EmptyContent>
          </Empty>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-dvh pb-28">
      <AppHeader title="Add a bench" />
      <input ref={fileInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={onPick} />

      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-5">
        <section className="flex flex-col gap-2">
          <h2 className="font-medium text-sm">1. Photo</h2>
          {photoUrl ? (
            <div className="relative">
              <img src={photoUrl} alt="Your bench" className="aspect-4/3 w-full rounded-xl object-cover" />
              <Button size="sm" variant="outline" className="absolute end-3 bottom-3 shadow-md" disabled={busy} onClick={() => fileInput.current?.click()}>
                <RefreshCwIcon />
                Retake
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="flex aspect-4/3 w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed bg-muted/40 text-muted-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <CameraIcon className="size-7" />
              </span>
              <span className="font-medium text-foreground">Take a photo of the bench</span>
              <span className="text-sm">or choose one from your library</span>
            </button>
          )}
          <Alert variant="info">
            <InfoIcon />
            <AlertDescription>Please avoid photographing people, and think twice before pinning a bench at your own home.</AlertDescription>
          </Alert>
        </section>

        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="font-medium text-sm">2. Location</h2>
            {source && source !== "manual" && (
              <Badge variant="success">
                <MapPinIcon />
                {LOCATION_SOURCE[source]}
              </Badge>
            )}
          </div>
          <div className="h-56 overflow-hidden rounded-xl border">
            <PinPicker
              pin={pin}
              onPinChange={(next) => {
                setPin(next);
                setSource("manual");
              }}
            />
          </div>
          <p className="text-muted-foreground text-sm">
            {locating
              ? "Finding the location…"
              : file && !pin
                ? "We could not find the location. Tap the map to place the pin."
                : "Tap the map or drag the pin to adjust."}
          </p>
        </section>

        <section>
          <Field>
            <FieldLabel>3. Note (optional)</FieldLabel>
            <Textarea
              value={note}
              maxLength={NOTE_LIMIT}
              rows={3}
              disabled={busy}
              placeholder="What makes this bench worth a sit?"
              onChange={(event) => setNote(event.target.value)}
            />
            <FieldDescription className="self-end tabular-nums">
              {note.length}/{NOTE_LIMIT}
            </FieldDescription>
          </Field>
        </section>

        {error && (
          <Alert variant="error">
            <CircleAlertIcon />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </main>

      <div className="fixed inset-x-0 bottom-0 border-t bg-background/90 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto max-w-2xl">
          <Button size="xl" className="w-full" disabled={!file || !pin || busy} loading={busy} onClick={submit}>
            {busy ? "Checking your photo…" : "Add bench"}
          </Button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Verify in the browser**

Run: `npm run typecheck`
Expected: no errors, and `grep -r "map-view\|BenchPhoto" app/routes/add.tsx app/routes/home.tsx` finds nothing.

Run: `npm run dev` (with `FAKE_MODERATION=1` in `.dev.vars`), sign in, open `/add`.

Check each of these:

1. Pick a phone photo that has GPS data. Expected: the pin appears at the photo's location and the badge reads "From your photo".
2. Pick a photo with no GPS data and deny browser location. Expected: "We could not find the location. Tap the map to place the pin.", and the button stays disabled until you tap the map.
3. Submit. Expected: the "Your bench is on the map" panel, and the bench appears on `/` with its photo in the drawer.
4. Download the stored photo from `/photos/<key>/main` and inspect it with an EXIF viewer. Expected: no metadata.
5. Signed out, open `/add`. Expected: redirected to Google sign-in.

- [ ] **Step 5: Commit**

```bash
git add -A app/lib/image.ts app/components app/routes/add.tsx
git commit -m "feat: add bench upload page with in-browser resize and pin picker"
```

---

### Task 11: My benches and account page

**Files:**
- Modify: `app/routes/me.tsx`
- Delete: `app/mock/` (whole directory), `app/components/bench-photo.tsx`

**Interfaces:**
- Consumes: `listByUser`, `setDisplayName`, `removeBench`, `deleteAccount`, `sessionCookie`, `clear`, guards.
- Produces: page `/me` with an action that takes the form field `intent` (`rename` with `displayName`, `deleteBench` with `benchId`, or `deleteAccount`).

The logic is covered by the Task 3 and Task 8 tests; this task wires it to the approved screen (`docs/mockups/sheet3.png`).

- [ ] **Step 1: Replace `app/routes/me.tsx`**

```tsx
import { CameraIcon, ImageOffIcon, Trash2Icon } from "lucide-react";
import { data, Link, redirect, useFetcher, useSubmit } from "react-router";
import { clear, sessionCookie } from "~/.server/auth/cookies";
import { setDisplayName } from "~/.server/auth/users";
import { listByUser } from "~/.server/benches";
import { bindings, requireSameOrigin, requireSignedIn } from "~/.server/guard";
import { deleteAccount, removeBench } from "~/.server/lifecycle";
import { AppHeader } from "~/components/app-header";
import { Alert, AlertDescription } from "~/components/ui/alert";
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
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardPanel, CardTitle } from "~/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import type { Route } from "./+types/me";

export function meta() {
  return [{ title: "My benches · GeoBenching" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireSignedIn(context);
  const benches = await listByUser(bindings().DB, user.id);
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
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const user = requireSignedIn(context);
  const env = bindings();
  const form = await request.formData();

  switch (form.get("intent")) {
    case "rename": {
      const name = form.get("displayName");
      const result = await setDisplayName(env.DB, user.id, typeof name === "string" ? name : "");
      return result.ok ? { saved: true } : data({ error: result.error }, { status: 400 });
    }
    case "deleteBench": {
      const id = form.get("benchId");
      if (typeof id !== "string" || !(await removeBench(env.DB, env.PHOTOS, id, user))) {
        return data({ error: "Bench not found." }, { status: 404 });
      }
      return { deleted: true };
    }
    case "deleteAccount":
      await deleteAccount(env.DB, env.PHOTOS, user.id);
      return redirect("/", { headers: { "Set-Cookie": await clear(sessionCookie) } });
    default:
      return data({ error: "That action could not be carried out." }, { status: 400 });
  }
}

type Bench = Route.ComponentProps["loaderData"]["benches"][number];

const STATUS: Record<Bench["status"], { label: string; variant: "success" | "warning" | "error" }> = {
  published: { label: "On the map", variant: "success" },
  pending: { label: "Waiting for review", variant: "warning" },
  rejected: { label: "Not accepted", variant: "error" },
};

function ConfirmDelete({ trigger, title, description, action, onConfirm }: { trigger: React.ReactElement; title: string; description: string; action: string; onConfirm: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger render={trigger} />
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
          <AlertDialogClose render={<Button variant="destructive" />} onClick={onConfirm}>
            {action}
          </AlertDialogClose>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function BenchRow({ bench }: { bench: Bench }) {
  const fetcher = useFetcher();
  const status = STATUS[bench.status];
  return (
    <li className="flex gap-3 py-4">
      {bench.photoKey ? (
        <img src={`/photos/${bench.photoKey}/thumb`} alt="" className="size-20 shrink-0 rounded-xl bg-muted object-cover" />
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
        <p className="truncate font-medium text-sm">{bench.note ?? "No note"}</p>
        {bench.reason && <p className="text-muted-foreground text-sm">{bench.reason}</p>}
      </div>
      <ConfirmDelete
        trigger={
          <Button aria-label="Delete bench" size="icon" variant="ghost" disabled={fetcher.state !== "idle"}>
            <Trash2Icon />
          </Button>
        }
        title="Delete this bench?"
        description="The bench and its photo will be removed from the map. This cannot be undone."
        action="Delete bench"
        onConfirm={() => fetcher.submit({ intent: "deleteBench", benchId: bench.id }, { method: "post" })}
      />
    </li>
  );
}

export default function Me({ loaderData }: Route.ComponentProps) {
  const { displayName, banned, welcome, benches } = loaderData;
  const rename = useFetcher();
  const submit = useSubmit();
  const renamed = rename.data as { saved?: boolean; error?: string } | undefined;
  const renameNote = renamed?.error ?? (renamed?.saved ? "Saved." : null);

  return (
    <div className="min-h-dvh">
      <AppHeader title="My benches" />
      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-5">
        {welcome && (
          <Alert variant="info">
            <AlertDescription>
              Welcome to GeoBenching. Your display name is shown publicly next to your benches. Change it below if you would like.
            </AlertDescription>
          </Alert>
        )}
        {banned && (
          <Alert variant="error">
            <AlertDescription>This account has been suspended. You can still delete it below.</AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Display name</CardTitle>
            <CardDescription>Shown publicly next to the benches you add.</CardDescription>
          </CardHeader>
          <CardPanel>
            <rename.Form method="post" className="flex items-end gap-2">
              <input type="hidden" name="intent" value="rename" />
              <Field className="flex-1">
                <FieldLabel className="sr-only">Display name</FieldLabel>
                <Input name="displayName" defaultValue={displayName} maxLength={40} required />
                {renameNote && <FieldDescription>{renameNote}</FieldDescription>}
              </Field>
              <Button type="submit" variant="outline" disabled={rename.state !== "idle"} className={renameNote ? "mb-7" : undefined}>
                Save
              </Button>
            </rename.Form>
          </CardPanel>
        </Card>

        <section>
          <div className="flex items-center justify-between">
            <h2 className="font-heading font-semibold text-lg">
              Benches <span className="font-normal text-muted-foreground">{benches.length}</span>
            </h2>
            <Button size="sm" render={<Link to="/add" />}>
              <CameraIcon />
              Add a bench
            </Button>
          </div>
          {benches.length === 0 ? (
            <Empty className="py-12">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CameraIcon />
                </EmptyMedia>
                <EmptyTitle>No benches yet</EmptyTitle>
                <EmptyDescription>Find a good one and add it to the map.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button render={<Link to="/add" />}>Add your first bench</Button>
              </EmptyContent>
            </Empty>
          ) : (
            <ul className="divide-y">
              {benches.map((bench) => (
                <BenchRow key={bench.id} bench={bench} />
              ))}
            </ul>
          )}
        </section>

        <Card>
          <CardHeader>
            <CardTitle>Delete account</CardTitle>
            <CardDescription>Removes your account, all your benches and all your photos.</CardDescription>
          </CardHeader>
          <CardFooter>
            <ConfirmDelete
              trigger={<Button variant="destructive-outline">Delete my account</Button>}
              title="Delete your account?"
              description="Your account, all your benches and all your photos will be deleted. This cannot be undone."
              action="Delete account"
              onConfirm={() => submit({ intent: "deleteAccount" }, { method: "post" })}
            />
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}
```

Suspended users can still reach this page so that they can delete their account.

- [ ] **Step 2: Remove the last of the mockup scaffolding**

Delete the `app/mock/` directory and `app/components/bench-photo.tsx`.

Run: `grep -rn "mock/\|bench-photo\|map-view" app`
Expected: no matches.

Run: `npm test && npm run typecheck && npm run build`
Expected: all tests pass, no type errors, and the build succeeds.

- [ ] **Step 3: Verify in the browser**

Run: `npm run dev`, sign in, open `/me`.

1. Change the display name. Expected: "Saved." and the header avatar shows the new initial without a reload.
2. Submit an empty name by removing `required` in devtools. Expected: the validation error message under the field.
3. Delete a bench. Expected: it leaves the list and the map, and `/photos/<key>/thumb` returns 404.
4. Delete the account. Expected: redirected to `/`, signed out, and signing in again creates a fresh account that lands on `/me?welcome=1` with the welcome notice.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat: add account page for display name, own benches and account deletion"
```

---

### Task 12: Deploy and end-to-end check

**Files:**
- Modify: `wrangler.jsonc` (real `database_id`), `README.md` (replace the scaffold's template text)

**Interfaces:**
- Consumes: everything above.
- Produces: the live site.

Every command here acts on the user's Cloudflare and Google accounts. Confirm with the user before running each one.

- [ ] **Step 1: Create the Cloudflare resources**

```bash
npx wrangler login
npx wrangler d1 create geobenching
npx wrangler r2 bucket create geobenching-photos
```

Copy the `database_id` printed by `d1 create` into `wrangler.jsonc`, replacing the all-zero id.

- [ ] **Step 2: Apply the schema and set secrets**

```bash
npx wrangler d1 migrations apply geobenching --remote
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

Do not set `FAKE_MODERATION` in production.

- [ ] **Step 3: Deploy**

Run: `npm test && npm run deploy`
Expected: all tests pass, and wrangler prints the site URL (`https://geobenching.<subdomain>.workers.dev`).

- [ ] **Step 4: Register the production redirect URI**

Ask the user to add `https://<site URL>/auth/google/callback` to the Google OAuth client's authorised redirect URIs.

- [ ] **Step 5: Make the user an admin**

After the user has signed in once on the live site:

```bash
npx wrangler d1 execute geobenching --remote --command "SELECT id, display_name FROM users;"
npx wrangler d1 execute geobenching --remote --command "UPDATE users SET role = 'admin' WHERE id = '<their id>';"
```

- [ ] **Step 6: End-to-end check on a real phone (with the user)**

On both iOS Safari and Android Chrome if available:

1. Sign in with Google. Expected: lands on `/me?welcome=1`.
2. `/add`: the camera opens, the pin lands near the real location, and a real bench photo publishes within about 20 seconds.
3. The bench appears on the public map in a signed-out browser.
4. A photo of something that is not a bench is held for review and appears in `/admin`; approving it publishes it.
5. Reporting a bench from two different accounts removes it from the map and puts it in `/admin`.
6. The browser console on the live site shows no Content Security Policy errors on `/`, `/add`, `/me` and `/admin`.
7. `npx wrangler tail` shows no "exceeded CPU" errors during an upload or a page load. If it does, tell the user: the options are the Workers Paid plan or, for uploads, sending the thumbnail to moderation instead of the main image.

- [ ] **Step 7: Replace `README.md`**

```markdown
# GeoBenching

A map of benches, built from geolocated phone photos.

- Design: `docs/superpowers/specs/2026-11-19-geobenching-design.md`
- Screen designs: `docs/mockups/`
- Stack: React Router on Cloudflare Workers, coss ui, D1, R2, Workers AI, MapLibre with OpenFreeMap tiles

## Local development

1. `npm install`
2. Create `.dev.vars` with `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `FAKE_MODERATION=1`
3. `npm run db:local`
4. `npm run dev`

## Tests

`npm test` runs the server modules inside the Workers runtime against local D1 and R2.

## Deploy

`npm run deploy`. Apply new migrations first with `npx wrangler d1 migrations apply geobenching --remote`.

## Admin

Make a user an admin with:
`npx wrangler d1 execute geobenching --remote --command "UPDATE users SET role = 'admin' WHERE id = '<id>';"`
```

- [ ] **Step 8: Commit and push**

```bash
git add -A
git commit -m "chore: configure production database and add README"
git push
```
