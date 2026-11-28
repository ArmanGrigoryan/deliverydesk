"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";

export type MapMarker = { lat: number; lon: number; kind: "P" | "D" | "V"; label: string };
export type MapRoute = { lat: number; lon: number }[];

/**
 * An OpenStreetMap map (Leaflet, no paid API). Every position drawn here is SIMULATED; the pages that use it say so.
 * Markers use plain HTML icons, so no image files are needed.
 */
export function DeliveryMap({ markers, routes, label }: { markers: MapMarker[]; routes: MapRoute[]; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const sig = JSON.stringify({ markers, routes });
  useEffect(() => {
    let map: import("leaflet").Map | null = null;
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !el.current) return;
      const data = JSON.parse(sig) as { markers: MapMarker[]; routes: MapRoute[] };
      map = L.map(el.current, { scrollWheelZoom: false }).setView([50.8503, 4.3517], 12);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap contributors" }).addTo(map);
      const pts: [number, number][] = [];
      for (const r of data.routes) L.polyline(r.map((p) => [p.lat, p.lon] as [number, number]), { color: "#c2410c", weight: 3, dashArray: "6 6" }).addTo(map);
      for (const m of data.markers) {
        L.marker([m.lat, m.lon], { title: m.label, alt: m.label, icon: L.divIcon({ className: "", html: `<span class="dd-marker dd-${m.kind}">${m.kind}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] }) }).addTo(map);
        pts.push([m.lat, m.lon]);
      }
      if (pts.length > 0) map.fitBounds(pts, { padding: [30, 30], maxZoom: 15 });
    })();
    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [sig]);
  return <div ref={el} role="region" aria-label={label} className="h-80 w-full rounded border border-line" data-testid="map" />;
}
