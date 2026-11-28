import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { AutoRefresh } from "@/components/AutoRefresh";
import { LiveMap } from "@/components/LiveMap";
import { mapData } from "@/lib/delivery";
import { ROUTE_POINTS } from "@/lib/rules";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function MapPage({ params }: PageProps<"/[lang]/admin/map">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang);
  const d = await getDictionary(lang);
  const t = d.admin.map;
  const rows = await mapData();
  const markers = rows.flatMap(({ d: x, vehicle }) => [
    { lat: x.dropLat, lon: x.dropLon, kind: "D" as const, label: `#${x.deliveryNo} ${x.dropAddress}` },
    ...(x.status === "PENDING" || x.status === "ASSIGNED" || x.status === "ACCEPTED" ? [{ lat: x.pickupLat, lon: x.pickupLon, kind: "P" as const, label: `#${x.deliveryNo} ${x.pickupAddress}` }] : []),
    ...(vehicle ? [{ lat: vehicle.lat, lon: vehicle.lon, kind: "V" as const, label: `#${x.deliveryNo} ${d.track.position.replace("{n}", String(x.positionIndex + 1)).replace("{total}", String(ROUTE_POINTS))}` }] : []),
  ]);
  return (
    <div>
      <AutoRefresh seconds={8} />
      <h1 className="text-3xl font-bold">{t.title}</h1>
      <p className="mt-1 text-sm text-muted">{t.legend}</p>
      {rows.length === 0 ? <p className="mt-4 text-muted">{t.none}</p> : (
        <>
          <div className="mt-4"><LiveMap markers={markers} routes={rows.filter((r) => r.d.status !== "FAILED").map((r) => r.route)} label={t.simulated} /></div>
          <p className="mt-1 text-xs text-muted">{t.simulated}</p>
          <ul className="mt-4 grid gap-1 text-sm" data-testid="map-list">
            {rows.map(({ d: x, vehicle }) => (
              <li key={x.id} data-testid="map-row" data-vehicle={vehicle ? "1" : "0"}>
                <Link className="underline" href={`/${lang}/admin/deliveries/${x.id}`}>#{x.deliveryNo}</Link> · {d.track.steps[x.status]} · {x.driver?.name ?? d.admin.deliveries.unassigned}{vehicle ? ` · ${d.track.position.replace("{n}", String(x.positionIndex + 1)).replace("{total}", String(ROUTE_POINTS))}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
