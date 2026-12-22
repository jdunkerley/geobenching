import { isSameOrigin, readBodyCapped } from './input';
import type { User } from './types';

/** Both photos at their limits plus the form fields fit well inside this. */
export const MAX_UPLOAD_BYTES = 2_000_000;

export const deny = (status: number, message: string): Response => Response.json({ message }, { status });

/** The CSRF check for every mutation: the Origin header must be exactly the site's origin. */
export function crossSiteDenial(request: Request): Response | null {
	return isSameOrigin(request.headers.get('origin'), request.url) ? null : deny(403, 'Cross-site request blocked.');
}

export type SignedIn = { user: User; denied?: undefined } | { user?: undefined; denied: Response };

/** The caller, or the refusal: 401 when signed out, 403 when suspended unless the action allows suspended users. */
export function signedIn(user: User | null, options: { allowSuspended?: boolean } = {}): SignedIn {
	if (!user) return { denied: deny(401, 'Please sign in.') };
	if (user.banned && !options.allowSuspended) return { denied: deny(403, 'This account has been suspended.') };
	return { user };
}

export function adminOnly(user: User | null): SignedIn {
	const auth = signedIn(user);
	if (auth.denied || auth.user.role === 'admin') return auth;
	return { denied: deny(403, 'Admins only.') };
}

export function methodNotAllowed(allowed: string[]): Response {
	return new Response('Method not allowed', { status: 405, headers: { allow: allowed.join(', ') } });
}

/**
 * Reads a multipart body, refusing a declared oversized body at once and then capping the bytes actually read,
 * so the limit holds whether or not Content-Length is sent. Returns a 400 response when it cannot.
 */
export async function readFormCapped(request: Request, maxBytes: number = MAX_UPLOAD_BYTES): Promise<FormData | Response> {
	if (Number(request.headers.get('content-length')) > maxBytes) return deny(400, 'The upload is too large.');
	const body = await readBodyCapped(request.body, maxBytes);
	if (!body) return deny(400, 'The upload is too large.');
	try {
		return await new Request(request.url, {
			method: 'POST',
			headers: { 'content-type': request.headers.get('content-type') ?? '' },
			body
		}).formData();
	} catch {
		return deny(400, 'The upload could not be read.');
	}
}
