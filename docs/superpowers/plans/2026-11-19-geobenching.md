# GeoBenching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build GeoBenching v1: signed-in users upload a geolocated bench photo from their phone, an automated check moderates it, and everyone can browse published benches on a map.

**Architecture:** One SvelteKit app deployed as a Cloudflare Worker. All business logic lives in small server modules under `src/lib/server/` that take their dependencies (`D1Database`, `R2Bucket`, `Moderator`) as arguments, so they are tested directly inside the Workers runtime. Route files are thin wrappers that authenticate, parse input and call those modules.

**Tech Stack:** SvelteKit (Svelte 5), `@sveltejs/adapter-cloudflare`, Cloudflare D1, R2 and Workers AI, `arctic` (Google OAuth), MapLibre GL JS with OpenFreeMap tiles, `exifr`, Vitest 4.1+ with `@cloudflare/vitest-plugin`.

**Spec:** `docs/superpowers/specs/2026-11-19-geobenching-design.md`. Read it before starting any task.

## Global Constraints

- Free Workers plan: about 10ms CPU per request. Never decode or re-encode images in the Worker.
- Timestamps are integer milliseconds since the epoch (`Date.now()`).
- Never store the user's email address or Google profile picture. OAuth scopes are `openid` and `profile` only.
- Upload limits: 20 uploads per user per 24 hours; main photo at most 1,500,000 bytes and 1600px longest edge; thumbnail at most 150,000 bytes and 400px longest edge; note at most 280 characters; display name 1 to 40 characters.
- A bench with 2 or more reports returns to `pending`.
- Sessions last 30 days. Cookie name `session`, flags `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`.
- An upload never becomes `published` without a moderation verdict.
- Publicly exposed bench data: photo, location, note, display name, and month and year added (`YYYY-MM`). Never expose full timestamps or user ids.
- Files under `src/lib/server/` must use relative imports only (no `$lib`, `$env` or `$app`), except `guard.ts`. The test runner does not load the SvelteKit plugin.
- User-supplied text (notes, display names, report reasons) is only ever rendered through Svelte text interpolation or `textContent`. Never `{@html}` or `innerHTML`.
- Tests must not rely on a clean database. Create fresh users and benches with random ids in each test and assert only on those.
- UK English in user-facing copy.

## Deviations from the spec (already applied to the spec file)

- Bench deletion and all admin operations use SvelteKit form actions on `/me` and `/admin` instead of `DELETE /api/benches/:id`. Form actions get SvelteKit's built-in cross-site request check.
- Integration tests exercise the server modules (upload, photo access, reports, lifecycle) against real local D1 and R2, not the HTTP route files. The route files contain no logic beyond parsing and delegation.

## Verified tooling facts (checked against Cloudflare docs on 2026-11-19)

- The test integration is the `cloudflareTest()` Vite plugin from `@cloudflare/vitest-plugin`, and it requires `vitest@^4.1.0`. The older `defineWorkersConfig` API is not documented any more.
- Tests import bindings with `import { env } from "cloudflare:workers"`. Helpers such as `applyD1Migrations` come from `"cloudflare:test"`. `readD1Migrations` comes from `"@cloudflare/vitest-plugin"`.
- Workers AI vision models that are current: `@cf/meta/llama-4-scout-17b-16e-instruct` (supports `response_format` and `guided_json`) and `@cf/google/gemma-4-26b-a4b-it`. `@cf/llava-hf/llava-1.5-7b-hf` is being retired; do not use it.
- **Not confirmed by the docs:** the exact shape for passing an image inside `messages`. Task 6 begins with a trial that settles this.
- Workers AI free allowance: 10,000 Neurons per day.

## File map

```
migrations/0001_init.sql               schema
wrangler.jsonc                         Worker config and bindings
vitest.config.ts                       Workers-runtime test config
test/apply-migrations.ts               applies migrations before tests
test/helpers.ts                        makeUser, buildJpeg
test/*.test.ts                         one test file per server module
scripts/moderation-trial.mjs           manual trial of the vision model
src/app.d.ts                           Locals and Platform types
src/hooks.server.ts                    session -> locals.user, headers
src/lib/server/types.ts                User, Bench, Verdict, Moderator
src/lib/server/jpeg.ts                 sanitiseJpeg (pure)
src/lib/server/auth/session.ts         session create/validate/invalidate
src/lib/server/auth/users.ts           upsertGoogleUser, setDisplayName
src/lib/server/auth/google.ts          arctic Google client factory
src/lib/server/benches.ts              all bench SQL
src/lib/server/ratelimit.ts            checkUploadLimit
src/lib/server/photos.ts               R2 put/get/delete
src/lib/server/moderation/decide.ts    verdict -> status
src/lib/server/moderation/fake.ts      FakeModerator
src/lib/server/moderation/parse.ts     parseVerdict (pure)
src/lib/server/moderation/workers-ai.ts WorkersAiModerator
src/lib/server/moderation/index.ts     getModerator(env)
src/lib/server/upload.ts               createBench
src/lib/server/access.ts               canViewPhoto, servePhoto
src/lib/server/reports.ts              reportBench
src/lib/server/lifecycle.ts            removeBench, approve, reject, banUser, deleteAccount
src/lib/server/guard.ts                requireUser, requireAdmin, requireSameOrigin, bindings
src/lib/client/image.ts                readGps, resizeToJpeg, prepareImages
src/lib/components/Map.svelte          public map
src/lib/components/PinPicker.svelte    location picker
src/routes/+layout.server.ts, +layout.svelte
src/routes/+page.svelte                map page
src/routes/add/+page.server.ts, +page.svelte
src/routes/me/+page.server.ts, +page.svelte
src/routes/admin/+page.server.ts, +page.svelte
src/routes/auth/google/+server.ts
src/routes/auth/google/callback/+server.ts
src/routes/auth/logout/+server.ts
src/routes/api/benches/+server.ts      GET (GeoJSON), POST (upload)
src/routes/api/benches/[id]/report/+server.ts
src/routes/photos/[key]/[size]/+server.ts
```

---

### Task 1: Scaffold, schema and test harness

**Files:**
- Create: SvelteKit scaffold, `wrangler.jsonc`, `migrations/0001_init.sql`, `vitest.config.ts`, `test/apply-migrations.ts`, `test/tsconfig.json`, `test/env.d.ts`, `test/helpers.ts`, `test/schema.test.ts`, `src/lib/server/types.ts`
- Modify: `svelte.config.js`, `src/app.d.ts`, `package.json`, `.gitignore`

**Interfaces:**
- Produces: types `User`, `Role`, `Bench`, `BenchStatus`, `Verdict`, `Moderator`, `PhotoSize` from `src/lib/server/types.ts`; test helpers `makeUser(overrides?) => Promise<User>` and `buildJpeg(opts?) => Uint8Array` from `test/helpers.ts`; bindings `DB` and `PHOTOS` available in tests via `env`.

