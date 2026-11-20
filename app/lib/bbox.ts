/** Map bounds as MapLibre reports them: longitudes are not wrapped and east is always greater than west. */
export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** The box the API takes: longitudes in [-180, 180], with w > e for a box across the antimeridian. */
export interface Box {
  w: number;
  s: number;
  e: number;
  n: number;
}

const WORLD_W = -180;
const WORLD_E = 180;

const mod360 = (x: number) => ((x % 360) + 360) % 360;
/** Wraps into [-180, 180), for a west edge. */
const wrapWest = (lng: number) => mod360(lng + 180) - 180;
/** Wraps into (-180, 180], for an east edge. */
const wrapEast = (lng: number) => -wrapWest(-lng);
const clampLat = (lat: number) => Math.min(90, Math.max(-90, lat));

function toBox(west: number, south: number, east: number, north: number): Box {
  const s = clampLat(south);
  const n = clampLat(north);
  if (east - west >= 360) return { w: WORLD_W, s, e: WORLD_E, n };
  return { w: wrapWest(west), s, e: wrapEast(east), n };
}

export function visibleBox(b: Bounds): Box {
  return toBox(b.west, b.south, b.east, b.north);
}

/**
 * The box to request for a view: half its width and height again on each side, rounded outward to 2 decimal
 * places so that nearby views ask for the same URL and small pans stay inside what is already loaded.
 */
export function paddedBox(b: Bounds): Box {
  const dx = (b.east - b.west) / 2;
  const dy = (b.north - b.south) / 2;
  const down = (x: number) => Math.floor(x * 100) / 100;
  const up = (x: number) => Math.ceil(x * 100) / 100;
  // Rounding outward can widen the box by up to 0.02 degrees, so treat anything that close to 360 as the world.
  const box = toBox(b.west - dx, b.south - dy, b.east + dx, b.north + dy);
  const s = clampLat(down(box.s));
  const n = clampLat(up(box.n));
  if (b.east - b.west + 2 * dx >= 360 - 0.02)
    return { w: WORLD_W, s, e: WORLD_E, n };
  return { w: down(box.w), s, e: up(box.e), n };
}

export function formatBox(box: Box): string {
  return [box.w, box.s, box.e, box.n].map((x) => x.toFixed(2)).join(",");
}

/** Reads "lat,lng" (as in `/?at=`), or null if it is missing, malformed or out of range. */
export function parseCentre(
  raw: string | null,
): { lat: number; lng: number } | null {
  const parts =
    raw
      ?.split(",")
      .map((part) => (part.trim() === "" ? Number.NaN : Number(part))) ?? [];
  if (parts.length !== 2 || !parts.every(Number.isFinite)) return null;
  const [lat, lng] = parts;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

const span = (box: Box) =>
  box.e >= box.w ? box.e - box.w : box.e - box.w + 360;

/** Whether `inner` lies entirely inside `outer`, allowing for boxes across the antimeridian. */
export function contains(outer: Box, inner: Box): boolean {
  if (inner.s < outer.s || inner.n > outer.n) return false;
  if (span(outer) >= 360) return true;
  return mod360(inner.w - outer.w) + span(inner) <= span(outer);
}
