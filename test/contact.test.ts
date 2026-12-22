import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { DAILY_CAP, deleteMessage, LIMITS, listMessages, RETENTION_MS, sendMessage } from '../app/.server/contact';
import { deleteAccount } from '../app/.server/lifecycle';
import { makeUser } from './helpers';

const valid = { topic: 'privacy', replyTo: 'ada@example.com', message: 'Please send me my data.', userId: null };

/** Each test uses its own far-apart time, so the daily cap and the pruning only see that test's rows. */
let clock = Date.UTC(2030, 0, 1);
const nextDay = () => (clock += 10 * 365 * 86_400_000);

const stored = async (id?: string) =>
	(await env.DB.prepare('SELECT COUNT(*) AS n FROM contact_messages WHERE (?1 IS NULL OR reply_to = ?1)')
		.bind(id ?? null)
		.first<{ n: number }>())!.n;

describe('contact messages', () => {
	it('stores a valid message with trimmed fields and the sender account when signed in', async () => {
		const now = nextDay();
		const user = await makeUser({ displayName: 'Ada' });
		const replyTo = `sender-${now}@example.com`;
		expect(await sendMessage(env.DB, { ...valid, replyTo: `  ${replyTo} `, message: '  Hello  ', userId: user.id }, now)).toBe('sent');
		const mine = (await listMessages(env.DB)).find((m) => m.replyTo === replyTo);
		expect(mine).toMatchObject({ topic: 'privacy', message: 'Hello', accountName: 'Ada', createdAt: now });
	});

	it('accepts anonymous senders, and an unknown account id is stored as no account', async () => {
		const now = nextDay();
		const replyTo = `anon-${now}@example.com`;
		expect(await sendMessage(env.DB, { ...valid, replyTo, userId: 'no-such-user' }, now)).toBe('sent');
		expect((await listMessages(env.DB)).find((m) => m.replyTo === replyTo)?.accountName).toBeNull();
	});

	it('rejects a bad topic, reply address or message without storing anything', async () => {
		const before = await stored();
		const now = nextDay();
		expect(await sendMessage(env.DB, { ...valid, topic: 'spam' }, now)).toBe('invalid_topic');
		for (const replyTo of ['', 'not-an-email', 'a b@example.com', `${'a'.repeat(LIMITS.replyTo)}@example.com`, 42]) {
			expect(await sendMessage(env.DB, { ...valid, replyTo }, now)).toBe('invalid_reply_to');
		}
		for (const message of ['', '   ', 'x'.repeat(LIMITS.message + 1), null]) {
			expect(await sendMessage(env.DB, { ...valid, message }, now)).toBe('invalid_message');
		}
		expect(await stored()).toBe(before);
	});

	it('stops accepting messages once the daily cap is reached, and accepts again a day later', async () => {
		const now = nextDay();
		for (let i = 0; i < DAILY_CAP; i++) {
			expect(await sendMessage(env.DB, { ...valid, replyTo: `cap-${now}@example.com` }, now + i)).toBe('sent');
		}
		expect(await sendMessage(env.DB, { ...valid, replyTo: `over-${now}@example.com` }, now + DAILY_CAP)).toBe('busy');
		expect(await stored(`over-${now}@example.com`)).toBe(0);
		expect(await sendMessage(env.DB, { ...valid, replyTo: `later-${now}@example.com` }, now + 86_400_000 + DAILY_CAP)).toBe('sent');
	});

	it('deletes messages older than the retention period on the next send', async () => {
		const now = nextDay();
		const old = `old-${now}@example.com`;
		await sendMessage(env.DB, { ...valid, replyTo: old }, now);
		await sendMessage(env.DB, { ...valid, replyTo: `kept-${now}@example.com` }, now + RETENTION_MS - 1);
		expect(await stored(old)).toBe(1);
		await sendMessage(env.DB, { ...valid, replyTo: `new-${now}@example.com` }, now + RETENTION_MS);
		expect(await stored(old)).toBe(0);
		expect(await stored(`kept-${now}@example.com`)).toBe(1);
	});

	it('lets an admin delete a message once, and keeps a message when its sender deletes their account', async () => {
		const now = nextDay();
		const user = await makeUser();
		const replyTo = `delete-${now}@example.com`;
		await sendMessage(env.DB, { ...valid, replyTo, userId: user.id }, now);
		await deleteAccount(env.DB, env.PHOTOS, user.id);
		const message = (await listMessages(env.DB)).find((m) => m.replyTo === replyTo)!;
		expect(message.accountName).toBeNull();
		expect(await deleteMessage(env.DB, message.id)).toBe(true);
		expect(await deleteMessage(env.DB, message.id)).toBe(false);
		expect(await stored(replyTo)).toBe(0);
	});
});
