import { createCookie } from 'react-router';
import { SESSION_COOKIE } from './session';

const base = { path: '/', httpOnly: true, secure: true, sameSite: 'lax' } as const;
const TEN_MINUTES = 600;

export const sessionCookie = createCookie(SESSION_COOKIE, base);
export const oauthStateCookie = createCookie('oauth_state', { ...base, maxAge: TEN_MINUTES });
export const oauthVerifierCookie = createCookie('oauth_verifier', { ...base, maxAge: TEN_MINUTES });

/** A Set-Cookie value that removes the cookie. */
export const clear = (cookie: ReturnType<typeof createCookie>) => cookie.serialize('', { maxAge: 0 });
