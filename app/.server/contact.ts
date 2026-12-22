import { CONTACT_LIMITS, TOPICS, type Topic } from '../lib/contact';

export const LIMITS = CONTACT_LIMITS;
export type { Topic };
/** Messages older than this are deleted when anyone sends a message or an admin opens the review queue. */
export const RETENTION_MS = 365 * 86_400_000;
/**
 * A backstop on how many messages the form accepts across everyone in 24 hours, so a flood cannot grow the table
 * without bound. Each sender is limited separately and far sooner, by the CONTACT_LIMITER binding in the route.
 */
export const DAILY_CAP = 500;
/** How many messages the review queue loads at once; the rest wait until earlier ones are deleted. */
export const LIST_LIMIT = 50;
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
const EMAIL = /^[A-Za-z0-9.!#$'*+/=^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

export function isTopic(value: unknown): value is Topic {
	return typeof value === 'string' && (TOPICS as readonly string[]).includes(value);
}

export function isReplyAddress(value: string): boolean {
	return value.length <= LIMITS.replyTo && EMAIL.test(value);
}

const prune = (db: D1Database, now: number) => db.prepare('DELETE FROM contact_messages WHERE created_at <= ?').bind(now - RETENTION_MS);

/**
 * Stores one contact message. The prune, the daily cap and the insert are one transaction: the cap is counted
 * inside the insert, so parallel requests cannot all slip under it.
 */
export async function sendMessage(
	db: D1Database,
	input: { topic: unknown; replyTo: unknown; message: unknown; userId: string | null },
	now: number = Date.now()
): Promise<SendResult> {
	if (!isTopic(input.topic)) return 'invalid_topic';
	const replyTo = typeof input.replyTo === 'string' ? input.replyTo.trim() : '';
	if (!isReplyAddress(replyTo)) return 'invalid_reply_to';
	const message = typeof input.message === 'string' ? input.message.trim() : '';
	if (message.length < 1 || message.length > LIMITS.message) return 'invalid_message';

	const [, insert] = await db.batch([
		prune(db, now),
		db
			.prepare(
				`INSERT INTO contact_messages (id, topic, reply_to, message, user_id, created_at)
				 SELECT ?1, ?2, ?3, ?4, (SELECT id FROM users WHERE id = ?5), ?6
				 WHERE (SELECT COUNT(*) FROM contact_messages WHERE created_at > ?7) < ?8`
			)
			.bind(crypto.randomUUID(), input.topic, replyTo, message, input.userId, now, now - DAY_MS, DAILY_CAP)
	]);
	return insert.meta.changes > 0 ? 'sent' : 'busy';
}

/**
 * Prunes messages past the retention period, then returns the oldest LIST_LIMIT, so the longest-waiting request is
 * at the top, and how many there are in all.
 */
export async function listMessages(db: D1Database, now: number = Date.now()): Promise<{ messages: ContactMessage[]; total: number }> {
	const [, list, count] = await db.batch<{
		id: string;
		topic: Topic;
		reply_to: string;
		message: string;
		created_at: number;
		user_id: string | null;
		display_name: string | null;
		total: number;
	}>([
		prune(db, now),
		db
			.prepare(
				`SELECT m.id, m.topic, m.reply_to, m.message, m.created_at, u.id AS user_id, u.display_name
				 FROM contact_messages m LEFT JOIN users u ON u.id = m.user_id
				 ORDER BY m.created_at, m.id LIMIT ?`
			)
			.bind(LIST_LIMIT),
		db.prepare('SELECT COUNT(*) AS total FROM contact_messages')
	]);
	return {
		messages: list.results.map((r) => ({
			id: r.id,
			topic: r.topic,
			replyTo: r.reply_to,
			message: r.message,
			accountId: r.user_id,
			accountName: r.display_name,
			createdAt: r.created_at
		})),
		total: count.results[0]?.total ?? 0
	};
}

/** Deletes a message once it has been dealt with. False if it was already gone. */
export async function deleteMessage(db: D1Database, id: string): Promise<boolean> {
	const result = await db.prepare('DELETE FROM contact_messages WHERE id = ?').bind(id).run();
	return result.meta.changes > 0;
}
