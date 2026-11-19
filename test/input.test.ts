import { describe, expect, it } from 'vitest';
import { parseBbox, parseNumber } from '../app/.server/input';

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
