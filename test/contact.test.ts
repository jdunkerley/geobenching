import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
	ACCOUNT_DAILY_CAP,
	DAILY_CAP,
	deleteMessage,
	LIMITS,
	LIST_LIMIT,
	listMessages,
	RETENTION_MS,
	senderKeyFor,
	sendMessage
} from '../app/.server/contact';
import { deleteAccount } from '../app/.server/lifecycle';
import { subjectKeyFor } from '../app/.server/subject';
import { makeUser } from './helpers';

const valid = { topic: 'privacy', replyTo: 'ada@example.com', message: 'Please send me my data.', userId: null };

/** Each test uses its own far-apart time, so the daily cap only sees that test's rows. */
let clock = Date.UTC(2030, 0, 1);
const nextEra = () => (clock += 10 * RETENTION_MS);

const stored = async (replyTo?: string) =>
	(await env.DB.prepare('SELECT COUNT(*) AS n FROM contact_messages WHERE (?1 IS NULL OR reply_to = ?1)')
		.bind(replyTo ?? null)
		.first<{ n: number }>())!.n;

/** Finds a message by its reply address, reading the whole table rather than the admin's first page. */
const find = async (replyTo: string) =>
	env.DB.prepare('SELECT id, topic, message, user_id, created_at FROM contact_messages WHERE reply_to = ?').bind(replyTo).first<{
		id: string;
		topic: string;
		message: string;
		user_id: string | null;
		created_at: number;
	}>();

