import { CONTACT_LIMITS, TOPICS, type Topic } from '../lib/contact';
import { subjectKeyOfUser } from './subject';

export const LIMITS = CONTACT_LIMITS;
export type { Topic };
/** Messages older than this are deleted when anyone sends a message or an admin opens the review queue. */
export const RETENTION_MS = 365 * 86_400_000;
/**
 * How many messages from people who are not signed in the form accepts in 24 hours, so an anonymous flood cannot
 * grow the table without bound. A patient sender can still use it up, so signed-in senders do not count towards it:
 * each Google account has its own ACCOUNT_DAILY_CAP instead, and the busy message tells anonymous senders to sign in.
 */
export const DAILY_CAP = 500;
/** How many messages one Google account can send in 24 hours, however often it deletes and recreates its account. */
export const ACCOUNT_DAILY_CAP = 10;
/** How many messages the review queue shows on one page. */
export const LIST_LIMIT = 50;
/** The send-log bucket shared by everyone who is not signed in. */
export const ANONYMOUS = 'anonymous';
const DAY_MS = 86_400_000;

export interface ContactMessage {
	id: string;
	topic: Topic;
	replyTo: string;
	message: string;
	/** The id of the sender's account, if they were signed in and it still exists. */
	accountId: string | null;
	/** That account's current display name. Public and editable, so it does not prove who sent the message. */
	accountName: string | null;
	createdAt: number;
}

export type SendResult = 'sent' | 'invalid_topic' | 'invalid_reply_to' | 'invalid_message' | 'busy';

/**
 * A plain address: no spaces and none of ? & , ; < > " % ( ) [ ] \ or :, so it cannot carry extra mailto:
 * parameters or recipients into the admin's reply link. Rejects a few unusual but valid addresses, which is fine.
 */
