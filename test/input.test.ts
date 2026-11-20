import { describe, expect, it } from 'vitest';
import { isSameOrigin, parseBbox, parseNumber, readBodyCapped } from '../app/.server/input';

describe('parseNumber', () => {
	it('rejects missing, empty, whitespace, non-numeric and infinite values', () => {
		for (const v of [null, undefined, '', '   ', 'abc', 'Infinity', '-Infinity', 'NaN', 5, new File([], 'x')]) {
			expect(parseNumber(v)).toBeNull();
		}
	});
	it('accepts finite numeric strings', () => {
		expect(parseNumber('0')).toBe(0);
		expect(parseNumber(' 51.5 ')).toBe(51.5);
		expect(parseNumber('-1.25')).toBe(-1.25);
	});
});

describe('isSameOrigin', () => {
	const url = 'https://benches.example/api/benches';
	it('accepts a matching origin', () => {
		expect(isSameOrigin('https://benches.example', url)).toBe(true);
	});
	it('rejects a missing header and the literal null origin', () => {
		expect(isSameOrigin(null, url)).toBe(false);
		expect(isSameOrigin('null', url)).toBe(false);
	});
	it('rejects a different port, scheme or host', () => {
		expect(isSameOrigin('https://benches.example:8443', url)).toBe(false);
		expect(isSameOrigin('http://benches.example', url)).toBe(false);
		expect(isSameOrigin('https://evil.example', url)).toBe(false);
		expect(isSameOrigin('https://benches.example.evil.example', url)).toBe(false);
	});
	it('rejects malformed origin values', () => {
		for (const value of ['', 'benches.example', 'https://', 'https://benches.example/', ' https://benches.example']) {
			expect(isSameOrigin(value, url)).toBe(false);
		}
	});
});

describe('parseBbox', () => {
	it('accepts a valid box', () => {
		expect(parseBbox('-10,49,2,61')).toEqual({ w: -10, s: 49, e: 2, n: 61 });
	});
	it('accepts an antimeridian box where w > e', () => {
		expect(parseBbox('170,-10,-170,10')).toEqual({ w: 170, s: -10, e: -170, n: 10 });
	});
	it('rejects missing, empty-part, short and long input', () => {
		expect(parseBbox(null)).toBeNull();
		expect(parseBbox('')).toBeNull();
		expect(parseBbox('1,,3,4')).toBeNull();
		expect(parseBbox('1,2,3')).toBeNull();
		expect(parseBbox('1,2,3,4,5')).toBeNull();
	});
	it('rejects out-of-range values', () => {
		expect(parseBbox('0,-91,1,1')).toBeNull();
		expect(parseBbox('0,0,1,91')).toBeNull();
		expect(parseBbox('-181,0,1,1')).toBeNull();
		expect(parseBbox('0,0,181,1')).toBeNull();
		expect(parseBbox('0,5,1,5')).toBeNull();
	});
});

describe('readBodyCapped', () => {
	const stream = (chunks: number[]) =>
		new ReadableStream<Uint8Array>({
			start(controller) {
				for (const size of chunks) controller.enqueue(new Uint8Array(size).fill(7));
				controller.close();
			}
		});

	it('returns the whole body when it fits, including exactly at the cap', async () => {
		const body = await readBodyCapped(stream([40, 60]), 100);
		expect(body?.length).toBe(100);
		expect(body?.every((b) => b === 7)).toBe(true);
	});

	it('returns null as soon as the body passes the cap, with no Content-Length to rely on', async () => {
		expect(await readBodyCapped(stream([40, 60, 1]), 100)).toBeNull();
	});

	it('treats a missing body as empty', async () => {
		expect((await readBodyCapped(null, 100))?.length).toBe(0);
	});
});
