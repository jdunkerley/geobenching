import { env } from 'cloudflare:workers';
import { type RouterContextProvider, redirectDocument } from 'react-router';
import { userContext } from './context';
import { adminOnly, crossSiteDenial, signedIn } from './http';
import type { User } from './types';

export type AppEnv = Env & {
	GOOGLE_CLIENT_ID: string;
	GOOGLE_CLIENT_SECRET: string;
	FAKE_MODERATION?: string;
};

type Context = Pick<RouterContextProvider, 'get'>;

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
	const auth = signedIn(currentUser(context));
	if (auth.denied) throw auth.denied;
	return auth.user;
}

export function requireAdmin(context: Context): User {
	const auth = adminOnly(currentUser(context));
	if (auth.denied) throw auth.denied;
	return auth.user;
}

export function requireSameOrigin(request: Request): void {
	const denied = crossSiteDenial(request);
	if (denied) throw denied;
}
