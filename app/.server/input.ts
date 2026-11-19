export interface Bbox {
	w: number;
	s: number;
	e: number;
	n: number;
}

export function parseNumber(value: unknown): number | null {
	if (typeof value !== 'string' || value.trim() === '') return null;
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}

/** The CSRF check: the browser's Origin header must be exactly the origin the request was sent to. */
export function isSameOrigin(originHeader: string | null, requestUrl: string): boolean {
	if (originHeader === null || originHeader === 'null') return false;
	try {
		return originHeader === new URL(requestUrl).origin;
	} catch {
		return false;
	}
}

export function parseBbox(raw: string | null): Bbox | null {
	if (raw === null) return null;
	const parts = raw.split(',').map(parseNumber);
	if (parts.length !== 4 || parts.some((p) => p === null)) return null;
	const [w, s, e, n] = parts as number[];
	if (!(s < n) || s < -90 || n > 90) return null;
	if (w < -180 || w > 180 || e < -180 || e > 180) return null;
	return { w, s, e, n };
}
