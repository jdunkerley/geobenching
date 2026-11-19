import { listPublishedInBox } from "~/.server/benches";
import { bindings, requireSameOrigin, requireUser } from "~/.server/guard";
import { getModerator } from "~/.server/moderation";
import { createBench } from "~/.server/upload";
import type { Route } from "./+types/api.benches";

const bad = (message: string) => Response.json({ message }, { status: 400 });

export async function loader({ request }: Route.LoaderArgs) {
  const parts = (new URL(request.url).searchParams.get("bbox") ?? "").split(",").map(Number);
  const [w, s, e, n] = parts;
  const valid =
    parts.length === 4 &&
    parts.every(Number.isFinite) &&
    s < n && s >= -90 && n <= 90 &&
    w >= -180 && w <= 180 && e >= -180 && e <= 180;
  if (!valid) return bad("bbox must be w,s,e,n in degrees.");

  const benches = await listPublishedInBox(bindings().DB, { w, s, e, n });
  return Response.json(
    {
      type: "FeatureCollection",
      features: benches.map((b) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [b.lng, b.lat] },
        properties: { id: b.id, note: b.note, displayName: b.displayName, added: b.added, photoKey: b.photoKey },
      })),
    },
    { headers: { "cache-control": "public, max-age=60" } },
  );
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const user = requireUser(context);
  const env = bindings();

  const form = await request.formData();
  const main = form.get("main");
  const thumb = form.get("thumb");
  if (!(main instanceof File) || !(thumb instanceof File)) return bad("Photo missing.");
  const noteField = form.get("note");

  const result = await createBench(
    { db: env.DB, bucket: env.PHOTOS, moderator: getModerator(env) },
    user,
    {
      main: new Uint8Array(await main.arrayBuffer()),
      thumb: new Uint8Array(await thumb.arrayBuffer()),
      lat: Number(form.get("lat")),
      lng: Number(form.get("lng")),
      note: typeof noteField === "string" ? noteField : null,
    },
  );

  if (result.kind === "error") {
    return Response.json({ message: result.message, resetAt: result.resetAt }, { status: result.httpStatus });
  }
  return Response.json(result, { status: 201 });
}