describe('contact messages', () => {
	it('stores a valid message with trimmed fields and the sender account when signed in', async () => {
		const now = nextEra();
		const user = await makeUser({ displayName: 'Ada' });
		const replyTo = `sender-${now}@example.com`;
		expect(await sendMessage(env.DB, { ...valid, replyTo: `  ${replyTo} `, message: '  Hello  ', userId: user.id }, now)).toBe('sent');
		expect(await find(replyTo)).toMatchObject({ topic: 'privacy', message: 'Hello', user_id: user.id, created_at: now });
	});

	it('accepts anonymous senders, and an unknown account id is stored as no account', async () => {
		const now = nextEra();
		const replyTo = `anon-${now}@example.com`;
		expect(await sendMessage(env.DB, { ...valid, replyTo, userId: 'no-such-user' }, now)).toBe('sent');
		expect((await find(replyTo))?.user_id).toBeNull();
	});

	it('rejects a bad topic, reply address or message without storing anything', async () => {
		const before = await stored();
		const now = nextEra();
		expect(await sendMessage(env.DB, { ...valid, topic: 'spam' }, now)).toBe('invalid_topic');
		for (const replyTo of [
			'',
			'not-an-email',
			'a b@example.com',
			'first..last@example.com',
			'.first@example.com',
			'first.@example.com',
			`${'a'.repeat(65)}@example.com`,
			`a@${'b'.repeat(64)}.com`,
			`${'a'.repeat(LIMITS.replyTo)}@example.com`,
			42
		]) {
			expect(await sendMessage(env.DB, { ...valid, replyTo }, now)).toBe('invalid_reply_to');
		}
		for (const message of ['', '   ', 'x'.repeat(LIMITS.message + 1), null]) {
			expect(await sendMessage(env.DB, { ...valid, message }, now)).toBe('invalid_message');
		}
		expect(await stored()).toBe(before);
	});

	it('refuses reply addresses that could add recipients or parameters to the admin reply link', async () => {
		const now = nextEra();
		for (const replyTo of [
			'a@b.co?bcc=evil%40x.com&body=hi&x=',
			'a@b.co&cc=evil@x.com',
			'a@b.co,evil@x.com',
			'a@b.co;evil@x.com',
			'"a"@b.co',
			'<a@b.co>',
			'a@b.co%0Abcc:evil@x.com',
			'javascript:alert(1)@b.co'
		]) {
			expect(await sendMessage(env.DB, { ...valid, replyTo }, now), replyTo).toBe('invalid_reply_to');
		}
		expect(await sendMessage(env.DB, { ...valid, replyTo: `first.last+tag-${now}@mail.example.co.uk` }, now)).toBe('sent');
		expect(await sendMessage(env.DB, { ...valid, replyTo: `idn-${now}@example.xn--p1ai` }, now)).toBe('sent');
		expect(await sendMessage(env.DB, { ...valid, replyTo: `idn-upper-${now}@EXAMPLE.XN--P1AI` }, now)).toBe('sent');
		expect(await sendMessage(env.DB, { ...valid, replyTo: `${'a'.repeat(64)}@example.com` }, now)).toBe('sent');
	});

	it('stops accepting anonymous messages at the daily cap, without blocking signed-in senders', async () => {
		const now = nextEra();
		for (let i = 0; i < DAILY_CAP; i++) {
			expect(await sendMessage(env.DB, { ...valid, replyTo: `cap-${now}@example.com` }, now + i)).toBe('sent');
		}
		expect(await sendMessage(env.DB, { ...valid, replyTo: `over-${now}@example.com` }, now + DAILY_CAP)).toBe('busy');
		expect(await stored(`over-${now}@example.com`)).toBe(0);
		// A signed-in sender has their own allowance, which the anonymous flood has not touched.
		const user = await makeUser();
		expect(await sendMessage(env.DB, { ...valid, replyTo: `member-${now}@example.com`, userId: user.id }, now + DAILY_CAP)).toBe('sent');
		expect(await sendMessage(env.DB, { ...valid, replyTo: `later-${now}@example.com` }, now + 86_400_000 + DAILY_CAP)).toBe('sent');
	});

	it('limits each account to ACCOUNT_DAILY_CAP messages a day, separately from other senders', async () => {
		const now = nextEra();
		const busy = await makeUser();
		const other = await makeUser();
		for (let i = 0; i < ACCOUNT_DAILY_CAP; i++) {
			expect(await sendMessage(env.DB, { ...valid, replyTo: `acct-${now}@example.com`, userId: busy.id }, now + i)).toBe('sent');
		}
		expect(await sendMessage(env.DB, { ...valid, replyTo: `acct-over-${now}@example.com`, userId: busy.id }, now + 100)).toBe('busy');
		expect(await sendMessage(env.DB, { ...valid, replyTo: `acct-other-${now}@example.com`, userId: other.id }, now + 100)).toBe('sent');
		expect(await sendMessage(env.DB, { ...valid, replyTo: `acct-anon-${now}@example.com` }, now + 100)).toBe('sent');
		expect(await sendMessage(env.DB, { ...valid, replyTo: `acct-next-${now}@example.com`, userId: busy.id }, now + 86_400_000)).toBe(
			'sent'
		);
	});

	it('deletes messages older than the retention period on the next send', async () => {
		const now = nextEra();
		const old = `old-${now}@example.com`;
		await sendMessage(env.DB, { ...valid, replyTo: old }, now);
		await sendMessage(env.DB, { ...valid, replyTo: `kept-${now}@example.com` }, now + RETENTION_MS - 1);
		expect(await stored(old)).toBe(1);
		await sendMessage(env.DB, { ...valid, replyTo: `new-${now}@example.com` }, now + RETENTION_MS);
		expect(await stored(old)).toBe(0);
		expect(await stored(`kept-${now}@example.com`)).toBe(1);
	});

	it('also deletes old messages when an admin lists them, even if nobody sends another', async () => {
		const now = nextEra();
		const old = `listed-old-${now}@example.com`;
		await sendMessage(env.DB, { ...valid, replyTo: old }, now);
		await listMessages(env.DB, now + RETENTION_MS - 1);
		expect(await stored(old)).toBe(1);
		await listMessages(env.DB, now + RETENTION_MS);
		expect(await stored(old)).toBe(0);
	});

	it('lists at most LIST_LIMIT messages, oldest first, with the total and the linked account', async () => {
		const now = nextEra();
		const user = await makeUser({ displayName: 'Bea' });
		for (let i = 0; i <= LIST_LIMIT; i++) {
			await sendMessage(env.DB, { ...valid, replyTo: `page-${i}-${now}@example.com`, userId: i === 0 ? user.id : null }, now + i);
		}
		// Everything older was pruned by these sends, so the table holds exactly this test's rows.
		const { messages, total } = await listMessages(env.DB, now + LIST_LIMIT);
		expect(total).toBe(LIST_LIMIT + 1);
		expect(messages).toHaveLength(LIST_LIMIT);
		expect(messages[0]).toMatchObject({ replyTo: `page-0-${now}@example.com`, accountId: user.id, accountName: 'Bea' });
		expect(messages[1].accountId).toBeNull();
	});

	it('lists complaints first, then privacy requests, then other messages, each oldest first', async () => {
		const now = nextEra();
		const sends = [
			['other', 'o1'],
			['privacy', 'p1'],
			['complaint', 'c1'],
			['other', 'o2'],
			['complaint', 'c2']
		] as const;
		for (const [i, [topic, tag]] of sends.entries()) {
			await sendMessage(env.DB, { ...valid, topic, replyTo: `${tag}-${now}@example.com` }, now + i);
		}
		const { messages } = await listMessages(env.DB, now + sends.length);
		expect(messages.map((m) => m.replyTo.split('-')[0])).toEqual(['c1', 'c2', 'p1', 'o1', 'o2']);
	});

	it('lets an admin delete a message once, and keeps a message when its sender deletes their account', async () => {
		const now = nextEra();
		const user = await makeUser();
		const replyTo = `delete-${now}@example.com`;
		await sendMessage(env.DB, { ...valid, replyTo, userId: user.id }, now);
		await deleteAccount(env.DB, env.PHOTOS, user.id);
		const row = (await find(replyTo))!;
		expect(row.user_id).toBeNull();
		expect(await deleteMessage(env.DB, row.id)).toBe(true);
		expect(await deleteMessage(env.DB, row.id)).toBe(false);
		expect(await stored(replyTo)).toBe(0);
	});

	it('counts sends, so deleting messages from the inbox does not free any quota', async () => {
		const now = nextEra();
		const user = await makeUser();
		for (let i = 0; i < ACCOUNT_DAILY_CAP; i++) {
			await sendMessage(env.DB, { ...valid, replyTo: `inbox-${now}@example.com`, userId: user.id }, now + i);
		}
		const { messages } = await listMessages(env.DB, now + ACCOUNT_DAILY_CAP);
		for (const message of messages) await deleteMessage(env.DB, message.id);
		expect(await sendMessage(env.DB, { ...valid, replyTo: `inbox-again-${now}@example.com`, userId: user.id }, now + 100)).toBe('busy');
	});

	it('charges the sender key it is given, even if the account is deleted after the key was resolved', async () => {
		const now = nextEra();
		const user = await makeUser();
		const senderKey = await senderKeyFor(env.DB, user.id);
		for (let i = 0; i < ACCOUNT_DAILY_CAP; i++) {
			await sendMessage(env.DB, { ...valid, replyTo: `race-${now}@example.com`, userId: user.id }, now + i);
		}
		await deleteAccount(env.DB, env.PHOTOS, user.id);
		// Without the key, the deleted account would now look anonymous and get through.
		expect(await sendMessage(env.DB, { ...valid, replyTo: `race-late-${now}@example.com`, userId: user.id, senderKey }, now + 100)).toBe(
			'busy'
		);
	});

	it('keeps counting against a Google account after it is deleted and created again', async () => {
		const now = nextEra();
		const first = await makeUser();
		const googleSub = `sub-${first.id}`;
		for (let i = 0; i < ACCOUNT_DAILY_CAP; i++) {
			await sendMessage(env.DB, { ...valid, replyTo: `cycle-${now}@example.com`, userId: first.id }, now + i);
		}
		await deleteAccount(env.DB, env.PHOTOS, first.id);
		// The same Google account signs up again and gets a new users.id.
		const againId = crypto.randomUUID();
		await env.DB.prepare('INSERT INTO users (id, google_sub, display_name, role, banned, created_at) VALUES (?, ?, ?, ?, 0, ?)')
			.bind(againId, googleSub, 'Again', 'user', now)
			.run();
		expect(await sendMessage(env.DB, { ...valid, replyTo: `cycle-again-${now}@example.com`, userId: againId }, now + 100)).toBe('busy');
		// Its sends stay logged against the Google account and never move into the anonymous count.
		const logged = await env.DB.prepare('SELECT sender_key, COUNT(*) AS n FROM contact_sends WHERE created_at >= ? GROUP BY sender_key')
			.bind(now)
			.all<{ sender_key: string; n: number }>();
		expect(logged.results).toEqual([{ sender_key: await subjectKeyFor(googleSub), n: ACCOUNT_DAILY_CAP }]);
	});

	it('pages through messages beyond the first LIST_LIMIT', async () => {
		const now = nextEra();
		for (let i = 0; i < LIST_LIMIT + 3; i++) {
			await sendMessage(env.DB, { ...valid, replyTo: `pg-${i}-${now}@example.com` }, now + i);
		}
		const first = await listMessages(env.DB, now + 100, 0);
		const second = await listMessages(env.DB, now + 100, 1);
		expect(first.messages).toHaveLength(LIST_LIMIT);
		expect(second.messages.map((m) => m.replyTo)).toEqual(
			[LIST_LIMIT, LIST_LIMIT + 1, LIST_LIMIT + 2].map((i) => `pg-${i}-${now}@example.com`)
		);
		expect(second.total).toBe(LIST_LIMIT + 3);
		// A page past the end, or a huge one, shows the last page rather than nothing or an error.
		for (const page of [5, 1e18, 1e300, Number.POSITIVE_INFINITY]) {
			const past = await listMessages(env.DB, now + 100, page);
			expect(past).toMatchObject({ page: Number.isFinite(page) ? 1 : 0, pages: 2 });
		}
		expect((await listMessages(env.DB, now + 100, -3)).page).toBe(0);
	});

	it('shows the previous page once the last message on the last page is deleted', async () => {
		const now = nextEra();
		for (let i = 0; i <= LIST_LIMIT; i++) {
			await sendMessage(env.DB, { ...valid, replyTo: `last-${i}-${now}@example.com` }, now + i);
		}
		const lastPage = await listMessages(env.DB, now + 100, 1);
		expect(lastPage.messages).toHaveLength(1);
		await deleteMessage(env.DB, lastPage.messages[0].id);
		const after = await listMessages(env.DB, now + 100, 1);
		expect(after).toMatchObject({ page: 0, pages: 1, total: LIST_LIMIT });
		expect(after.messages).toHaveLength(LIST_LIMIT);
	});
});
