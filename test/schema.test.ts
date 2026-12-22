import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { makeBench, makeUser } from './helpers';

const insertVisit = (benchId: string, userId: string, photoKey: string | null, status: string | null) =>
	env.DB.prepare(
		'INSERT INTO visits (bench_id, user_id, visited_at, photo_key, photo_status, moderation_reason) VALUES (?, ?, ?, ?, ?, NULL)'
	)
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
