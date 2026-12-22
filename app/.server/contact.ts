export const TOPICS = ['privacy', 'complaint', 'other'] as const;
export type Topic = (typeof TOPICS)[number];

export const LIMITS = { message: 2000, replyTo: 254 } as const;
/** Messages older than this are deleted the next time anyone sends one. */
export const RETENTION_MS = 365 * 86_400_000;
/** The form stops accepting messages once this many arrived in the last 24 hours, to blunt a flood. */
export const DAILY_CAP = 100;
const DAY_MS = 86_400_000;

export interface ContactMessage {
	id: string;
	topic: Topic;
	replyTo: string;
	message: string;
	/** The sender's display name, if they were signed in and the account still exists. */
	accountName: string | null;
	createdAt: number;
}

export type SendResult = 'sent' | 'invalid_topic' | 'invalid_reply_to' | 'invalid_message' | 'busy';

// A deliberately loose shape check: something@something.tld, no spaces. The reply is sent by a person.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isTopic(value: unknown): value is Topic {
	return typeof value === 'string' && (TOPICS as readonly string[]).includes(value);
}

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
	if (replyTo.length > LIMITS.replyTo || !EMAIL.test(replyTo)) return 'invalid_reply_to';
	const message = typeof input.message === 'string' ? input.message.trim() : '';
	if (message.length < 1 || message.length > LIMITS.message) return 'invalid_message';

	const [, insert] = await db.batch([
		db.prepare('DELETE FROM contact_messages WHERE created_at <= ?').bind(now - RETENTION_MS),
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

/** Every stored message, oldest first, so the longest-waiting request is at the top. */
export async function listMessages(db: D1Database): Promise<ContactMessage[]> {
	const { results } = await db
		.prepare(
			`SELECT m.id, m.topic, m.reply_to, m.message, m.created_at, u.display_name
			 FROM contact_messages m LEFT JOIN users u ON u.id = m.user_id
			 ORDER BY m.created_at, m.id`
		)
		.all<{ id: string; topic: Topic; reply_to: string; message: string; created_at: number; display_name: string | null }>();
	return results.map((r) => ({
		id: r.id,
		topic: r.topic,
		replyTo: r.reply_to,
		message: r.message,
		accountName: r.display_name,
		createdAt: r.created_at
	}));
}

/** Deletes a message once it has been dealt with. False if it was already gone. */
export async function deleteMessage(db: D1Database, id: string): Promise<boolean> {
	const result = await db.prepare('DELETE FROM contact_messages WHERE id = ?').bind(id).run();
	return result.meta.changes > 0;
}
