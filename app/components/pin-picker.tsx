import { useEffect, useRef } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Marker, Map as MlMap } from "maplibre-gl";
import { collapseAttribution, loadMapLibre, STYLE_URL } from "~/lib/maplibre";

type Position = { lat: number; lng: number };

/** A small map with one draggable pin. Tap the map or drag the pin to choose a location. */
export function PinPicker({
  pin,
  onPinChange,
}: {
  pin: Position | null;
  onPinChange: (pin: Position) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const libRef = useRef<typeof import("maplibre-gl") | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const onPinChangeRef = useRef(onPinChange);
  const pinRef = useRef(pin);
  onPinChangeRef.current = onPinChange;
  pinRef.current = pin;

  function place(at: Position) {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib) return;
    if (!markerRef.current) {
      const marker = new lib.Marker({
        draggable: true,
        color: "var(--primary)",
      })
        .setLngLat([at.lng, at.lat])
        .addTo(map);
      marker.on("dragend", () => {
        // wrap() brings a pin dropped on a repeated copy of the world back into -180 to 180.
        const moved = marker.getLngLat().wrap();
        onPinChangeRef.current({ lat: moved.lat, lng: moved.lng });
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLngLat([at.lng, at.lat]);
    }
    map.easeTo({
      center: [at.lng, at.lat],
      zoom: Math.max(map.getZoom(), 15.5),
    });
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the map is created once; later pin changes are handled by the effect below.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const lib = await loadMapLibre();
      if (cancelled || !containerRef.current) return;
      libRef.current = lib;
      const start = pinRef.current;
      const map = new lib.Map({
        container: containerRef.current,
        style: STYLE_URL,
        center: start ? [start.lng, start.lat] : [-2, 54],
        zoom: start ? 15.5 : 5,
        attributionControl: { compact: true },
      });
      mapRef.current = map;
      collapseAttribution(map);
      map.on("click", (event) => {
        const at = event.lngLat.wrap();
        onPinChangeRef.current({ lat: at.lat, lng: at.lng });
      });
      if (pinRef.current) place(pinRef.current);
    })();
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run only when the coordinates change, not when the pin object or place() is recreated.
  useEffect(() => {
    if (pin) place(pin);
    else {
      markerRef.current?.remove();
      markerRef.current = null;
    }
  }, [pin?.lat, pin?.lng]);

  return <div ref={containerRef} className="size-full" />;
}
