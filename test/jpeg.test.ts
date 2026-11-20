import { describe, expect, it } from 'vitest';
import { sanitiseJpeg } from '../app/.server/jpeg';
import { buildJpeg } from './helpers';

const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

describe('sanitiseJpeg', () => {
	it('accepts a valid JPEG and reports its dimensions', () => {
		const result = sanitiseJpeg(buildJpeg({ width: 800, height: 600 }), 1600);
		expect(result).toMatchObject({ ok: true, width: 800, height: 600 });
	});

	it('strips EXIF, JFIF and comment segments', () => {
		const result = sanitiseJpeg(buildJpeg({ exif: true, comment: true }), 1600);
		if (!result.ok) throw new Error(result.error);
		const out = text(result.bytes);
		expect(out).not.toContain('Exif');
		expect(out).not.toContain('GPS');
		expect(out).not.toContain('JFIF');
		expect(out).not.toContain('secret-comment');
	});

	it('keeps the image data byte for byte', () => {
		const plain = sanitiseJpeg(buildJpeg(), 1600);
		const withMeta = sanitiseJpeg(buildJpeg({ exif: true, comment: true }), 1600);
		if (!plain.ok || !withMeta.ok) throw new Error('expected ok');
		expect(withMeta.bytes).toEqual(plain.bytes);
		expect(plain.bytes[0]).toBe(0xff);
		expect(plain.bytes[1]).toBe(0xd8);
		expect(plain.bytes.at(-2)).toBe(0xff);
		expect(plain.bytes.at(-1)).toBe(0xd9);
	});

	it('rejects a PNG', () => {
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
		expect(sanitiseJpeg(png, 1600)).toEqual({ ok: false, error: 'Not a JPEG file' });
	});

	it('rejects a truncated file', () => {
		const jpeg = buildJpeg();
		expect(sanitiseJpeg(jpeg.slice(0, jpeg.length - 5), 1600).ok).toBe(false);
	});

	it('rejects data after the end-of-image marker', () => {
		const result = sanitiseJpeg(buildJpeg({ trailing: [0x3c, 0x73, 0x63, 0x72] }), 1600);
		expect(result).toEqual({ ok: false, error: 'Unexpected data after end of image' });
	});

	it('rejects dimensions above the limit', () => {
		const result = sanitiseJpeg(buildJpeg({ width: 5000, height: 600 }), 1600);
		expect(result).toEqual({ ok: false, error: 'Image dimensions out of range' });
	});

	it('rejects an empty input', () => {
		expect(sanitiseJpeg(new Uint8Array(), 1600).ok).toBe(false);
	});

	it('rejects an unknown length-prefixed segment such as JPGn', () => {
		const payload = [...'hidden-payload'].map((c) => c.charCodeAt(0));
		const input = spliceAfterSoi(buildJpeg(), 0xf5, payload);
		expect(sanitiseJpeg(input, 1600)).toEqual({ ok: false, error: 'Corrupt JPEG structure' });
	});

	it('rejects a reserved marker segment', () => {
		const payload = [...'hidden-payload'].map((c) => c.charCodeAt(0));
		const input = spliceAfterSoi(buildJpeg(), 0x05, payload);
		expect(sanitiseJpeg(input, 1600)).toEqual({ ok: false, error: 'Corrupt JPEG structure' });
	});
});

/** Inserts a length-prefixed marker segment immediately after the 2-byte SOI. */
function spliceAfterSoi(jpeg: Uint8Array, marker: number, payload: number[]): Uint8Array {
	const length = payload.length + 2;
	const seg = [0xff, marker, (length >> 8) & 0xff, length & 0xff, ...payload];
	return new Uint8Array([...jpeg.slice(0, 2), ...seg, ...jpeg.slice(2)]);
}

describe('sanitiseJpeg scans', () => {
	it('accepts a real JPEG from a standard encoder and drops its JFIF header', () => {
		// 24x16 baseline JPEG, three components, written by a stock encoder (not by buildJpeg).
		const real = Uint8Array.from(atob(REAL_JPEG), (c) => c.charCodeAt(0));
		const result = sanitiseJpeg(real, 1600);
		if (!result.ok) throw new Error(result.error);
		expect(result).toMatchObject({ width: 24, height: 16 });
		expect(text(result.bytes)).not.toContain('JFIF');
		expect(result.bytes.length).toBeLessThan(real.length);
		// Sanitising is stable: the output is itself accepted unchanged.
		expect(sanitiseJpeg(result.bytes, 1600)).toMatchObject({ ok: true, bytes: result.bytes });
	});

	it('rejects a scan with no image data', () => {
		const jpeg = buildJpeg();
		const sos = jpeg.findIndex((_, i) => jpeg[i] === 0xff && jpeg[i + 1] === 0xda);
		// Keep everything up to and including the scan header, then end the image straight away.
		const empty = new Uint8Array([...jpeg.subarray(0, sos + 10), 0xff, 0xd9]);
		expect(sanitiseJpeg(empty, 1600)).toEqual({ ok: false, error: 'JPEG has no image data' });
	});

	it('rejects a scan header whose length does not match its component count', () => {
		const jpeg = buildJpeg();
		const sos = jpeg.findIndex((_, i) => jpeg[i] === 0xff && jpeg[i + 1] === 0xda);
		const wrongCount = jpeg.slice();
		wrongCount[sos + 4] = 3;
		expect(sanitiseJpeg(wrongCount, 1600)).toEqual({ ok: false, error: 'Corrupt JPEG structure' });
		const noComponents = jpeg.slice();
		noComponents[sos + 4] = 0;
		expect(sanitiseJpeg(noComponents, 1600)).toEqual({ ok: false, error: 'Corrupt JPEG structure' });
	});
});

const REAL_JPEG =
	'/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDgqKo6npn9o+X+88vZn+HOc49/aqP/AAjP/Tz/AOQ//r18vUq14zahSuu90j83wWX5TXoRqYrH+zm73j7OUrau2qdnda/OxuUVR0zTP7O8z955m/H8OMYz7+9FdNOU5QTnGz7bniY2lQoYiVPC1faQVrSs430V9HqrPT5XP//Z';
