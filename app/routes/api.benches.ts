import { listPublishedInBox } from "~/.server/benches";
import { bindings, requireSameOrigin, requireUser } from "~/.server/guard";
import { readFormCapped } from "~/.server/http";
import { parseBbox, parseNumber } from "~/.server/input";
import { getModerator, getTextChecker } from "~/.server/moderation";
import { createBench, LIMITS } from "~/.server/upload";
import type { Route } from "./+types/api.benches";

const bad = (message: string) => Response.json({ message }, { status: 400 });

export async function loader({ request }: Route.LoaderArgs) {
  const box = parseBbox(new URL(request.url).searchParams.get("bbox"));
  if (!box) return bad("bbox must be w,s,e,n in degrees.");

  const benches = await listPublishedInBox(bindings().DB, box);
  return Response.json(
    {
      type: "FeatureCollection",
      features: benches.map((b) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [b.lng, b.lat] },
        properties: {
          id: b.id,
          note: b.note,
          displayName: b.displayName,
          added: b.added,
          photoKey: b.photoKey,
          visitCount: b.visitCount,
          lastVisited: b.lastVisited,
          missing: b.missing,
        },
      })),
    },
    { headers: { "cache-control": "public, max-age=60" } },
  );
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const user = requireUser(context);
  const env = bindings();

  const form = await readFormCapped(request);
  if (form instanceof Response) return form;
  const main = form.get("main");
  const thumb = form.get("thumb");
  if (!(main instanceof File) || !(thumb instanceof File))
    return bad("Photo missing.");
  if (main.size > LIMITS.mainBytes) return bad("Photo is too large.");
  if (thumb.size > LIMITS.thumbBytes) return bad("Thumbnail is too large.");
  const lat = parseNumber(form.get("lat"));
  const lng = parseNumber(form.get("lng"));
  if (lat === null || lng === null) return bad("Location missing.");
  const noteField = form.get("note");

  const result = await createBench(
    {
      db: env.DB,
      bucket: env.PHOTOS,
      moderator: getModerator(env),
      textChecker: getTextChecker(env),
    },
    user,
    {
      main: new Uint8Array(await main.arrayBuffer()),
      thumb: new Uint8Array(await thumb.arrayBuffer()),
      lat,
      lng,
      note: typeof noteField === "string" ? noteField : null,
    },
  );

  if (result.kind === "error") {
    return Response.json(
      { message: result.message, resetAt: result.resetAt },
      { status: result.httpStatus },
    );
  }
  return Response.json(result, { status: 201 });
}
