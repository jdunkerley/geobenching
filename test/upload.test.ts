import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import { getBench } from '../app/.server/benches';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { getPhoto } from '../app/.server/photos';
import { UPLOADS_PER_DAY } from '../app/.server/ratelimit';
import { subjectKeyOfUser } from '../app/.server/subject';
import type { Moderator } from '../app/.server/types';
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

/** Runs fn with console.error silenced, for tests that deliberately trigger a logged failure. */
const quietly = async <T>(fn: () => Promise<T>): Promise<T> => {
	const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		return await fn();
	} finally {
		spy.mockRestore();
	}
};

/** Reads the image width from the SOF0 segment of a JPEG built by buildJpeg. */
const jpegWidth = (jpeg: Uint8Array) => {
	const i = jpeg.findIndex((_, k) => jpeg[k] === 0xff && jpeg[k + 1] === 0xc0);
	return (jpeg[i + 7] << 8) | jpeg[i + 8];
};

/** Records every R2 key written and deleted, delegating to the real bucket unless overridden. */
const recordingBucket = (overrides: { delete?: R2Bucket['delete'] } = {}) => {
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
};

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

	it('moderates both the main image and the thumbnail', async () => {
		const user = await makeUser();
		const moderator = new FakeModerator(CLEAN);
		const result = await createBench(deps(moderator), user, input());
		expect(result).toMatchObject({ kind: 'created', status: 'published' });
		expect(moderator.calls).toBe(2);
	});

	it('rejects when only the thumbnail is unsafe', async () => {
		const user = await makeUser();
		const moderator: Moderator = { moderate: async (jpeg) => ({ ...CLEAN, unsafe: jpegWidth(jpeg) === 400 }) };
		const result = await createBench(deps(moderator), user, input());
		if (result.kind !== 'created') throw new Error(result.message);
		expect(result.status).toBe('rejected');
		expect((await getBench(env.DB, result.benchId))!.status).toBe('rejected');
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

	it('marks a rejected bench as rejected even when deleting its photos fails', async () => {
		const user = await makeUser();
		const { bucket } = recordingBucket({
			delete: async () => {
				throw new Error('R2 delete down');
			}
		});
		const result = await quietly(() =>
			createBench({ db: env.DB, bucket, moderator: new FakeModerator({ ...CLEAN, unsafe: true }) }, user, input())
		);
		if (result.kind !== 'created') throw new Error(result.message);
		expect(result).toMatchObject({ kind: 'created', status: 'rejected' });
		expect((await getBench(env.DB, result.benchId))!.status).toBe('rejected');
	});

	it('holds a photo that is not a bench', async () => {
		const user = await makeUser();
		const result = await createBench(deps(new FakeModerator({ ...CLEAN, isBench: false })), user, input());
		expect(result).toMatchObject({ kind: 'created', status: 'pending' });
	});

	it('holds the photo when moderation fails, and never publishes', async () => {
		const user = await makeUser();
		const result = await quietly(() => createBench(deps(new FakeModerator(new Error('AI down'))), user, input()));
		if (result.kind !== 'created') throw new Error(result.message);
		expect(result.status).toBe('pending');
		expect((await getBench(env.DB, result.benchId))!.status).toBe('pending');
	});

	it('removes both photos and creates no row when the bench insert fails', async () => {
		const user = await makeUser();
		const { bucket, puts, deletes } = recordingBucket();
		const db = {
			prepare: (sql: string) => {
				if (sql.includes('INSERT INTO benches')) throw new Error('D1 down');
				return env.DB.prepare(sql);
			}
		} as unknown as D1Database;
		const result = await quietly(() => createBench({ db, bucket, moderator: new FakeModerator(CLEAN) }, user, input()));
		expect(result).toMatchObject({ kind: 'error', httpStatus: 500 });
		expect(puts.length).toBe(2);
		for (const key of puts) expect(deletes).toContain(key);
		const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM benches WHERE user_id = ?').bind(user.id).first<{ n: number }>();
		expect(count!.n).toBe(0);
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

	it('uses an upload slot for created benches but not for invalid input or storage failures', async () => {
		const user = await makeUser();
		const key = (await subjectKeyOfUser(env.DB, user.id))!;
		const slots = async () =>
			(await env.DB.prepare('SELECT COUNT(*) AS n FROM uploads WHERE subject_key = ?').bind(key).first<{ n: number }>())!.n;

		await createBench(deps(), user, input({ lat: 91 }));
		const brokenBucket = {
			put: async () => {
				throw new Error('R2 down');
			},
			delete: async () => {}
		} as unknown as R2Bucket;
		await quietly(() => createBench({ db: env.DB, bucket: brokenBucket, moderator: new FakeModerator(CLEAN) }, user, input()));
		expect(await slots()).toBe(0);

		await createBench(deps(new FakeModerator({ ...CLEAN, unsafe: true })), user, input());
		await createBench(deps(new FakeModerator({ ...CLEAN, isBench: false })), user, input());
		await createBench(deps(), user, input());
		expect(await slots()).toBe(3);
	});

	it('stores coordinates rounded to 5 decimal places', async () => {
		const user = await makeUser();
		const result = await createBench(deps(), user, input({ lat: 51.123456789, lng: -0.987654321 }));
		if (result.kind !== 'created') throw new Error(result.message);
		expect(await getBench(env.DB, result.benchId)).toMatchObject({ lat: 51.12346, lng: -0.98765 });
	});

	it('returns 500 and creates no row when storage fails', async () => {
		const user = await makeUser();
		const brokenBucket = {
			put: async () => {
				throw new Error('R2 down');
			},
			delete: async () => {}
		} as unknown as R2Bucket;
		const result = await quietly(() =>
			createBench({ db: env.DB, bucket: brokenBucket, moderator: new FakeModerator(CLEAN) }, user, input())
		);
		expect(result).toMatchObject({ kind: 'error', httpStatus: 500 });
		const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM benches WHERE user_id = ?').bind(user.id).first<{ n: number }>();
		expect(count!.n).toBe(0);
	});
});
