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

/**
 * Reads a request body, giving up as soon as it passes maxBytes. Returns null when it is too large.
 * The cap is enforced on the bytes actually received, so it holds whether or not Content-Length was sent.
 */
export async function readBodyCapped(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
	if (!body) return new Uint8Array(new ArrayBuffer(0));
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.length;
		if (total > maxBytes) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(new ArrayBuffer(total));
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.length;
	}
	return bytes;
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
