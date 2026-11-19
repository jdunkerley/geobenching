import { describe, expect, it } from 'vitest';
import { contains, formatBox, paddedBox, parseCentre, visibleBox } from '../app/lib/bbox';

describe('visibleBox', () => {
	it('wraps longitudes and clamps latitudes', () => {
		expect(visibleBox({ west: 170, south: -95, east: 190, north: 10 })).toEqual({ w: 170, s: -90, e: -170, n: 10 });
	});
	it('covers the whole world when the view is 360 degrees or wider', () => {
		expect(visibleBox({ west: -200, south: -10, east: 200, north: 10 })).toEqual({ w: -180, s: -10, e: 180, n: 10 });
	});
});

describe('paddedBox', () => {
	it('adds half the width and height on each side and rounds outward to 2 decimal places', () => {
		expect(paddedBox({ west: -0.123, south: 51.501, east: -0.103, north: 51.511 })).toEqual({
			w: -0.14,
			s: 51.49,
			e: -0.09,
			n: 51.52
		});
	});
	it('gives the same box for nearby views', () => {
		const a = paddedBox({ west: -0.1231, south: 51.5011, east: -0.1031, north: 51.5111 });
		const b = paddedBox({ west: -0.1234, south: 51.5014, east: -0.1034, north: 51.5114 });
		expect(formatBox(a)).toBe(formatBox(b));
	});
	it('clamps latitude to the poles', () => {
		const box = paddedBox({ west: 0, south: -85, east: 10, north: 85 });
		expect(box.s).toBe(-90);
		expect(box.n).toBe(90);
	});
	it('wraps across the antimeridian', () => {
		expect(paddedBox({ west: 175, south: 0, east: 185, north: 10 })).toEqual({ w: 170, s: -5, e: -170, n: 15 });
	});
	it('covers the whole world when the padded view reaches 360 degrees', () => {
		const box = paddedBox({ west: -100, south: 0, east: 100, north: 10 });
		expect([box.w, box.e]).toEqual([-180, 180]);
	});
});

describe('formatBox', () => {
	it('writes w,s,e,n with 2 decimal places', () => {
		expect(formatBox({ w: -0.14, s: 51.49, e: -0.09, n: 51.52 })).toBe('-0.14,51.49,-0.09,51.52');
	});
});

describe('parseCentre', () => {
	it('reads lat,lng', () => {
		expect(parseCentre('51.50101,-0.14189')).toEqual({ lat: 51.50101, lng: -0.14189 });
		expect(parseCentre(' -90 , 180 ')).toEqual({ lat: -90, lng: 180 });
	});
	it('ignores missing, malformed and out-of-range values', () => {
		for (const raw of [null, '', '51.5', '51.5,', ',0', '51.5,-0.1,3', 'a,b', 'NaN,0', 'Infinity,0', '91,0', '0,-181']) {
			expect(parseCentre(raw)).toBeNull();
		}
	});
});

describe('contains', () => {
	const outer = { w: -1, s: 50, e: 1, n: 52 };
	it('is true for a box inside, including touching edges', () => {
		expect(contains(outer, { w: -0.5, s: 50.5, e: 0.5, n: 51.5 })).toBe(true);
		expect(contains(outer, outer)).toBe(true);
	});
	it('is false when the inner box sticks out on any side', () => {
		expect(contains(outer, { w: -1.1, s: 50.5, e: 0.5, n: 51.5 })).toBe(false);
		expect(contains(outer, { w: -0.5, s: 49.9, e: 0.5, n: 51.5 })).toBe(false);
		expect(contains(outer, { w: -0.5, s: 50.5, e: 1.1, n: 51.5 })).toBe(false);
		expect(contains(outer, { w: -0.5, s: 50.5, e: 0.5, n: 52.1 })).toBe(false);
	});
	it('handles boxes across the antimeridian', () => {
		const across = { w: 170, s: -10, e: -170, n: 10 };
		expect(contains(across, { w: 175, s: 0, e: -175, n: 5 })).toBe(true);
		expect(contains(across, { w: 172, s: 0, e: 178, n: 5 })).toBe(true);
		expect(contains(across, { w: -175, s: 0, e: -172, n: 5 })).toBe(true);
		expect(contains(across, { w: 160, s: 0, e: 175, n: 5 })).toBe(false);
		expect(contains(outer, across)).toBe(false);
	});
	it('treats a whole-world box as containing every longitude', () => {
		const world = { w: -180, s: -90, e: 180, n: 90 };
		expect(contains(world, { w: 170, s: 0, e: -170, n: 5 })).toBe(true);
		expect(contains(world, world)).toBe(true);
		expect(contains(outer, world)).toBe(false);
	});
});