- [ ] **Step 1: Scaffold the app in the existing repo root**

```bash
npx sv create . --template minimal --types ts --no-add-ons --install npm
npm i -D @sveltejs/adapter-cloudflare wrangler vitest@^4.1.0 @cloudflare/vitest-plugin
npm i arctic maplibre-gl exifr
```

If `sv create` asks about the non-empty directory, continue (only `docs/` exists). If its flags have changed, choose: minimal template, TypeScript, no add-ons, npm.

- [ ] **Step 2: Configure the adapter and Content Security Policy**

Replace `svelte.config.js`:

```js
import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

const TILES = 'https://tiles.openfreemap.org';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: vitePreprocess(),
	kit: {
		adapter: adapter(),
		csp: {
			directives: {
				'default-src': ['self'],
				'script-src': ['self'],
				'style-src': ['self', 'unsafe-inline'],
				'img-src': ['self', 'data:', 'blob:', TILES],
				'connect-src': ['self', TILES],
				'worker-src': ['self', 'blob:'],
				'child-src': ['blob:'],
				'frame-ancestors': ['none'],
				'base-uri': ['self'],
				'form-action': ['self', 'https://accounts.google.com']
			}
		}
	}
};

export default config;
```

- [ ] **Step 3: Write `wrangler.jsonc`**

```jsonc
{
	"$schema": "node_modules/wrangler/config-schema.json",
	"name": "geobenching",
	"main": ".svelte-kit/cloudflare/_worker.js",
	"compatibility_date": "2026-11-01",
	"compatibility_flags": ["nodejs_compat"],
	"assets": { "binding": "ASSETS", "directory": ".svelte-kit/cloudflare" },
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

The all-zero `database_id` works for local development. Task 12 replaces it with the real id.

- [ ] **Step 4: Write the migration `migrations/0001_init.sql`**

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

- [ ] **Step 5: Write shared types `src/lib/server/types.ts`**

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

- [ ] **Step 6: Type the platform in `src/app.d.ts`**

Run `npx wrangler types src/worker-configuration.d.ts` (generates the `Env` interface from `wrangler.jsonc`), then replace `src/app.d.ts`:

```ts
import type { User } from './lib/server/types';

declare global {
	namespace App {
		interface Locals {
			user: User | null;
		}
		interface Platform {
			env: Env & {
				GOOGLE_CLIENT_ID: string;
				GOOGLE_CLIENT_SECRET: string;
				FAKE_MODERATION?: string;
			};
		}
	}
}

export {};
```

- [ ] **Step 7: Write the test config**

`vitest.config.ts`:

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
					compatibilityDate: '2026-11-01',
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
	"compilerOptions": { "types": ["@cloudflare/vitest-plugin/types"] },
	"include": ["./**/*.ts", "../src/worker-configuration.d.ts", "../src/lib/server/**/*.ts"]
}
```

If the plugin complains that no entry point is set, add `main: './test/empty-worker.ts'` beside `miniflare` and create that file containing `export default { fetch: () => new Response('ok') };`. The inline option names (`d1Databases`, `r2Buckets`) are Miniflare `WorkerOptions`; if one is rejected, check https://developers.cloudflare.com/workers/testing/vitest-integration/configuration/.

- [ ] **Step 8: Write test helpers `test/helpers.ts`**

```ts
import { env } from 'cloudflare:workers';
import type { Role, User } from '../src/lib/server/types';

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

- [ ] **Step 9: Write a schema smoke test `test/schema.test.ts`**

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

- [ ] **Step 10: Add scripts and ignore rules**

In `package.json` `scripts`, add:

```json
"test": "vitest run",
"db:local": "wrangler d1 migrations apply geobenching --local",
"deploy": "npm run build && wrangler deploy"
```

Append to `.gitignore`:

```
.wrangler
.dev.vars
```

- [ ] **Step 11: Run the tests and the build**

Run: `npm test`
Expected: 1 test passes.

Run: `npm run build`
Expected: build succeeds and writes `.svelte-kit/cloudflare/_worker.js`.

- [ ] **Step 12: Commit**

```bash
git add -A
git commit -m "chore: scaffold SvelteKit on Cloudflare with schema and test harness"
```

---

### Task 2: JPEG sanitiser

**Files:**
- Create: `src/lib/server/jpeg.ts`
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
import { sanitiseJpeg } from '../src/lib/server/jpeg';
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
Expected: FAIL, cannot resolve `../src/lib/server/jpeg`.

- [ ] **Step 3: Implement `src/lib/server/jpeg.ts`**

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
git add src/lib/server/jpeg.ts test/jpeg.test.ts
git commit -m "feat: add JPEG sanitiser that validates structure and strips metadata"
```

---

### Task 3: Sessions, users and Google sign-in

**Files:**
- Create: `src/lib/server/auth/session.ts`, `src/lib/server/auth/users.ts`, `src/lib/server/auth/google.ts`, `src/lib/server/guard.ts`, `src/hooks.server.ts`, `src/routes/auth/google/+server.ts`, `src/routes/auth/google/callback/+server.ts`, `src/routes/auth/logout/+server.ts`, `src/routes/+layout.server.ts`, `src/routes/+layout.svelte`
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
  // guard.ts
  function bindings(event: RequestEvent): App.Platform['env'];
  function requireUser(event: RequestEvent): User;      // throws 401, or 403 if banned
  function requireAdmin(event: RequestEvent): User;     // throws 401 or 403
  function requireSameOrigin(event: RequestEvent): void; // throws 403
  ```
- `event.locals.user` is set on every request.

- [ ] **Step 1: Write failing tests**

`test/session.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { SESSION_MS, createSession, invalidateSession, validateSession } from '../src/lib/server/auth/session';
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
import { setDisplayName, upsertGoogleUser } from '../src/lib/server/auth/users';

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

- [ ] **Step 3: Implement `src/lib/server/auth/session.ts`**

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

- [ ] **Step 4: Implement `src/lib/server/auth/users.ts`**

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

- [ ] **Step 6: Implement the guard and hook**

`src/lib/server/guard.ts`:

```ts
import { error, type RequestEvent } from '@sveltejs/kit';
import type { User } from './types';

export function bindings(event: RequestEvent): App.Platform['env'] {
	const env = event.platform?.env;
	if (!env) throw error(500, 'Platform bindings unavailable');
	return env;
}

export function requireUser(event: RequestEvent): User {
	const user = event.locals.user;
	if (!user) throw error(401, 'Please sign in.');
	if (user.banned) throw error(403, 'This account has been suspended.');
	return user;
}

export function requireAdmin(event: RequestEvent): User {
	const user = requireUser(event);
	if (user.role !== 'admin') throw error(403, 'Admins only.');
	return user;
}

export function requireSameOrigin(event: RequestEvent): void {
	if (event.request.headers.get('origin') !== event.url.origin) {
		throw error(403, 'Cross-site request blocked.');
	}
}
```

