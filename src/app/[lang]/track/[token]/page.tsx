import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { AutoRefresh } from "@/components/AutoRefresh";
import { LiveMap } from "@/components/LiveMap";
import { ROUTE_POINTS } from "@/lib/rules";
import { trackView } from "@/lib/delivery";
import { formatPrice } from "@/lib/site";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

const STEPS = ["PENDING", "ASSIGNED", "ACCEPTED", "PICKED_UP", "IN_TRANSIT", "DELIVERED"] as const;
const clock = (d: Date, lang: string) => new Intl.DateTimeFormat(`${lang}-BE`, { timeStyle: "short", dateStyle: "short", timeZone: "Europe/Brussels" }).format(d);

export default async function Track({ params, searchParams }: PageProps<"/[lang]/track/[token]">) {
  const { lang, token } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.track;
  const v = await trackView(token);
  if (!v) notFound();
  const { delivery: x, route, point, late } = v;
  const failed = x.status === "FAILED" || x.status === "RETURNED";
  const idx = STEPS.indexOf(x.status as (typeof STEPS)[number]);
  const markers = [
    { lat: x.pickupLat, lon: x.pickupLon, kind: "P" as const, label: `${t.from}: ${x.pickupAddress}` },
    { lat: x.dropLat, lon: x.dropLon, kind: "D" as const, label: `${t.to}: ${x.dropAddress}` },
    ...(point && x.status === "IN_TRANSIT" ? [{ lat: point.lat, lon: point.lon, kind: "V" as const, label: t.position.replace("{n}", String(x.positionIndex + 1)).replace("{total}", String(ROUTE_POINTS)) }] : []),
  ];
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <AutoRefresh seconds={4} />
      <h1 className="text-4xl font-bold">{t.title}</h1>
      {sp.new && <p className="mt-3 text-lg text-ok" role="status">{t.thanks}</p>}
      <div className="card mt-6 grid gap-1">
        <p><strong>{t.no} #{x.deliveryNo}</strong> · {t.status}: <span className="font-semibold" data-testid="track-status">{t.steps[x.status]}</span></p>
        <p>{t.from}: {x.pickupAddress}</p>
        <p>{t.to}: {x.dropAddress} ({x.zone.name})</p>
        <p data-testid="track-window">{t.window.replace("{from}", clock(x.windowStart, lang)).replace("{to}", clock(x.windowEnd, lang))}</p>
        <p className="text-sm text-muted">{t.windowNote}</p>
        {late && <p className="font-semibold text-danger" data-testid="track-late">{t.late}</p>}
        <p>{x.driver ? t.driver.replace("{name}", x.driver.name).replace("{vehicle}", x.driver.vehicle) : t.noDriver}</p>
        <p>{t.fee}: {formatPrice(x.feeCents, lang)}</p>
        {x.status === "DELIVERED" && x.recipientName && <p className="font-semibold text-ok" data-testid="track-recipient">{t.received.replace("{name}", x.recipientName)}</p>}
        {x.failReason && <p className="font-semibold text-danger">{t.failed.replace("{reason}", x.failReason)}</p>}
      </div>

      {x.status === "CANCELLED" ? <p className="mt-4 font-semibold text-danger">{t.steps.CANCELLED}</p> : failed ? (
        <p className="mt-4 font-semibold text-danger" data-testid="track-failed">{t.steps[x.status]}</p>
      ) : (
        <ol className="mt-6 grid gap-2" data-testid="steps">
          {STEPS.map((s, i) => (
            <li key={s} className={`flex items-center gap-3 rounded border px-3 py-2 ${i === idx ? "border-brass bg-white font-bold" : "border-line"} ${i > idx ? "text-muted" : ""}`} data-state={i < idx ? "done" : i === idx ? "current" : "todo"} aria-current={i === idx ? "step" : undefined}>
              <span aria-hidden>{i < idx ? "✓" : i === idx ? "●" : "○"}</span>{t.steps[s]}
            </li>
          ))}
        </ol>
      )}

      <div className="mt-6">
        <LiveMap markers={markers} routes={[route]} label={t.map} />
        <p className="mt-1 text-xs text-muted" data-testid="map-note">{t.map}</p>
        <p className="text-xs text-muted">{t.mapNote}</p>
        {x.status === "IN_TRANSIT" && <p className="mt-1 text-sm" data-testid="track-position">{t.position.replace("{n}", String(x.positionIndex + 1)).replace("{total}", String(ROUTE_POINTS))}</p>}
      </div>

      <h2 className="mt-8 text-xl font-bold">{t.history}</h2>
      <ul className="mt-2 grid gap-1 text-sm" data-testid="history">
        {[...x.events].reverse().map((e) => <li key={e.id}><time dateTime={e.createdAt.toISOString()}>{clock(e.createdAt, lang)}</time> · {t.steps[e.toStatus]}{e.note ? ` – ${e.note}` : ""}</li>)}
      </ul>
      <p className="mt-6 text-sm text-muted">{t.keep} <span className="break-all font-mono">/{lang}/track/{token}</span></p>
      <p className="mt-1 text-sm text-muted">{t.demoNote}</p>
    </div>
  );
}
