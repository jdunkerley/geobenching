export type SanitiseResult = { ok: true; bytes: Uint8Array; width: number; height: number } | { ok: false; error: string };

const fail = (error: string): SanitiseResult => ({ ok: false, error });

/**
 * Validates JPEG structure and keeps only an allowlist of marker segments: frame headers, Huffman,
 * quantisation, restart and scan data. APPn and COM segments (EXIF, XMP, ICC, JFIF, comments) are dropped.
 * Any other marker is rejected, so unknown length-prefixed segments cannot carry data through.
 * Never decodes pixels: it walks segment headers and uses native indexOf over scan data,
 * which keeps it inside the Workers free-plan CPU budget.
 */
export function sanitiseJpeg(input: Uint8Array, maxDimension: number): SanitiseResult {
	if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) return fail('Not a JPEG file');

	const keep: Array<[number, number]> = [[0, 2]];
	let pos = 2;
	let width = 0;
	let height = 0;
	let sawFrame = false;
	let sawScan = false;

	for (;;) {
		if (pos + 2 > input.length) return fail('Truncated JPEG');
		if (input[pos] !== 0xff) return fail('Corrupt JPEG structure');
		const marker = input[pos + 1];

		if (marker === 0xff) {
			pos += 1; // fill byte
			continue;
		}
		if (marker === 0xd9) {
			if (pos + 2 !== input.length) return fail('Unexpected data after end of image');
			keep.push([pos, pos + 2]);
			break;
		}
		if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
			return fail('Corrupt JPEG structure');
		}

		if (pos + 4 > input.length) return fail('Truncated JPEG');
		const length = (input[pos + 2] << 8) | input[pos + 3];
		const end = pos + 2 + length;
		if (length < 2 || end > input.length) return fail('Truncated JPEG');

		const isMetadata = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
		const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

		if (isFrame) {
			if (length < 8) return fail('Corrupt JPEG structure');
			height = (input[pos + 5] << 8) | input[pos + 6];
			width = (input[pos + 7] << 8) | input[pos + 8];
			if (!width || !height || width > maxDimension || height > maxDimension) {
				return fail('Image dimensions out of range');
			}
			sawFrame = true;
		}

		if (marker === 0xda) {
			if (!sawFrame) return fail('Corrupt JPEG structure');
			// Scan header: component count (1 to 4), two bytes per component, then three more bytes.
			const components = input[pos + 4];
			if (components < 1 || components > 4 || length !== 6 + 2 * components) return fail('Corrupt JPEG structure');
			// A scan must be followed by at least one byte of image data.
			if (end + 1 >= input.length || (input[end] === 0xff && input[end + 1] !== 0x00)) return fail('JPEG has no image data');
			sawScan = true;
			let p = end;
			for (;;) {
				const i = input.indexOf(0xff, p);
				if (i === -1 || i + 1 >= input.length) return fail('Truncated JPEG');
				const next = input[i + 1];
				if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
					p = i + 2; // stuffed byte or restart marker: still scan data
				} else if (next === 0xff) {
					p = i + 1;
				} else {
					p = i;
					break;
				}
			}
			keep.push([pos, p]);
			pos = p;
			continue;
		}

		if (!isMetadata) {
			const isKept =
				isFrame ||
				marker === 0xc4 || // DHT
				marker === 0xcc || // DAC
				marker === 0xdb || // DQT
				marker === 0xdc || // DNL
				marker === 0xdd || // DRI
				marker === 0xdf; // EXP
			if (!isKept) return fail('Corrupt JPEG structure');
			keep.push([pos, end]);
		}
		pos = end;
	}

	if (!sawScan) return fail('JPEG has no image data');

	const total = keep.reduce((n, [a, b]) => n + (b - a), 0);
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const [a, b] of keep) {
		bytes.set(input.subarray(a, b), offset);
		offset += b - a;
	}
	return { ok: true, bytes, width, height };
}