`src/hooks.server.ts`:

```ts
import type { Handle } from '@sveltejs/kit';
import { SESSION_COOKIE, validateSession } from '$lib/server/auth/session';

export const handle: Handle = async ({ event, resolve }) => {
	const token = event.cookies.get(SESSION_COOKIE);
	const db = event.platform?.env.DB;
	event.locals.user = token && db ? await validateSession(db, token) : null;

	const response = await resolve(event);
	response.headers.set('X-Content-Type-Options', 'nosniff');
	response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	return response;
};
```

- [ ] **Step 7: Implement the OAuth routes**

`src/lib/server/auth/google.ts`:

```ts
import { Google } from 'arctic';

export function googleClient(clientId: string, clientSecret: string, origin: string): Google {
	return new Google(clientId, clientSecret, `${origin}/auth/google/callback`);
}
```

`src/routes/auth/google/+server.ts`:

```ts
import { redirect } from '@sveltejs/kit';
import { generateCodeVerifier, generateState } from 'arctic';
import { googleClient } from '$lib/server/auth/google';
import { bindings } from '$lib/server/guard';
import type { RequestHandler } from './$types';

const TEN_MINUTES = 600;

export const GET: RequestHandler = async (event) => {
	const env = bindings(event);
	const state = generateState();
	const verifier = generateCodeVerifier();
	const url = googleClient(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, event.url.origin).createAuthorizationURL(
		state,
		verifier,
		['openid', 'profile']
	);
	const cookie = { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: TEN_MINUTES } as const;
	event.cookies.set('oauth_state', state, cookie);
	event.cookies.set('oauth_verifier', verifier, cookie);
	throw redirect(302, url.toString());
};
```

`src/routes/auth/google/callback/+server.ts`:

```ts
import { error, redirect } from '@sveltejs/kit';
import { decodeIdToken } from 'arctic';
import { googleClient } from '$lib/server/auth/google';
import { SESSION_COOKIE, createSession } from '$lib/server/auth/session';
import { upsertGoogleUser } from '$lib/server/auth/users';
import { bindings } from '$lib/server/guard';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
	const env = bindings(event);
	const code = event.url.searchParams.get('code');
	const state = event.url.searchParams.get('state');
	const storedState = event.cookies.get('oauth_state');
	const verifier = event.cookies.get('oauth_verifier');
	event.cookies.delete('oauth_state', { path: '/' });
	event.cookies.delete('oauth_verifier', { path: '/' });
	if (!code || !state || !storedState || !verifier || state !== storedState) {
		throw error(400, 'Sign-in failed. Please try again.');
	}

	let claims: { sub: string; given_name?: string };
	try {
		const tokens = await googleClient(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, event.url.origin).validateAuthorizationCode(
			code,
			verifier
		);
		claims = decodeIdToken(tokens.idToken()) as { sub: string; given_name?: string };
	} catch {
		throw error(400, 'Sign-in failed. Please try again.');
	}

	const { user, created } = await upsertGoogleUser(env.DB, claims.sub, claims.given_name ?? '');
	const { token, expiresAt } = await createSession(env.DB, user.id);
	event.cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		secure: true,
		sameSite: 'lax',
		expires: new Date(expiresAt)
	});
	throw redirect(302, created ? '/me?welcome=1' : '/');
};
```

`src/routes/auth/logout/+server.ts`:

```ts
import { redirect } from '@sveltejs/kit';
import { SESSION_COOKIE, invalidateSession } from '$lib/server/auth/session';
import { bindings } from '$lib/server/guard';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
	const token = event.cookies.get(SESSION_COOKIE);
	if (token) await invalidateSession(bindings(event).DB, token);
	event.cookies.delete(SESSION_COOKIE, { path: '/' });
	throw redirect(303, '/');
};
```

- [ ] **Step 8: Add the layout**

`src/routes/+layout.server.ts`:

```ts
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => ({
	user: locals.user ? { displayName: locals.user.displayName, role: locals.user.role } : null
});
```

`src/routes/+layout.svelte`:

```svelte
<script lang="ts">
	let { data, children } = $props();
</script>

<nav>
	<a href="/"><strong>GeoBenching</strong></a>
	<span class="spacer"></span>
	{#if data.user}
		<a href="/add">Add a bench</a>
		<a href="/me">{data.user.displayName}</a>
		{#if data.user.role === 'admin'}<a href="/admin">Admin</a>{/if}
		<form method="POST" action="/auth/logout"><button>Sign out</button></form>
	{:else}
		<a href="/auth/google" data-sveltekit-reload>Sign in with Google</a>
	{/if}
</nav>

<main>{@render children()}</main>

<style>
	:global(body) { margin: 0; font-family: system-ui, sans-serif; }
	nav { display: flex; gap: 1rem; align-items: center; padding: 0.5rem 1rem; height: 2.5rem; border-bottom: 1px solid #ddd; }
	.spacer { flex: 1; }
	nav form { margin: 0; }
	main { height: calc(100dvh - 3.6rem); overflow: auto; }
</style>
```

- [ ] **Step 9: Manual check of sign-in (needs the user)**

Ask the user to create a Google OAuth client (Google Cloud Console, APIs and Services, Credentials, OAuth client ID, type "Web application") with the authorised redirect URI `http://localhost:5173/auth/google/callback`, then create `.dev.vars`:

```
GOOGLE_CLIENT_ID=<client id>
GOOGLE_CLIENT_SECRET=<client secret>
FAKE_MODERATION=1
```

Run: `npm run db:local` then `npm run dev`, open `http://localhost:5173`, sign in.
Expected: redirected to `/me?welcome=1` (a 404 until Task 11), and after going to `/` the nav shows the display name and "Sign out". Sign out returns the nav to "Sign in with Google".

If the user cannot do this now, continue and record the check as outstanding for Task 12.

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "feat: add Google sign-in with hashed server-side sessions"
```

---

### Task 4: Bench repository and upload rate limit

**Files:**
- Create: `src/lib/server/benches.ts`, `src/lib/server/ratelimit.ts`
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
} from '../src/lib/server/benches';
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
import { insertBench } from '../src/lib/server/benches';
import { UPLOADS_PER_DAY, checkUploadLimit } from '../src/lib/server/ratelimit';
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

- [ ] **Step 3: Implement `src/lib/server/benches.ts`**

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

- [ ] **Step 4: Implement `src/lib/server/ratelimit.ts`**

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
git add src/lib/server/benches.ts src/lib/server/ratelimit.ts test/benches.test.ts test/ratelimit.test.ts
git commit -m "feat: add bench repository and per-user upload rate limit"
```

