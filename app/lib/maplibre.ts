import type { Map as MlMap } from "maplibre-gl";

export const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

/**
 * MapLibre 6 finds its worker relative to its own file, which breaks once Vite bundles it.
 * Let Vite bundle the worker and tell MapLibre where it ended up.
 */
export async function loadMapLibre() {
  const [lib, worker] = await Promise.all([
    import("maplibre-gl"),
    import("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"),
  ]);
  lib.setWorkerUrl(worker.default);
  return lib;
}

/**
 * Starts the attribution collapsed to its "i" button so it does not sit under other controls.
 * Done on load because MapLibre re-expands it during its first resize.
 */
export function collapseAttribution(map: MlMap): void {
  map.once("load", () => {
    const attribution = map
      .getContainer()
      .querySelector(".maplibregl-ctrl-attrib");
    attribution?.classList.remove("maplibregl-compact-show");
    attribution?.removeAttribute("open");
  });
}
