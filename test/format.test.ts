import { describe, expect, it } from 'vitest';
import { describeBench, formatMonth } from '../app/lib/format';

describe('bench copy', () => {
	it('formats a month in UK English', () => {
		expect(formatMonth('2026-11')).toBe('November 2026');
	});

	it('mentions visits only once someone has visited', () => {
		const bench = { displayName: 'Ada', added: '2026-11', visitCount: 0, lastVisited: null };
		expect(describeBench(bench)).toBe('Added by Ada, November 2026');
		expect(describeBench({ ...bench, visitCount: 4, lastVisited: '2027-03' })).toBe('Added by Ada, November 2026 · 4 visits');
		expect(describeBench({ ...bench, visitCount: 1 })).toBe('Added by Ada, November 2026 · 1 visit');
	});
});