---

### Task 5: Photo store, verdict mapping and the upload service

**Files:**
- Create: `src/lib/server/photos.ts`, `src/lib/server/moderation/decide.ts`, `src/lib/server/moderation/fake.ts`, `src/lib/server/upload.ts`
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
import { decide } from '../src/lib/server/moderation/decide';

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
import { getBench } from '../src/lib/server/benches';
import { CLEAN, FakeModerator } from '../src/lib/server/moderation/fake';
import { getPhoto } from '../src/lib/server/photos';
import { UPLOADS_PER_DAY } from '../src/lib/server/ratelimit';
import { createBench, type UploadInput } from '../src/lib/server/upload';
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

- [ ] **Step 3: Implement `src/lib/server/photos.ts`**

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

`src/lib/server/moderation/decide.ts`:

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

`src/lib/server/moderation/fake.ts`:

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

- [ ] **Step 5: Implement `src/lib/server/upload.ts`**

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
git add src/lib/server/photos.ts src/lib/server/moderation src/lib/server/upload.ts test/decide.test.ts test/upload.test.ts
git commit -m "feat: add upload service with sanitising, storage and moderation outcome"
```

---

### Task 6: Workers AI moderator

**Files:**
- Create: `scripts/moderation-trial.mjs`, `src/lib/server/moderation/parse.ts`, `src/lib/server/moderation/workers-ai.ts`, `src/lib/server/moderation/index.ts`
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
import { parseVerdict } from '../src/lib/server/moderation/parse';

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

- [ ] **Step 4: Run to verify failure, then implement `src/lib/server/moderation/parse.ts`**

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

- [ ] **Step 5: Implement `src/lib/server/moderation/workers-ai.ts`**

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

- [ ] **Step 6: Implement `src/lib/server/moderation/index.ts`**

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
git add scripts/moderation-trial.mjs src/lib/server/moderation test/parse-verdict.test.ts
git commit -m "feat: add Workers AI moderator (trialled with <model id>)"
```

---

### Task 7: Photo access rules and the public API routes

**Files:**
- Create: `src/lib/server/access.ts`, `src/routes/photos/[key]/[size]/+server.ts`, `src/routes/api/benches/+server.ts`
- Test: `test/access.test.ts`

**Interfaces:**
- Consumes: `getBenchByPhotoKey`, `listPublishedInBox`, `getPhoto`, `createBench`, `getModerator`, `bindings`, `requireUser`, `requireSameOrigin`.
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
import { canViewPhoto, servePhoto } from '../src/lib/server/access';
import { getBench, setBenchStatus } from '../src/lib/server/benches';
import { CLEAN, FakeModerator } from '../src/lib/server/moderation/fake';
import { createBench } from '../src/lib/server/upload';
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

- [ ] **Step 2: Run to verify failure, then implement `src/lib/server/access.ts`**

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

- [ ] **Step 3: Add the photo route `src/routes/photos/[key]/[size]/+server.ts`**

```ts
import { servePhoto } from '$lib/server/access';
import { bindings } from '$lib/server/guard';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
	const env = bindings(event);
	return servePhoto(env.DB, env.PHOTOS, event.locals.user, event.params.key, event.params.size);
};
```

- [ ] **Step 4: Add the benches API `src/routes/api/benches/+server.ts`**

```ts
import { error, json } from '@sveltejs/kit';
import { listPublishedInBox } from '$lib/server/benches';
import { bindings, requireSameOrigin, requireUser } from '$lib/server/guard';
import { getModerator } from '$lib/server/moderation';
import { createBench } from '$lib/server/upload';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
	const parts = (event.url.searchParams.get('bbox') ?? '').split(',').map(Number);
	const [w, s, e, n] = parts;
	const valid =
		parts.length === 4 &&
		parts.every(Number.isFinite) &&
		s < n && s >= -90 && n <= 90 &&
		w >= -180 && w <= 180 && e >= -180 && e <= 180;
	if (!valid) throw error(400, 'bbox must be w,s,e,n in degrees.');

	const benches = await listPublishedInBox(bindings(event).DB, { w, s, e, n });
	return json(
		{
			type: 'FeatureCollection',
			features: benches.map((b) => ({
				type: 'Feature',
				geometry: { type: 'Point', coordinates: [b.lng, b.lat] },
				properties: { id: b.id, note: b.note, displayName: b.displayName, added: b.added, photoKey: b.photoKey }
			}))
		},
		{ headers: { 'cache-control': 'public, max-age=60' } }
	);
};

export const POST: RequestHandler = async (event) => {
	requireSameOrigin(event);
	const user = requireUser(event);
	const env = bindings(event);

	const form = await event.request.formData();
	const main = form.get('main');
	const thumb = form.get('thumb');
	if (!(main instanceof File) || !(thumb instanceof File)) throw error(400, 'Photo missing.');
	const noteField = form.get('note');

	const result = await createBench(
		{ db: env.DB, bucket: env.PHOTOS, moderator: getModerator(env) },
		user,
		{
			main: new Uint8Array(await main.arrayBuffer()),
			thumb: new Uint8Array(await thumb.arrayBuffer()),
			lat: Number(form.get('lat')),
			lng: Number(form.get('lng')),
			note: typeof noteField === 'string' ? noteField : null
		}
	);

	if (result.kind === 'error') {
		return json({ message: result.message, resetAt: result.resetAt }, { status: result.httpStatus });
	}
	return json(result, { status: 201 });
};
```

- [ ] **Step 5: Verify the build and the endpoint**

Run: `npm run build`
Expected: succeeds with no type errors.

Run: `npm run dev`, then `curl "http://localhost:5173/api/benches?bbox=-10,49,2,61"`
Expected: `{"type":"FeatureCollection","features":[]}`.

Run: `curl -i "http://localhost:5173/api/benches?bbox=1,2,3"`
Expected: status 400.

- [ ] **Step 6: Commit**

```bash
git add src/lib/server/access.ts src/routes/photos src/routes/api test/access.test.ts
git commit -m "feat: add photo access rules, GeoJSON endpoint and upload endpoint"
```

---

### Task 8: Reports, moderation lifecycle and the admin page

**Files:**
- Create: `src/lib/server/reports.ts`, `src/lib/server/lifecycle.ts`, `src/routes/api/benches/[id]/report/+server.ts`, `src/routes/admin/+page.server.ts`, `src/routes/admin/+page.svelte`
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

- [ ] **Step 1: Write failing tests**

`test/reports.test.ts`:

