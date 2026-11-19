/** The SHA-256 hex of a Google account id: identifies a person across deleted accounts without storing the id. */
export async function subjectKeyFor(googleSub: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(googleSub));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function subjectKeyOfUser(db: D1Database, userId: string): Promise<string | null> {
	const row = await db.prepare('SELECT google_sub FROM users WHERE id = ?').bind(userId).first<{ google_sub: string }>();
	return row ? subjectKeyFor(row.google_sub) : null;
}
