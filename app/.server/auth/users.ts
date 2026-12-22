import { checkText } from '../moderation/text';
import { subjectKeyFor } from '../subject';
import type { Role, TextChecker, User } from '../types';

type Row = { id: string; display_name: string; role: Role; banned: number };
const toUser = (r: Row): User => ({ id: r.id, displayName: r.display_name, role: r.role, banned: r.banned === 1 });

export async function upsertGoogleUser(
	db: D1Database,
	googleSub: string,
	defaultName: string,
	now: number = Date.now()
): Promise<{ user: User; created: boolean }> {
	const select = 'SELECT id, display_name, role, banned FROM users WHERE google_sub = ?';
	const existing = await db.prepare(select).bind(googleSub).first<Row>();
	if (existing) return { user: toUser(existing), created: false };

	const name = defaultName.trim().slice(0, 40) || 'Bencher';
	// The ban lookup is part of the insert, so a ban landing at the same moment cannot be missed.
	// OR IGNORE covers two sign-ins racing to create the same account.
	await db
		.prepare(
			`INSERT OR IGNORE INTO users (id, google_sub, display_name, banned, created_at)
			 VALUES (?1, ?2, ?3, EXISTS (SELECT 1 FROM banned_subjects WHERE subject_key = ?4), ?5)`
		)
		.bind(crypto.randomUUID(), googleSub, name, await subjectKeyFor(googleSub), now)
		.run();
	const created = await db.prepare(select).bind(googleSub).first<Row>();
	if (!created) throw new Error('User row missing after insert');
	return { user: toUser(created), created: true };
}

const NAME_REFUSED = {
	offensive: 'Please choose a different display name. It looks like it contains language we do not allow on the map.',
	contactDetails: 'Display names cannot include an email address, phone number, link, social media handle or home address.'
} as const;

/**
 * Changes a display name. It is checked like a bench note, but if the AI check is unavailable the name is saved once
 * it passes the fixed rules: refusing everyone's name changes during an outage would be worse than the risk.
 */
export async function setDisplayName(
	db: D1Database,
	checker: TextChecker,
	userId: string,
	name: string
): Promise<{ ok: true } | { ok: false; error: string }> {
	const trimmed = name.trim();
	if (trimmed.length < 1 || trimmed.length > 40) {
		return { ok: false, error: 'Display name must be between 1 and 40 characters.' };
	}
	const check = await checkText(checker, trimmed);
	if (check === 'offensive' || check === 'contactDetails') return { ok: false, error: NAME_REFUSED[check] };
	await db.prepare('UPDATE users SET display_name = ? WHERE id = ?').bind(trimmed, userId).run();
	return { ok: true };
}
