import { useEffect, useRef } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Map as MlMap, MapMouseEvent, Marker } from "maplibre-gl";
import { cn } from "~/lib/utils";

const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
}

interface MapViewProps {
  center: { lat: number; lng: number };
  zoom: number;
  /** Bench markers. Clicking one calls onSelect. */
  points?: MapPoint[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** A single draggable pin, for choosing a location. */
  pin?: { lat: number; lng: number } | null;
  onPinChange?: (position: { lat: number; lng: number }) => void;
  showControls?: boolean;
  className?: string;
}

function benchMarkerElement(selected: boolean): HTMLDivElement {
  const el = document.createElement("div");
  el.className = cn(
    "size-7 cursor-pointer rounded-full border-[3px] border-white bg-primary shadow-md transition-transform",
    selected && "scale-125 ring-4 ring-primary/30",
  );
  return el;
}

export function MapView({ center, zoom, points, selectedId, onSelect, pin, onPinChange, showControls = true, className }: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const libRef = useRef<typeof import("maplibre-gl") | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const pinRef = useRef<Marker | null>(null);
  const onSelectRef = useRef(onSelect);
  const onPinChangeRef = useRef(onPinChange);
  onSelectRef.current = onSelect;
  onPinChangeRef.current = onPinChange;

  function drawMarkers() {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib) return;
    for (const marker of markersRef.current) marker.remove();
    markersRef.current = (points ?? []).map((point) => {
      const element = benchMarkerElement(point.id === selectedId);
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        onSelectRef.current?.(point.id);
      });
      return new lib.Marker({ element }).setLngLat([point.lng, point.lat]).addTo(map);
    });
  }

  function drawPin() {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib || !pin) return;
    if (!pinRef.current) {
      const marker = new lib.Marker({ draggable: true, color: "var(--primary)" }).setLngLat([pin.lng, pin.lat]).addTo(map);
      marker.on("dragend", () => {
        const at = marker.getLngLat();
        onPinChangeRef.current?.({ lat: at.lat, lng: at.lng });
      });
      pinRef.current = marker;
    } else {
      pinRef.current.setLngLat([pin.lng, pin.lat]);
    }
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // MapLibre 6 finds its worker relative to its own file, which breaks once Vite bundles it.
      // Let Vite bundle the worker and tell MapLibre where it ended up.
      const [lib, worker] = await Promise.all([
        import("maplibre-gl"),
        import("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"),
      ]);
      lib.setWorkerUrl(worker.default);
      if (cancelled || !containerRef.current) return;
      libRef.current = lib;
      const map = new lib.Map({
        container: containerRef.current,
        style: STYLE_URL,
        center: [center.lng, center.lat],
        zoom,
        attributionControl: { compact: true },
      });
      mapRef.current = map;
      // Start with the attribution collapsed to its "i" button so it does not sit under other controls.
      // Done on load because MapLibre re-expands it during its first resize.
      map.once("load", () => {
        const attribution = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
        attribution?.classList.remove("maplibregl-compact-show");
        attribution?.removeAttribute("open");
      });
      if (showControls) {
        map.addControl(new lib.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), "bottom-left");
      }
      if (onPinChangeRef.current) {
        map.on("click", (event: MapMouseEvent) => onPinChangeRef.current?.({ lat: event.lngLat.lat, lng: event.lngLat.lng }));
      }
      drawMarkers();
      drawPin();
    })();
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
      pinRef.current = null;
    };
    // The map is created once; later prop changes are handled by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(drawMarkers, [points, selectedId]);
  useEffect(drawPin, [pin]);

  return <div ref={containerRef} className={cn("size-full", className)} />;
}
