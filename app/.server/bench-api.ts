import { type BenchDetail, getBenchDetail } from './benches';
import { crossSiteDenial, deny, methodNotAllowed, readFormCapped, signedIn } from './http';
import { removeVisit } from './lifecycle';
import { flagMissing } from './missing';
import type { User } from './types';
import { submitVisit, type VisitDeps, type VisitPhoto } from './visit-upload';

const NO_STORE = { 'cache-control': 'private, no-store' };

/**
 * The bench as the caller now sees it, read after a write has committed. A failed read must not turn a saved
 * visit or flag into an error, so it gives null and the drawer fetches the detail again.
 */
async function detailAfterWrite(db: D1Database, benchId: string, user: User): Promise<BenchDetail | null> {
	try {
		return await getBenchDetail(db, benchId, user);
	} catch (error) {
		console.error('Reading the bench after a write failed', error);
		return null;
	}
}

/** GET /api/benches/:id: the drawer's data. Never cached: it depends on the caller. */
export async function handleBenchDetail(request: Request, benchId: string, viewer: User | null, db: D1Database): Promise<Response> {
	if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed(['GET', 'HEAD']);
	const detail = await getBenchDetail(db, benchId, viewer);
	if (!detail) return Response.json({ message: 'Bench not found.' }, { status: 404, headers: NO_STORE });
	return Response.json(detail, { headers: NO_STORE });
}

/** POST records a visit submission (multipart, with both photo sizes or neither); DELETE removes the caller's visit. */
export async function handleVisit(request: Request, benchId: string, user: User | null, deps: VisitDeps): Promise<Response> {
	if (request.method !== 'POST' && request.method !== 'DELETE') return methodNotAllowed(['POST', 'DELETE']);
	const crossSite = crossSiteDenial(request);
	if (crossSite) return crossSite;
	// Suspended users may still remove their own visits, as they may delete their account.
	const auth = signedIn(user, { allowSuspended: request.method === 'DELETE' });
	if (auth.denied) return auth.denied;

	if (request.method === 'DELETE') {
		await removeVisit(deps.db, deps.bucket, benchId, auth.user.id);
		return new Response(null, { status: 204 });
	}

	// Only a multipart body is read; anything else is refused before a byte of it is.
	if (!/^multipart\/form-data\s*;/i.test(request.headers.get('content-type') ?? '')) {
		return deny(415, 'Send the visit as multipart/form-data.');
	}
	const form = await readFormCapped(request);
	if (form instanceof Response) return form;
	const main = form.get('main');
	const thumb = form.get('thumb');
	if ((main === null) !== (thumb === null)) return deny(400, 'Send both photo sizes or neither.');
	let photo: VisitPhoto | null = null;
	if (main !== null) {
		if (!(main instanceof File) || !(thumb instanceof File)) return deny(400, 'Photo missing.');
		photo = { main: new Uint8Array(await main.arrayBuffer()), thumb: new Uint8Array(await thumb.arrayBuffer()) };
	}

	const result = await submitVisit(deps, auth.user, benchId, photo);
	if (result.kind === 'error') {
		return Response.json({ message: result.message, resetAt: result.resetAt }, { status: result.httpStatus });
	}
	// The visit is saved. The map updates the bench in place from these counts.
	return Response.json({ photo: result.photo, detail: await detailAfterWrite(deps.db, benchId, auth.user) });
}

/** POST flags the bench as missing. */
export async function handleMissing(request: Request, benchId: string, user: User | null, db: D1Database): Promise<Response> {
	if (request.method !== 'POST') return methodNotAllowed(['POST']);
	const crossSite = crossSiteDenial(request);
	if (crossSite) return crossSite;
	const auth = signedIn(user);
	if (auth.denied) return auth.denied;
	const outcome = await flagMissing(db, benchId, auth.user.id);
	if (outcome === 'not_found') return deny(404, 'Bench not found.');
	return Response.json({ outcome, detail: await detailAfterWrite(db, benchId, auth.user) });
}
