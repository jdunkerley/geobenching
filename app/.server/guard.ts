import { env } from 'cloudflare:workers';
import { redirectDocument, type RouterContextProvider } from 'react-router';
import { userContext } from './context';
import { isSameOrigin } from './input';
import type { User } from './types';

export type AppEnv = Env & {
	GOOGLE_CLIENT_ID: string;
	GOOGLE_CLIENT_SECRET: string;
	FAKE_MODERATION?: string;
};

type Context = Pick<RouterContextProvider, 'get'>;

const deny = (status: number, message: string) => Response.json({ message }, { status });

export function bindings(): AppEnv {
	return env as AppEnv;
}

export function currentUser(context: Context): User | null {
	return context.get(userContext);
}

/** For pages. Sends signed-out visitors to Google. Banned users are let through so they can delete their account. */
export function requireSignedIn(context: Context): User {
	const user = currentUser(context);
	// A full page load, so a client-side navigation with an expired session still reaches Google.
	if (!user) throw redirectDocument('/auth/google');
	return user;
}

export function requireUser(context: Context): User {
	const user = currentUser(context);
	if (!user) throw deny(401, 'Please sign in.');
	if (user.banned) throw deny(403, 'This account has been suspended.');
	return user;
}

export function requireAdmin(context: Context): User {
	const user = requireUser(context);
	if (user.role !== 'admin') throw deny(403, 'Admins only.');
	return user;
}

export function requireSameOrigin(request: Request): void {
	if (!isSameOrigin(request.headers.get('origin'), request.url)) {
		throw deny(403, 'Cross-site request blocked.');
	}
}
