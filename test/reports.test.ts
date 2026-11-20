import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { getBench, insertBench, setBenchStatus } from '../app/.server/benches';
import { approveBench } from '../app/.server/lifecycle';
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

	it('takes a bench down at once when an admin reports it', async () => {
		const { id } = await published();
		expect(await reportBench(env.DB, id, await makeUser({ role: 'admin' }), 'Takedown')).toBe('reported');
		const bench = (await getBench(env.DB, id))!;
		expect(bench.status).toBe('pending');
		expect(bench.moderationReason).toBe('Taken down by an admin.');
		expect((await listQueue(env.DB)).find((q) => q.id === id)?.reportReasons).toEqual(['Takedown']);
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

	it('does not take a bench down again on a count that an approval has cleared', async () => {
		const { id } = await published();
		// Two reports reach the threshold and take the bench down; an admin approves it, which clears them.
		await reportBench(env.DB, id, await makeUser(), 'a');
		await reportBench(env.DB, id, await makeUser(), 'b');
		expect((await getBench(env.DB, id))!.status).toBe('pending');
		await approveBench(env.DB, id);
		// One fresh report is below the threshold again, so the bench stays up.
		expect(await reportBench(env.DB, id, await makeUser(), 'c')).toBe('reported');
		expect((await getBench(env.DB, id))!.status).toBe('published');
	});

	it('stores no report for a bench that stopped being published mid-request', async () => {
		const { id } = await published();
		const reporter = await makeUser();
		// The bench is taken down after reportBench has read it but before its transaction runs.
		const db = new Proxy(env.DB, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						await setBenchStatus(env.DB, id, 'rejected', 'r');
						return target.batch(statements);
					};
				}
				const value = Reflect.get(target, prop);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		expect(await reportBench(db, id, reporter, 'late')).toBe('not_found');
		const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE bench_id = ?').bind(id).first<{ n: number }>();
		expect(left!.n).toBe(0);
		expect((await getBench(env.DB, id))!.status).toBe('rejected');
	});
});
