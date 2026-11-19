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
