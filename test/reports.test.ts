import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { getBench, insertBench, setBenchStatus } from '../app/.server/benches';
import { approveBench } from '../app/.server/lifecycle';
import { listQueue, queueRevision, reportBench } from '../app/.server/reports';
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

	it('counts the threshold inside its own transaction, after an approval that cleared earlier reports', async () => {
		const { id } = await published();
		await reportBench(env.DB, id, await makeUser(), 'first');
		// While the second report is in flight, the bench is taken down and approved, which clears the first report.
		const db = new Proxy(env.DB, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						await setBenchStatus(env.DB, id, 'pending', 'Reported by users.');
						expect(await approveBench(env.DB, id, await queueRevision(env.DB, id))).toBe(true);
						return target.batch(statements);
					};
				}
				const value = Reflect.get(target, prop);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		expect(await reportBench(db, id, await makeUser(), 'second')).toBe('reported');
		// Only the second report exists now, so the bench is below the threshold and stays up.
		const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE bench_id = ?').bind(id).first<{ n: number }>();
		expect(left!.n).toBe(1);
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
