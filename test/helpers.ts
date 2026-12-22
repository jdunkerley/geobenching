import { env } from 'cloudflare:workers';
import { vi } from 'vitest';
import { insertBench, setBenchStatus } from '../app/.server/benches';
import { CLEAN } from '../app/.server/moderation/fake';
import { photoObjectKey } from '../app/.server/photos';
import type { BenchStatus, Moderator, Role, User, Verdict } from '../app/.server/types';

export async function makeUser(overrides: Partial<{ role: Role; banned: boolean; displayName: string }> = {}): Promise<User> {
	const user: User = {
		id: crypto.randomUUID(),
		displayName: overrides.displayName ?? 'Tester',
		role: overrides.role ?? 'user',
		banned: overrides.banned ?? false
	};
	await env.DB.prepare('INSERT INTO users (id, google_sub, display_name, role, banned, created_at) VALUES (?, ?, ?, ?, ?, ?)')
		.bind(user.id, `sub-${user.id}`, user.displayName, user.role, user.banned ? 1 : 0, Date.now())
		.run();
	return user;
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** Builds a structurally valid JPEG. The pixel data is nonsense; only the structure matters. */
export function buildJpeg(
	opts: { width?: number; height?: number; exif?: boolean; comment?: boolean; trailing?: number[]; pad?: number } = {}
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
		0xff,
		0xd8,
		...seg(0xe0, [...ascii('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
		...(opts.exif ? seg(0xe1, ascii('Exif\0\0GPS:51.5,-0.1')) : []),
		...(opts.comment ? seg(0xfe, ascii('secret-comment')) : []),
		...seg(0xdb, new Array(65).fill(1)),
		...seg(0xc0, [8, h >> 8, h & 0xff, w >> 8, w & 0xff, 1, 1, 0x11, 0]),
		...seg(0xc4, new Array(20).fill(0)),
		...seg(0xda, [1, 1, 0, 0, 63, 0]),
		0x12,
		0xff,
		0x00,
		0x34,
		0xff,
		0xd0,
		0x56
	];
	const tail = [0xff, 0xd9, ...(opts.trailing ?? [])];
	const out = new Uint8Array(head.length + (opts.pad ?? 0) + tail.length);
	out.set(head, 0);
	out.fill(0x55, head.length, head.length + (opts.pad ?? 0));
	out.set(tail, head.length + (opts.pad ?? 0));
	return out;
}

/** A bench row in the given status, with no photo objects in R2. Created 2026-11-19 at lat 1, lng 1. */
export async function makeBench(status: BenchStatus = 'published', owner?: User): Promise<{ id: string; photoKey: string; owner: User }> {
	const user = owner ?? (await makeUser({ displayName: 'Owner' }));
	const id = crypto.randomUUID();
	const photoKey = crypto.randomUUID();
	await insertBench(env.DB, { id, userId: user.id, lat: 1, lng: 1, note: 'A bench', photoKey, now: Date.UTC(2026, 10, 19) });
	if (status !== 'pending') await setBenchStatus(env.DB, id, status, null);
	return { id, photoKey, owner: user };
}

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
