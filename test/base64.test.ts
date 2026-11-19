import { describe, expect, it } from 'vitest';
import { toBase64 } from '../app/.server/moderation/base64';

function decode(b64: string): Uint8Array {
	const binary = atob(b64);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
	return out;
}

describe('toBase64', () => {
	it('encodes an empty array', () => {
		expect(toBase64(new Uint8Array(0))).toBe('');
	});

	it('round-trips every byte value across 100,000 bytes', () => {
		const bytes = new Uint8Array(100_000);
		for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
		expect(decode(toBase64(bytes))).toEqual(bytes);
	});

	it('encodes only the bytes of a subarray view', () => {
		const big = new Uint8Array(1_000);
		for (let i = 0; i < big.length; i++) big[i] = (i * 7) % 256;
		const view = big.subarray(10, 20);
		expect(decode(toBase64(view))).toEqual(big.slice(10, 20));
	});
});
