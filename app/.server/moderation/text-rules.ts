/**
 * Fixed rules run before the AI check. They catch the obvious cases at no cost, and still apply when the AI is
 * unavailable. Anything subtler (disguised spellings, insults, home addresses) is left to the AI. Every rule here
 * refuses text outright, so a word or pattern belongs here only if it is almost never innocent on a bench map.
 */

/** Strong swear words and slurs, written plainly. Each also matches with the endings below, so "fuck" covers "fucking". */
const STEMS = [
	'arse',
	'arsehole',
	'asshole',
	'bastard',
	'bellend',
	'bitch',
	'bollocks',
	'bollox',
	'bullshit',
	'crap',
	'cunt',
	'dickhead',
	'fuck',
	'knobhead',
	'nigga',
	'nigger',
	'paki',
	'retard',
	'shit',
	'shite',
	'shithole',
	'slut',
	'spastic',
	'tosser',
	'tranny',
	'twat',
	'wank',
	'wog',
	'whore'
];
const ENDINGS = ['', 's', 'es', 'ed', 'er', 'ers', 'ing', 'in', 'y', 'head', 'heads', 'face'];
/** Stems that are never part of an innocent word, so they are found anywhere, as in "motherfucker". */
const ANYWHERE = ['fuck'];
/**
 * Innocent words that would otherwise match once repeated letters are collapsed: a surname, an Orkney village, a
 * country and river, and a branch of Islam.
 */
const ALLOWED = new Set(['crapper', 'crappers', 'twatt', 'niger', 'shiite', 'shiites']);

/** Letters repeated for emphasis ("fuuuck") or in the spelling ("bollocks") are read as one. */
const collapse = (word: string) => word.replace(/(.)\1+/g, '$1');
const BLOCKED = new Set(STEMS.flatMap((stem) => ENDINGS.map((ending) => collapse(stem + ending))));
const BLOCKED_ANYWHERE = ANYWHERE.map(collapse);
const LOOKALIKES: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' };

const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
/**
 * A web address: a scheme, "www.", a domain ending that is not also an English word, or one that is (".me", ".shop")
 * followed by a path. Word-like endings alone are left to the AI, so "Lovely view.Me and Dad" is not a link. Endings
 * must be lower case, as addresses are almost always typed: a capital after a full stop starts a sentence
 * ("the harbour.Net drying racks").
 */
const LINK =
	/\b[Hh][Tt][Tt][Pp][Ss]?:\/\/|\b[Ww][Ww][Ww]\.|\b[A-Za-z0-9-]+\.(com|net|org|uk|io|biz|ly|xyz)\b|\b[A-Za-z0-9-]+\.(co|me|info|app|dev|online|site|shop|link)\//;
/**
 * A UK or international phone number: ten or more digits, starting with 0 or + (a bracket may come first), allowing
 * spaces, dashes, dots and brackets between them. Other long numbers, such as grid references ("TQ 30000 80000"), are
 * left to the AI.
 */
const PHONE = /(?:\([ \t]*)?(?:\+[ \t()]*|\b(?=0))\d(?:[ \t().-]{0,2}\d){9,}/;
/**
 * Numbers that are not phone numbers, removed before the phone test: plaque dates ("12.03.1923", a pair like
 * "04.06.32-08.07.19") and year ranges ("1914-1918"), and Ordnance Survey grid references ("SU 01234 56789").
 */
const DAY = '(?:0?[1-9]|[12]\\d|3[01])';
const MONTH = '(?:0?[1-9]|1[0-2])';
const YEAR = '(?:1[5-9]|20)\\d\\d';
/**
 * Only real days, months and years count, and never straight after a + or another digit group ("+44-20-7946-0018",
 * "+44-1932-04-06-78"), so no part of a phone number is taken for a date.
 */
const NOT_PHONES = new RegExp(
	[
		`(?<![+\\d][.-]?)\\b${DAY}([./-])${MONTH}\\1${YEAR}\\b`,
		`(?<![+\\d][.-]?)\\b${DAY}([./-])${MONTH}\\2\\d{2}\\s*[-–]?\\s*${DAY}\\2${MONTH}\\2\\d{2}\\b`,
		// ISO dates, as some plaques and most phones write them.
		`(?<![+\\d][.-]?)\\b${YEAR}-${MONTH}-${DAY}\\b`,
		// A year range never sits inside a longer run of digits, so "020-2012-2019" stays a phone number.
		`(?<![+\\d][.-]?)\\b${YEAR}\\s?[-–]\\s?${YEAR}\\b(?![.-]?\\d)`,
		// A grid reference's easting and northing have the same number of digits; a phone number's groups usually do not.
		'\\b[A-Z]{2}\\s{0,2}(?:\\d{3}\\s{0,2}\\d{3}|\\d{4}\\s{0,2}\\d{4}|\\d{5}\\s{0,2}\\d{5})\\b'
	].join('|'),
	'g'
);

/** Which fixed rule the text breaks, if any. */
export function breaksTextRules(text: string): 'offensive' | 'contactDetails' | null {
	// Invisible formatting characters (zero-width spaces and joiners) could otherwise split a word in two.
	const plain = text.normalize('NFKC').replace(/\p{Cf}/gu, '');
	if (EMAIL.test(plain) || LINK.test(plain) || PHONE.test(plain.replace(NOT_PHONES, '|'))) return 'contactDetails';
	const words = plain
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[013457@$]/g, (c) => LOOKALIKES[c] ?? c)
		.split(/[^a-z]+/)
		.filter((w) => !ALLOWED.has(w))
		.map(collapse);
	return words.some((w) => BLOCKED.has(w) || BLOCKED_ANYWHERE.some((s) => w.includes(s))) ? 'offensive' : null;
}