```ts
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { getBench, insertBench, setBenchStatus } from '../src/lib/server/benches';
import { listQueue, reportBench } from '../src/lib/server/reports';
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
import { createSession, validateSession } from '../src/lib/server/auth/session';
import { getBench, listByUser } from '../src/lib/server/benches';
import { approveBench, banUser, deleteAccount, rejectBench, removeBench } from '../src/lib/server/lifecycle';
import { CLEAN, FakeModerator } from '../src/lib/server/moderation/fake';
import { getPhoto } from '../src/lib/server/photos';
import { reportBench } from '../src/lib/server/reports';
import type { User } from '../src/lib/server/types';
import { createBench } from '../src/lib/server/upload';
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

- [ ] **Step 3: Implement `src/lib/server/reports.ts`**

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

- [ ] **Step 4: Implement `src/lib/server/lifecycle.ts`**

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

- [ ] **Step 6: Add the report route `src/routes/api/benches/[id]/report/+server.ts`**

```ts
import { error, json } from '@sveltejs/kit';
import { bindings, requireSameOrigin, requireUser } from '$lib/server/guard';
import { reportBench } from '$lib/server/reports';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
	requireSameOrigin(event);
	const user = requireUser(event);
	const body = (await event.request.json().catch(() => null)) as { reason?: unknown } | null;
	const reason = typeof body?.reason === 'string' ? body.reason : '';
	const outcome = await reportBench(bindings(event).DB, event.params.id, user, reason);
	if (outcome === 'not_found') throw error(404, 'Bench not found.');
	if (outcome === 'invalid_reason') throw error(400, 'Please give a reason of up to 280 characters.');
	return json({ outcome });
};
```

- [ ] **Step 7: Add the admin page**

`src/routes/admin/+page.server.ts`:

```ts
import { fail } from '@sveltejs/kit';
import { bindings, requireAdmin } from '$lib/server/guard';
import { approveBench, banUser, rejectBench } from '$lib/server/lifecycle';
import { listQueue } from '$lib/server/reports';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	requireAdmin(event);
	return { queue: await listQueue(bindings(event).DB) };
};

async function field(request: Request, name: string): Promise<string | null> {
	const value = (await request.formData()).get(name);
	return typeof value === 'string' && value ? value : null;
}

export const actions: Actions = {
	approve: async (event) => {
		requireAdmin(event);
		const id = await field(event.request, 'benchId');
		if (!id) return fail(400);
		await approveBench(bindings(event).DB, id);
	},
	reject: async (event) => {
		requireAdmin(event);
		const id = await field(event.request, 'benchId');
		if (!id) return fail(400);
		const env = bindings(event);
		await rejectBench(env.DB, env.PHOTOS, id);
	},
	ban: async (event) => {
		const admin = requireAdmin(event);
		const id = await field(event.request, 'userId');
		if (!id || id === admin.id) return fail(400);
		const env = bindings(event);
		await banUser(env.DB, env.PHOTOS, id);
	}
};
```

`src/routes/admin/+page.svelte`:

```svelte
<script lang="ts">
	let { data } = $props();
</script>

<h1>Review queue</h1>

