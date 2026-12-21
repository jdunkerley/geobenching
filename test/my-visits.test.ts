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
		expect(rows.get(pending.id)).toMatchObject({ benchPhotoKey: null, note: null, benchStatus: null });
		expect(rows.get(rejected.id)).toMatchObject({ benchPhotoKey: null, note: null, benchStatus: null });
		expect(rows.get(ownPending.id)).toMatchObject({ benchPhotoKey: ownPending.photoKey, benchStatus: 'pending' });

		const json = JSON.stringify([...rows.values()]);
		expect(json).not.toContain(pending.photoKey);
		expect(json).not.toContain(rejected.photoKey);
		expect(json).not.toContain(pending.owner.id);
		expect(json).not.toContain('rejected');
	});

	it('sends the status and reason of a held visit photo but never its key', async () => {
		const visitor = await makeUser();
		const bench = await visited(visitor, 'published');
		const photoKey = crypto.randomUUID();
		await env.DB.prepare('UPDATE visits SET photo_key = ?, photo_status = ?, moderation_reason = ? WHERE bench_id = ? AND user_id = ?')
			.bind(photoKey, 'pending', 'Held for review: a person may be visible.', bench.id, visitor.id)
			.run();

		const [row] = await listMyVisits(env.DB, visitor);
		expect(row).toMatchObject({ benchId: bench.id, photoStatus: 'pending', moderationReason: 'Held for review: a person may be visible.' });
		expect(row).not.toHaveProperty('photoKey');
		expect(JSON.stringify(row)).not.toContain(photoKey);
	});

	it('lets an admin see the photo of a pending bench they visited', async () => {
		const admin = await makeUser({ role: 'admin' });
		const pending = await visited(admin, 'pending');
		expect((await listMyVisits(env.DB, admin)).find((row) => row.benchId === pending.id)).toMatchObject({
			benchPhotoKey: pending.photoKey
		});
	});
});
