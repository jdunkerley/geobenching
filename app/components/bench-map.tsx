import { useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type {
  GeoJSONSource,
  Map as MlMap,
  StyleSpecification,
} from "maplibre-gl";
import {
  type Box,
  contains,
  formatBox,
  paddedBox,
  visibleBox,
} from "~/lib/bbox";
import { collapseAttribution, loadMapLibre, STYLE_URL } from "~/lib/maplibre";

export interface BenchSummary {
  id: string;
  note: string | null;
  displayName: string;
  added: string;
  photoKey: string;
}

// Map layers cannot read CSS variables. This is emerald-700, the same colour as --primary.
const GREEN = "#047857";
const BLANK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [
    {
      id: "background",
      type: "background",
      paint: { "background-color": "#e9ecef" },
    },
  ],
};
const EMPTY = { type: "FeatureCollection" as const, features: [] };
/** The most benches `/api/benches` returns for one box. */
const MAX_FEATURES = 2000;
const selectedFilter = (id: string | null) =>
  ["==", ["get", "id"], id ?? ""] as ["==", ["get", string], string];

export function BenchMap({
  selectedId,
  onSelect,
  initialCentre,
}: {
  selectedId: string | null;
  onSelect: (bench: BenchSummary) => void;
  /** Where to open instead of the UK view, for example a bench just added. Read once, when the map is created. */
  initialCentre?: { lat: number; lng: number } | null;
}) {
  const initialCentreRef = useRef(initialCentre);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const onSelectRef = useRef(onSelect);
  const selectedIdRef = useRef(selectedId);
  onSelectRef.current = onSelect;
  selectedIdRef.current = selectedId;
  const [baseMapFailed, setBaseMapFailed] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let map: MlMap | undefined;
    let inflight: AbortController | undefined;

    (async () => {
      const centre = initialCentreRef.current;
      let lib: typeof import("maplibre-gl");
      let m: MlMap;
      try {
        lib = await loadMapLibre();
        if (cancelled || !containerRef.current) return;
        // Throws when the browser cannot provide WebGL, before any map error handler exists.
        m = new lib.Map({
          container: containerRef.current,
          style: STYLE_URL,
          center: centre ? [centre.lng, centre.lat] : [-2, 54],
          zoom: centre ? 16 : 5,
          attributionControl: { compact: true },
        });
      } catch {
        if (!cancelled) setMapFailed(true);
        return;
      }
      map = m;
      mapRef.current = m;
      collapseAttribution(m);
      m.addControl(
        new lib.GeolocateControl({
          positionOptions: { enableHighAccuracy: true },
        }),
        "bottom-left",
      );

      let styleReady = false;
      let failed = false;
      m.on("error", () => {
        // Tile-level errors after the style has loaded are ignored; only a missing style is a base-map failure.
        if (styleReady) return;
        failed = true;
        setBaseMapFailed(true);
        m.setStyle(BLANK_STYLE);
      });

      // The last box loaded and how many benches it held. A view inside it needs no new request,
      // unless the response was cut off at the server's limit.
      let loaded: { box: Box; count: number } | null = null;

      const refresh = async () => {
        const b = m.getBounds();
        const bounds = {
          west: b.getWest(),
          south: b.getSouth(),
          east: b.getEast(),
          north: b.getNorth(),
        };
        if (
          loaded &&
          loaded.count < MAX_FEATURES &&
          contains(loaded.box, visibleBox(bounds))
        ) {
          // Back inside the loaded area: a request started for a view we have left must not replace its benches.
          inflight?.abort();
          return;
        }
        const box = paddedBox(bounds);
        inflight?.abort();
        const controller = new AbortController();
        inflight = controller;
        try {
          const res = await fetch(`/api/benches?bbox=${formatBox(box)}`, {
            signal: controller.signal,
          });
          if (!res.ok) return;
          const data: { features?: unknown } = await res.json();
          if (cancelled || controller.signal.aborted) return;
          (m.getSource("benches") as GeoJSONSource | undefined)?.setData(data);
          loaded = {
            box,
            count: Array.isArray(data?.features)
              ? data.features.length
              : MAX_FEATURES,
          };
        } catch {
          // Aborted, offline or malformed: keep showing the benches already on the map.
        }
      };

      m.on("style.load", () => {
        styleReady = true;
        m.addSource("benches", {
          type: "geojson",
          data: EMPTY,
          cluster: true,
          clusterRadius: 40,
          clusterMaxZoom: 14,
        });
        m.addLayer({
          id: "clusters",
          type: "circle",
          source: "benches",
          filter: ["has", "point_count"],
          paint: {
            "circle-color": GREEN,
            "circle-opacity": 0.85,
            "circle-radius": [
              "step",
              ["get", "point_count"],
              16,
              10,
              20,
              50,
              26,
            ],
          },
        });
        if (!failed) {
          m.addLayer({
            id: "cluster-count",
            type: "symbol",
            source: "benches",
            filter: ["has", "point_count"],
            layout: {
              "text-field": ["get", "point_count_abbreviated"],
              "text-size": 13,
              "text-font": ["Noto Sans Regular"],
            },
            paint: { "text-color": "#ffffff" },
          });
        }
        m.addLayer({
          id: "bench-selected",
          type: "circle",
          source: "benches",
          filter: selectedFilter(selectedIdRef.current),
          paint: {
            "circle-color": GREEN,
            "circle-opacity": 0.3,
            "circle-radius": 22,
          },
        });
        m.addLayer({
          id: "bench",
          type: "circle",
          source: "benches",
          filter: ["!", ["has", "point_count"]],
          paint: {
            "circle-color": GREEN,
            "circle-radius": 11,
            "circle-stroke-width": 3,
            "circle-stroke-color": "#ffffff",
          },
        });
        // A new style starts with an empty source, so whatever was loaded before is gone.
        loaded = null;
        refresh();
      });

      m.on("moveend", refresh);

      m.on("click", "clusters", async (event) => {
        const feature = event.features?.[0];
        if (!feature) return;
        try {
          const source = m.getSource("benches") as GeoJSONSource;
          const zoom = await source.getClusterExpansionZoom(
            feature.properties.cluster_id,
          );
          m.easeTo({
            center: (feature.geometry as { coordinates: number[] })
              .coordinates as [number, number],
            zoom,
          });
        } catch {
          // The map was removed or the cluster no longer exists; nothing to zoom to.
        }
      });

      m.on("click", "bench", (event) => {
        const p = event.features?.[0]?.properties;
        if (!p) return;
        onSelectRef.current({
          id: String(p.id),
          note: typeof p.note === "string" ? p.note : null,
          displayName: String(p.displayName),
          added: String(p.added),
          photoKey: String(p.photoKey),
        });
      });

      for (const layer of ["clusters", "bench"]) {
        m.on(
          "mouseenter",
          layer,
          () => (m.getCanvas().style.cursor = "pointer"),
        );
        m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
      }
    })();

    return () => {
      cancelled = true;
      inflight?.abort();
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (map?.getLayer("bench-selected"))
      map.setFilter("bench-selected", selectedFilter(selectedId));
  }, [selectedId]);

  return (
    <>
      {mapFailed && (
        <p className="absolute inset-x-3 top-20 z-10 mx-auto max-w-md rounded-xl border bg-background px-3 py-2 text-center text-sm shadow-md">
          The map could not be shown in this browser.
        </p>
      )}
      {baseMapFailed && (
        <p className="absolute inset-x-3 top-20 z-10 mx-auto max-w-md rounded-xl border bg-background px-3 py-2 text-center text-sm shadow-md">
          The base map is unavailable right now. Benches are still shown.
        </p>
      )}
      <div ref={containerRef} className="size-full" />
    </>
  );
}
