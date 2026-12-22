import type { TextChecker } from '../types';
import { breaksTextRules } from './text-rules';

/**
 * `unchecked` means the fixed rules passed but the AI check failed or timed out, so the caller decides whether to
 * trust the text anyway or hold it for a person to review.
 */
export type TextResult = 'ok' | 'offensive' | 'contactDetails' | 'unchecked';

/** Checks a bench note or display name: the fixed rules first, then the AI. */
export async function checkText(checker: TextChecker, text: string): Promise<TextResult> {
	const broken = breaksTextRules(text);
	if (broken) return broken;
	try {
		const verdict = await checker.checkText(text);
		if (verdict.offensive) return 'offensive';
		if (verdict.contactDetails) return 'contactDetails';
		return 'ok';
	} catch (error) {
		console.error('Text check failed', error);
		return 'unchecked';
	}
}
