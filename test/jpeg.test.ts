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