{#if data.queue.length === 0}
	<p>Nothing is waiting for review.</p>
{/if}

{#each data.queue as item (item.id)}
	<article>
		<a href="/photos/{item.photoKey}/main" target="_blank" rel="noopener">
			<img src="/photos/{item.photoKey}/thumb" alt="Submitted bench" width="200" />
		</a>
		<div>
			<p><strong>{item.ownerName}</strong></p>
			{#if item.note}<p>{item.note}</p>{/if}
			{#if item.moderationReason}<p>Held because: {item.moderationReason}</p>{/if}
			{#each item.reportReasons as reason}<p>Report: {reason}</p>{/each}
			<form method="POST">
				<input type="hidden" name="benchId" value={item.id} />
				<input type="hidden" name="userId" value={item.ownerId} />
				<button formaction="?/approve">Approve</button>
				<button formaction="?/reject">Reject</button>
				<button formaction="?/ban">Ban uploader</button>
			</form>
		</div>
	</article>
{/each}

<style>
	h1, p { margin: 0.5rem 1rem; }
	article { display: flex; gap: 1rem; padding: 1rem; border-bottom: 1px solid #ddd; }
	button { margin-right: 0.5rem; }
</style>
```

- [ ] **Step 8: Verify and commit**

Run: `npm test && npm run build`
Expected: all tests pass and the build succeeds.

```bash
git add src/lib/server/reports.ts src/lib/server/lifecycle.ts src/routes/admin src/routes/api/benches/\[id\] test/reports.test.ts test/lifecycle.test.ts
git commit -m "feat: add reports, moderation lifecycle and admin review queue"
```

---

### Task 9: Public map page

**Files:**
- Create: `src/lib/components/Map.svelte`
- Modify: `src/routes/+page.svelte`

**Interfaces:**
- Consumes: `GET /api/benches?bbox=`, `GET /photos/:key/thumb`, `POST /api/benches/:id/report`; layout data `user`.
- Produces: `<Map signedIn={boolean} />`.

There are no automated tests for this task; it is verified in the browser.

- [ ] **Step 1: Write `src/lib/components/Map.svelte`**

```svelte
<script lang="ts">
	import { onMount } from 'svelte';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import type { GeoJSONSource, Map as MlMap, StyleSpecification } from 'maplibre-gl';

	let { signedIn = false }: { signedIn?: boolean } = $props();

	const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
	const BLANK_STYLE: StyleSpecification = {
		version: 8,
		sources: {},
		layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e9ecef' } }]
	};
	const EMPTY = { type: 'FeatureCollection' as const, features: [] };

	let container: HTMLDivElement;
	let baseMapFailed = $state(false);

	type Props = { id: string; note: string | null; displayName: string; added: string; photoKey: string };

	function popupContent(p: Props): HTMLElement {
		const root = document.createElement('div');
		const img = document.createElement('img');
		img.src = `/photos/${p.photoKey}/thumb`;
		img.alt = 'Bench';
		img.style.cssText = 'width:200px;max-width:100%;display:block';
		const link = document.createElement('a');
		link.href = `/photos/${p.photoKey}/main`;
		link.target = '_blank';
		link.rel = 'noopener';
		link.append(img);
		root.append(link);
		if (p.note) {
			const note = document.createElement('p');
			note.textContent = p.note;
			root.append(note);
		}
		const by = document.createElement('p');
		by.textContent = `Added by ${p.displayName}, ${p.added}`;
		root.append(by);
		if (signedIn) {
			const report = document.createElement('button');
			report.textContent = 'Report';
			report.addEventListener('click', async () => {
				const reason = window.prompt('Why are you reporting this bench?');
				if (!reason) return;
				const res = await fetch(`/api/benches/${p.id}/report`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ reason })
				});
				report.textContent = res.ok ? 'Reported, thank you' : 'Could not report';
				report.disabled = true;
			});
			root.append(report);
		}
		return root;
	}

	onMount(() => {
		let map: MlMap | undefined;
		let cancelled = false;

		(async () => {
			const maplibregl = (await import('maplibre-gl')).default;
			if (cancelled) return;

			map = new maplibregl.Map({ container, style: STYLE_URL, center: [-2, 54], zoom: 5 });
			map.addControl(new maplibregl.NavigationControl(), 'top-right');
			map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'top-right');

			let styleReady = false;
			map.on('error', () => {
				baseMapFailed = true;
				if (!styleReady) map!.setStyle(BLANK_STYLE);
			});

			const refresh = async () => {
				const b = map!.getBounds();
				const south = Math.max(-90, b.getSouth());
				const north = Math.min(90, b.getNorth());
				const wrap = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;
				const wholeWorld = b.getEast() - b.getWest() >= 360;
				const bbox = wholeWorld
					? [-180, south, 180, north]
					: [wrap(b.getWest()), south, wrap(b.getEast()), north];
				const res = await fetch(`/api/benches?bbox=${bbox.map((n) => n.toFixed(4)).join(',')}`);
				if (!res.ok) return;
				(map!.getSource('benches') as GeoJSONSource | undefined)?.setData(await res.json());
			};

			map.on('style.load', () => {
				styleReady = true;
				const m = map!;
				m.addSource('benches', { type: 'geojson', data: EMPTY, cluster: true, clusterRadius: 40, clusterMaxZoom: 14 });
				m.addLayer({
					id: 'clusters', type: 'circle', source: 'benches', filter: ['has', 'point_count'],
					paint: { 'circle-color': '#2f6f4f', 'circle-opacity': 0.85, 'circle-radius': ['step', ['get', 'point_count'], 14, 10, 18, 50, 24] }
				});
				if (!baseMapFailed) {
					m.addLayer({
						id: 'cluster-count', type: 'symbol', source: 'benches', filter: ['has', 'point_count'],
						layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 12, 'text-font': ['Noto Sans Regular'] },
						paint: { 'text-color': '#ffffff' }
					});
				}
				m.addLayer({
					id: 'bench', type: 'circle', source: 'benches', filter: ['!', ['has', 'point_count']],
					paint: { 'circle-color': '#2f6f4f', 'circle-radius': 7, 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff' }
				});
				refresh();
			});

			map.on('moveend', refresh);

			map.on('click', 'clusters', async (e) => {
				const feature = e.features?.[0];
				if (!feature) return;
				const source = map!.getSource('benches') as GeoJSONSource;
				const zoom = await source.getClusterExpansionZoom(feature.properties!.cluster_id);
				map!.easeTo({ center: (feature.geometry as GeoJSON.Point).coordinates as [number, number], zoom });
			});

			map.on('click', 'bench', (e) => {
				const feature = e.features?.[0];
				if (!feature) return;
				new maplibregl.Popup({ maxWidth: '240px' })
					.setLngLat((feature.geometry as GeoJSON.Point).coordinates as [number, number])
					.setDOMContent(popupContent(feature.properties as Props))
					.addTo(map!);
			});

			for (const layer of ['clusters', 'bench']) {
				map.on('mouseenter', layer, () => (map!.getCanvas().style.cursor = 'pointer'));
				map.on('mouseleave', layer, () => (map!.getCanvas().style.cursor = ''));
			}
		})();

		return () => {
			cancelled = true;
			map?.remove();
		};
	});
</script>

{#if baseMapFailed}
	<p class="banner">The base map is unavailable right now. Benches are still shown.</p>
{/if}
<div class="map" bind:this={container}></div>

<style>
	.map { width: 100%; height: 100%; }
	.banner { position: absolute; z-index: 2; margin: 0.5rem; padding: 0.5rem 0.75rem; background: #fff3cd; border-radius: 4px; }
</style>
```

If the `liberty` style uses a different font stack, read the `text-font` value from any symbol layer in `https://tiles.openfreemap.org/styles/liberty` and use that in `cluster-count`.

- [ ] **Step 2: Use it on the home page `src/routes/+page.svelte`**

```svelte
<script lang="ts">
	import Map from '$lib/components/Map.svelte';
	let { data } = $props();
</script>

<svelte:head><title>GeoBenching</title></svelte:head>

<Map signedIn={data.user !== null} />
```

- [ ] **Step 3: Verify in the browser**

Seed one published bench locally:

```bash
npx wrangler d1 execute geobenching --local --command "INSERT INTO users (id, google_sub, display_name, created_at) VALUES ('seed-user','seed-sub','Seed',0); INSERT INTO benches (id,user_id,lat,lng,note,photo_key,status,created_at) VALUES ('seed-bench','seed-user',51.5074,-0.1278,'Seed bench','00000000-0000-4000-8000-000000000000','published',1763510400000);"
```

Run: `npm run dev` and open `http://localhost:5173`.
Expected: the map loads; a marker appears in central London; clicking it shows "Seed bench" and "Added by Seed, 2025-11" (the photo is a broken image because the seed has no file); the browser console shows no Content Security Policy errors.

Then block `tiles.openfreemap.org` in browser devtools (Network, request blocking) and reload.
Expected: grey background, the banner, and the marker still visible.

Remove the seed: `npx wrangler d1 execute geobenching --local --command "DELETE FROM users WHERE id='seed-user';"`

- [ ] **Step 4: Commit**

```bash
git add src/lib/components/Map.svelte src/routes/+page.svelte
git commit -m "feat: add public map of published benches"
```

---

### Task 10: Add-a-bench page

**Files:**
- Create: `src/lib/client/image.ts`, `src/lib/components/PinPicker.svelte`, `src/routes/add/+page.server.ts`, `src/routes/add/+page.svelte`

**Interfaces:**
- Consumes: `POST /api/benches` (multipart `main`, `thumb`, `lat`, `lng`, `note`), which returns 201 `{ kind: 'created', benchId, status, message }` or an error status with `{ message, resetAt? }`.
- Produces:
  ```ts
  // image.ts
  function readGps(file: Blob): Promise<{ lat: number; lng: number } | null>;
  function resizeToJpeg(file: Blob, maxEdge: number, maxBytes: number): Promise<Blob>;
  function prepareImages(file: Blob): Promise<{ main: Blob; thumb: Blob }>;
  ```
  `<PinPicker bind:position />` where `position` is `{ lat: number; lng: number } | null`.

This is browser-only code (canvas, camera, geolocation); it is verified by hand.

- [ ] **Step 1: Write `src/lib/client/image.ts`**

```ts
import exifr from 'exifr';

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
	const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
	const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(bitmap.width * scale));
	canvas.height = Math.max(1, Math.round(bitmap.height * scale));
	canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();

	for (const quality of [0.8, 0.7, 0.6, 0.5, 0.4]) {
		const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
		if (blob && blob.size <= maxBytes) return blob;
	}
	throw new Error('This photo could not be made small enough to upload.');
}

export async function prepareImages(file: Blob): Promise<{ main: Blob; thumb: Blob }> {
	return {
		main: await resizeToJpeg(file, 1600, 1_500_000),
		thumb: await resizeToJpeg(file, 400, 150_000)
	};
}
```

- [ ] **Step 2: Write `src/lib/components/PinPicker.svelte`**

```svelte
<script lang="ts">
	import { onMount } from 'svelte';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import type { Map as MlMap, Marker } from 'maplibre-gl';

	let { position = $bindable<{ lat: number; lng: number } | null>(null) } = $props();

	let container: HTMLDivElement;
	let map: MlMap | undefined;
	let marker: Marker | undefined;
	let lib: typeof import('maplibre-gl').default | undefined;

	function place(p: { lat: number; lng: number }, recentre: boolean) {
		if (!map || !lib) return;
		if (!marker) {
			marker = new lib.Marker({ draggable: true }).setLngLat([p.lng, p.lat]).addTo(map);
			marker.on('dragend', () => {
				const at = marker!.getLngLat();
				position = { lat: at.lat, lng: at.lng };
			});
		} else {
			marker.setLngLat([p.lng, p.lat]);
		}
		if (recentre) map.jumpTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 16) });
	}

	$effect(() => {
		if (position) place(position, true);
	});

	onMount(() => {
		let cancelled = false;
		(async () => {
			lib = (await import('maplibre-gl')).default;
			if (cancelled) return;
			map = new lib.Map({
				container,
				style: 'https://tiles.openfreemap.org/styles/liberty',
				center: position ? [position.lng, position.lat] : [-2, 54],
				zoom: position ? 16 : 5
			});
			map.addControl(new lib.NavigationControl(), 'top-right');
			map.on('click', (e) => {
				position = { lat: e.lngLat.lat, lng: e.lngLat.lng };
			});
			if (position) place(position, false);
		})();
		return () => {
			cancelled = true;
			map?.remove();
		};
	});
</script>

<div class="picker" bind:this={container}></div>

<style>
	.picker { width: 100%; height: 40dvh; min-height: 240px; }
</style>
```

- [ ] **Step 3: Write `src/routes/add/+page.server.ts`**

```ts
import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	if (!locals.user) throw redirect(302, '/auth/google');
	return {};
};
```

- [ ] **Step 4: Write `src/routes/add/+page.svelte`**

```svelte
<script lang="ts">
	import { prepareImages, readGps } from '$lib/client/image';
	import PinPicker from '$lib/components/PinPicker.svelte';

	let file = $state<File | null>(null);
	let previewUrl = $state<string | null>(null);
	let position = $state<{ lat: number; lng: number } | null>(null);
	let note = $state('');
	let busy = $state(false);
	let message = $state('');
	let done = $state<'published' | 'pending' | 'rejected' | null>(null);

	function browserPosition(): Promise<{ lat: number; lng: number } | null> {
		return new Promise((resolve) => {
			if (!navigator.geolocation) return resolve(null);
			navigator.geolocation.getCurrentPosition(
				(p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
				() => resolve(null),
				{ enableHighAccuracy: true, timeout: 10_000 }
			);
		});
	}

	async function onPick(event: Event) {
		const picked = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
		file = picked;
		message = '';
		done = null;
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = picked ? URL.createObjectURL(picked) : null;
		if (!picked) return;
		const found = (await readGps(picked)) ?? (await browserPosition());
		if (found) position = found;
		else message = 'We could not find your location. Tap the map to place the pin.';
	}

	async function submit() {
		if (!file || !position) return;
		busy = true;
		message = '';
		try {
			const { main, thumb } = await prepareImages(file);
			const form = new FormData();
			form.set('main', main, 'main.jpg');
			form.set('thumb', thumb, 'thumb.jpg');
			form.set('lat', String(position.lat));
			form.set('lng', String(position.lng));
			form.set('note', note);
			const res = await fetch('/api/benches', { method: 'POST', body: form });
			const body = (await res.json()) as { message?: string; status?: typeof done; resetAt?: number };
			if (res.ok) {
				done = body.status ?? null;
				message = body.message ?? '';
			} else if (res.status === 429 && body.resetAt) {
				message = `${body.message} You can upload again after ${new Date(body.resetAt).toLocaleString()}.`;
			} else {
				message = body.message ?? 'Something went wrong. Please try again.';
			}
		} catch (err) {
			message = err instanceof Error ? err.message : 'Something went wrong. Please try again.';
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Add a bench</title></svelte:head>

<section>
	<h1>Add a bench</h1>
	<p class="notice">
		Please avoid photographing people, and think twice before pinning a bench at your own home.
	</p>

	{#if done}
		<p class="result">{message}</p>
		<p><a href="/">Back to the map</a> or <a href="/add" data-sveltekit-reload>add another</a>.</p>
	{:else}
		<label>
			Photo
			<input type="file" accept="image/*" capture="environment" onchange={onPick} disabled={busy} />
		</label>
		{#if previewUrl}<img class="preview" src={previewUrl} alt="Your bench" />{/if}

		<p>Location: tap the map or drag the pin to adjust.</p>
		<PinPicker bind:position />

		<label>
			Note (optional)
			<textarea bind:value={note} maxlength="280" rows="2" disabled={busy}></textarea>
		</label>

		<button onclick={submit} disabled={busy || !file || !position}>
			{busy ? 'Uploading…' : 'Add bench'}
		</button>
		{#if message}<p class="message">{message}</p>{/if}
	{/if}
</section>

<style>
	section { max-width: 40rem; margin: 0 auto; padding: 1rem; display: grid; gap: 0.75rem; }
	label { display: grid; gap: 0.25rem; }
	.preview { max-width: 100%; max-height: 30dvh; object-fit: contain; }
	.notice { background: #eef6f1; padding: 0.5rem 0.75rem; border-radius: 4px; }
	button { padding: 0.75rem; font-size: 1rem; }
</style>
```

- [ ] **Step 5: Verify in the browser**

Run: `npm run dev` (with `FAKE_MODERATION=1` in `.dev.vars`), sign in, open `/add`.

Check each of these:

1. Pick a phone photo that has GPS data. Expected: the pin appears at the photo's location.
2. Pick a photo with no GPS data and deny browser location. Expected: the "could not find your location" message, and the button stays disabled until you tap the map.
3. Submit. Expected: "Your bench is on the map." and the bench appears on `/` with its photo.
4. Download the stored photo from `/photos/<key>/main` and inspect it with an EXIF viewer. Expected: no metadata.
5. Signed out, open `/add`. Expected: redirected to Google sign-in.

- [ ] **Step 6: Commit**

```bash
git add src/lib/client src/lib/components/PinPicker.svelte src/routes/add
git commit -m "feat: add bench upload page with in-browser resize and pin picker"
```

---

### Task 11: My benches and account page

**Files:**
- Create: `src/routes/me/+page.server.ts`, `src/routes/me/+page.svelte`

**Interfaces:**
- Consumes: `listByUser`, `setDisplayName`, `removeBench`, `deleteAccount`, `SESSION_COOKIE`, guards.
- Produces: page `/me` with form actions `?/rename`, `?/deleteBench`, `?/deleteAccount`.

The logic is covered by the Task 3 and Task 8 tests; this task wires it to a page.

- [ ] **Step 1: Write `src/routes/me/+page.server.ts`**

```ts
import { fail, redirect } from '@sveltejs/kit';
import { SESSION_COOKIE } from '$lib/server/auth/session';
import { setDisplayName } from '$lib/server/auth/users';
import { listByUser } from '$lib/server/benches';
import { bindings } from '$lib/server/guard';
import { deleteAccount, removeBench } from '$lib/server/lifecycle';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const user = event.locals.user;
	if (!user) throw redirect(302, '/auth/google');
	const benches = await listByUser(bindings(event).DB, user.id);
	return {
		displayName: user.displayName,
		banned: user.banned,
		welcome: event.url.searchParams.has('welcome'),
		benches: benches.map((b) => ({
			id: b.id,
			note: b.note,
			status: b.status,
			moderationReason: b.moderationReason,
			photoKey: b.status === 'rejected' ? null : b.photoKey,
			added: new Date(b.createdAt).toISOString().slice(0, 10)
		}))
	};
};

export const actions: Actions = {
	rename: async (event) => {
		const user = event.locals.user;
		if (!user) throw redirect(302, '/auth/google');
		const name = (await event.request.formData()).get('displayName');
		const result = await setDisplayName(bindings(event).DB, user.id, typeof name === 'string' ? name : '');
		if (!result.ok) return fail(400, { error: result.error });
		return { saved: true };
	},
	deleteBench: async (event) => {
		const user = event.locals.user;
		if (!user) throw redirect(302, '/auth/google');
		const id = (await event.request.formData()).get('benchId');
		if (typeof id !== 'string') return fail(400, { error: 'Bench missing.' });
		const env = bindings(event);
		if (!(await removeBench(env.DB, env.PHOTOS, id, user))) return fail(404, { error: 'Bench not found.' });
		return { deleted: true };
	},
	deleteAccount: async (event) => {
		const user = event.locals.user;
		if (!user) throw redirect(302, '/auth/google');
		const env = bindings(event);
		await deleteAccount(env.DB, env.PHOTOS, user.id);
		event.cookies.delete(SESSION_COOKIE, { path: '/' });
		throw redirect(303, '/');
	}
};
```

Suspended users can still reach this page so that they can delete their account.

- [ ] **Step 2: Write `src/routes/me/+page.svelte`**

```svelte
<script lang="ts">
	let { data, form } = $props();
	const labels = { published: 'On the map', pending: 'Waiting for review', rejected: 'Not accepted' } as const;

	function confirmSubmit(text: string) {
		return (event: SubmitEvent) => {
			if (!window.confirm(text)) event.preventDefault();
		};
	}
</script>

<svelte:head><title>My benches</title></svelte:head>

<section>
	{#if data.welcome}
		<p class="notice">Welcome to GeoBenching. Your display name is shown publicly next to your benches. Change it below if you would like.</p>
	{/if}
	{#if data.banned}<p class="notice">This account has been suspended.</p>{/if}
	{#if form?.error}<p class="error">{form.error}</p>{/if}

	<h1>Display name</h1>
	<form method="POST" action="?/rename">
		<input name="displayName" value={data.displayName} minlength="1" maxlength="40" required />
		<button>Save</button>
		{#if form?.saved}<span>Saved.</span>{/if}
	</form>

	<h1>My benches</h1>
	{#if data.benches.length === 0}<p>You have not added any benches yet. <a href="/add">Add one.</a></p>{/if}
	{#each data.benches as bench (bench.id)}
		<article>
			{#if bench.photoKey}
				<img src="/photos/{bench.photoKey}/thumb" alt="Bench" width="120" />
			{:else}
				<div class="missing">Photo removed</div>
			{/if}
			<div>
				<p><strong>{labels[bench.status]}</strong>, added {bench.added}</p>
				{#if bench.moderationReason}<p>{bench.moderationReason}</p>{/if}
				{#if bench.note}<p>{bench.note}</p>{/if}
				<form method="POST" action="?/deleteBench" onsubmit={confirmSubmit('Delete this bench and its photo?')}>
					<input type="hidden" name="benchId" value={bench.id} />
					<button>Delete</button>
				</form>
			</div>
		</article>
	{/each}

	<h1>Delete account</h1>
	<form method="POST" action="?/deleteAccount" onsubmit={confirmSubmit('Delete your account, all your benches and all your photos? This cannot be undone.')}>
		<button class="danger">Delete my account</button>
	</form>
</section>

<style>
	section { max-width: 40rem; margin: 0 auto; padding: 1rem; }
	article { display: flex; gap: 1rem; padding: 0.75rem 0; border-bottom: 1px solid #ddd; }
	article p { margin: 0 0 0.25rem; }
	.missing { width: 120px; height: 90px; display: grid; place-items: center; background: #eee; font-size: 0.8rem; }
	.notice { background: #eef6f1; padding: 0.5rem 0.75rem; border-radius: 4px; }
	.error { color: #b00020; }
	.danger { color: #b00020; }
</style>
```

- [ ] **Step 3: Verify in the browser**

Run: `npm run dev`, sign in, open `/me`.

1. Change the display name. Expected: "Saved." and the nav shows the new name after reload.
2. Submit an empty name by removing `required` in devtools. Expected: the validation error message.
3. Delete a bench. Expected: it leaves the list and the map, and `/photos/<key>/thumb` returns 404.
4. Delete the account. Expected: redirected to `/`, signed out, and signing in again creates a fresh account that lands on `/me?welcome=1`.

- [ ] **Step 4: Commit**

```bash
git add src/routes/me
git commit -m "feat: add account page for display name, own benches and account deletion"
```

---

### Task 12: Deploy and end-to-end check

**Files:**
- Modify: `wrangler.jsonc` (real `database_id`)
- Create: `README.md`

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
6. `npx wrangler tail` shows no "exceeded CPU" errors during an upload. If it does, tell the user: the options are the Workers Paid plan or sending the thumbnail to moderation instead of the main image.

- [ ] **Step 7: Write `README.md`**

```markdown
# GeoBenching

A map of benches, built from geolocated phone photos.

- Design: `docs/superpowers/specs/2026-11-19-geobenching-design.md`
- Stack: SvelteKit on Cloudflare Workers, D1, R2, Workers AI, MapLibre with OpenFreeMap tiles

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
