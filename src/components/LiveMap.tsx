"use client";

import dynamic from "next/dynamic";
import type { MapMarker, MapRoute } from "./DeliveryMap";

// Leaflet needs the browser, so the map is only rendered on the client.
const Map = dynamic(() => import("./DeliveryMap").then((m) => m.DeliveryMap), { ssr: false, loading: () => <div className="h-80 w-full animate-pulse rounded border border-line bg-white" /> });

export function LiveMap(props: { markers: MapMarker[]; routes: MapRoute[]; label: string }) {
  return <Map {...props} />;
}