const EMAIL =
	/^[A-Za-z0-9!#$'*+/=^_`{|}~-]+(\.[A-Za-z0-9!#$'*+/=^_`{|}~-]+)*@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.([A-Za-z]{2,}|[Xx][Nn]--[A-Za-z0-9-]+)$/;

export function isTopic(value: unknown): value is Topic {
	return typeof value === 'string' && (TOPICS as readonly string[]).includes(value);
}

export function isReplyAddress(value: string): boolean {
	// SMTP allows at most 64 characters before the @ and 63 in each part of the domain.
	const at = value.lastIndexOf('@');
	return (
		value.length <= LIMITS.replyTo &&
		EMAIL.test(value) &&
		at <= 64 &&
		value
			.slice(at + 1)
			.split('.')
			.every((label) => label.length <= 63)
	);
}

const prune = (db: D1Database, now: number) => db.prepare('DELETE FROM contact_messages WHERE created_at <= ?').bind(now - RETENTION_MS);
const pruneSends = (db: D1Database, now: number) => db.prepare('DELETE FROM contact_sends WHERE created_at <= ?').bind(now - DAY_MS);

/**
 * Who a send counts against: the subject key (a one-way hash of the Google account id) of an existing account, or
 * the shared anonymous bucket. The subject key outlives the account, so deleting and recreating it frees nothing.
 */
export async function senderKeyFor(db: D1Database, userId: string | null): Promise<string> {
	return (userId && (await subjectKeyOfUser(db, userId))) || ANONYMOUS;
}

/**
 * Stores one contact message and logs the send. Pruning, the daily cap, the message and the log entry are one
 * transaction: the cap is counted inside the insert, so parallel requests cannot all slip under it, and the send is
 * logged only if the message was stored. Caps count the send log, not the inbox, so deleting a message frees nothing.
 */
export async function sendMessage(
	db: D1Database,
	input: { topic: unknown; replyTo: unknown; message: unknown; userId: string | null; senderKey?: string },
	now: number = Date.now()
): Promise<SendResult> {
	if (!isTopic(input.topic)) return 'invalid_topic';
	const replyTo = typeof input.replyTo === 'string' ? input.replyTo.trim() : '';
	if (!isReplyAddress(replyTo)) return 'invalid_reply_to';
	const message = typeof input.message === 'string' ? input.message.trim() : '';
	if (message.length < 1 || message.length > LIMITS.message) return 'invalid_message';

	// The route passes the key it already used for the rate limit, so both limits charge the same sender even if the
	// account is deleted between the two.
	const senderKey = input.senderKey ?? (await senderKeyFor(db, input.userId));
	const cap = senderKey === ANONYMOUS ? DAILY_CAP : ACCOUNT_DAILY_CAP;
	const messageId = crypto.randomUUID();
	const [, , insert] = await db.batch([
		prune(db, now),
		pruneSends(db, now),
		db
			.prepare(
				`INSERT INTO contact_messages (id, topic, reply_to, message, user_id, created_at)
				 SELECT ?1, ?2, ?3, ?4, (SELECT id FROM users WHERE id = ?5), ?6
				 WHERE (SELECT COUNT(*) FROM contact_sends WHERE sender_key = ?7) < ?8`
			)
			.bind(messageId, input.topic, replyTo, message, input.userId, now, senderKey, cap),
		db
			.prepare(
				`INSERT INTO contact_sends (id, sender_key, created_at)
				 SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM contact_messages WHERE id = ?4)`
			)
			.bind(crypto.randomUUID(), senderKey, now, messageId)
	]);
	return insert.meta.changes > 0 ? 'sent' : 'busy';
}

/**
 * Prunes messages past the retention period and expired send-log entries, then returns one page of LIST_LIMIT
 * messages and how many there are in all. Complaints come first, then privacy requests, then everything else, each
 * oldest first: the ones with legal deadlines are never pushed off the first page by general messages.
 */
export async function listMessages(
	db: D1Database,
	now: number = Date.now(),
	requestedPage = 0
): Promise<{ messages: ContactMessage[]; total: number; page: number; pages: number }> {
	// A page past the end (its last message was just deleted, or a hand-typed URL) shows the last page instead. The
	// clamp is done in SQL, in the same batch as the count, so the page and the count always agree even if another
	// admin deletes a message at the same moment. The cap on `wanted` only keeps the bound value a small integer.
	const wanted = Number.isFinite(requestedPage) ? Math.min(Math.max(0, Math.floor(requestedPage)), 1_000_000) : 0;
	// D1 binds numbers as REAL, so the page size is written in and the wanted page cast, to keep the division integral.
	const lastPage = `MAX(0, ((SELECT COUNT(*) FROM contact_messages) - 1) / ${LIST_LIMIT})`;
	const pageExpr = `MIN(CAST(?1 AS INTEGER), ${lastPage})`;
	const [, , count, list] = await db.batch<{
		total: number;
		page: number;
		id: string;
		topic: Topic;
		reply_to: string;
		message: string;
		created_at: number;
		user_id: string | null;
		display_name: string | null;
	}>([
		prune(db, now),
		pruneSends(db, now),
		db.prepare(`SELECT COUNT(*) AS total, ${pageExpr} AS page FROM contact_messages`).bind(wanted),
		db
			.prepare(
				`SELECT m.id, m.topic, m.reply_to, m.message, m.created_at, u.id AS user_id, u.display_name
				 FROM contact_messages m LEFT JOIN users u ON u.id = m.user_id
				 ORDER BY CASE m.topic WHEN 'complaint' THEN 0 WHEN 'privacy' THEN 1 ELSE 2 END, m.created_at, m.id
				 LIMIT ${LIST_LIMIT} OFFSET ${pageExpr} * ${LIST_LIMIT}`
			)
			.bind(wanted)
	]);
	const total = count.results[0]?.total ?? 0;
	const page = count.results[0]?.page ?? 0;
	const pages = Math.max(1, Math.ceil(total / LIST_LIMIT));
	return {
		page,
		pages,
		messages: list.results.map((r) => ({
			id: r.id,
			topic: r.topic,
			replyTo: r.reply_to,
			message: r.message,
			accountId: r.user_id,
			accountName: r.display_name,
			createdAt: r.created_at
		})),
		total
	};
}

/** Deletes a message once it has been dealt with. False if it was already gone. */
export async function deleteMessage(db: D1Database, id: string): Promise<boolean> {
	const result = await db.prepare('DELETE FROM contact_messages WHERE id = ?').bind(id).run();
	return result.meta.changes > 0;
}
