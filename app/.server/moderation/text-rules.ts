/**
 * Fixed rules run before the AI check. They catch the obvious cases at no cost, and still apply when the AI is
 * unavailable. Anything subtler (disguised spellings, insults, home addresses) is left to the AI.
 */

/** Strong swear words, written plainly. Each also matches with the endings below, so "fuck" covers "fucking". */
const STEMS = [
	'arse',
	'arsehole',
	'asshole',
	'bastard',
	'bellend',
	'bitch',
	'bollocks',
	'crap',
	'cunt',
	'dickhead',
	'fuck',
	'knobhead',
	'prick',
	'shit',
	'slut',
	'tosser',
	'twat',
	'wank',
	'whore'
];
const ENDINGS = ['', 's', 'es', 'ed', 'er', 'ers', 'ing', 'in', 'y', 'head', 'heads', 'face'];
/** Stems that are never part of an innocent word, so they are found anywhere, as in "motherfucker". */
const ANYWHERE = ['fuck'];

/** Letters repeated for emphasis ("fuuuck") or in the spelling ("bollocks") are read as one. */
const collapse = (word: string) => word.replace(/(.)\1+/g, '$1');
const BLOCKED = new Set(STEMS.flatMap((stem) => ENDINGS.map((ending) => collapse(stem + ending))));
const BLOCKED_ANYWHERE = ANYWHERE.map(collapse);
const LOOKALIKES: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' };

const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const LINK = /\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.(com|net|org|uk|io|co|info|biz|me|ly|app|dev|xyz|online|site|shop|link)\b/i;
/** Ten or more digits, allowing spaces, dashes, dots and brackets between them: a UK or international phone number. */
const PHONE = /\d(?:[\s().-]{0,2}\d){9,}/;

/** Which fixed rule the text breaks, if any. */
export function breaksTextRules(text: string): 'offensive' | 'contactDetails' | null {
	const plain = text.normalize('NFKC');
	if (EMAIL.test(plain) || LINK.test(plain) || PHONE.test(plain)) return 'contactDetails';
	const words = plain
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[013457@$]/g, (c) => LOOKALIKES[c] ?? c)
		.split(/[^a-z]+/)
		.map(collapse);
	return words.some((w) => BLOCKED.has(w) || BLOCKED_ANYWHERE.some((s) => w.includes(s))) ? 'offensive' : null;
}
