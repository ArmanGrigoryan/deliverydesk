import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../../dictionaries";
import { acceptAction, assignAction, cancelAction, deliverAction, failAction, pickUpAction, returnedAction, simulateAction, startAction } from "../../actions";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Flash } from "@/components/Flash";
import { LiveMap } from "@/components/LiveMap";
import { db } from "@/lib/db";
import { LAST_INDEX, routeOf } from "@/lib/delivery";
import { ROUTE_POINTS, canAssign } from "@/lib/rules";
import { requireUser } from "@/lib/session";
import { formatPrice } from "@/lib/site";

export const dynamic = "force-dynamic";

const clock = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeStyle: "medium", dateStyle: "short", timeZone: "Europe/Brussels" }).format(d);

export default async function DeliveryPage({ params, searchParams }: PageProps<"/[lang]/admin/deliveries/[id]">) {
  const { lang, id } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.detail;
  const x = await db.delivery.findUnique({ where: { id }, include: { zone: true, driver: true, events: { orderBy: { createdAt: "desc" } } } });
  if (!x) notFound();
  const drivers = await db.driver.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  const route = routeOf(x);
  const veh = x.status === "IN_TRANSIT" ? route[x.positionIndex] : null;
  const markers = [
    { lat: x.pickupLat, lon: x.pickupLon, kind: "P" as const, label: x.pickupAddress },
    { lat: x.dropLat, lon: x.dropLon, kind: "D" as const, label: x.dropAddress },
    ...(veh ? [{ lat: veh.lat, lon: veh.lon, kind: "V" as const, label: d.track.position.replace("{n}", String(x.positionIndex + 1)).replace("{total}", String(ROUTE_POINTS)) }] : []),
  ];
  return (
    <div>
      <AutoRefresh seconds={8} />
      <p className="mb-2"><Link className="underline" href={`/${lang}/admin/deliveries`}>← {t.back}</Link></p>
      <h1 className="text-3xl font-bold">{t.title} #{x.deliveryNo}</h1>
      <p className="mt-1 font-semibold" data-testid="delivery-status">{d.track.steps[x.status]}</p>
      <Flash sp={sp} errors={d.admin.errors} ok={t.done} />
      <div className="card mt-4 grid gap-1 text-sm">
        <p>{d.admin.deliveries.customer}: <strong>{x.customerName}</strong> · {x.customerEmail}</p>
        <p>{t.pickup}: {x.pickupAddress}</p>
        <p>{t.drop}: {x.dropAddress} · {t.zone}: {x.zone.name} · {t.fee}: {formatPrice(x.feeCents, lang)}</p>
        <p>{t.distance}: {x.distanceKm} km · {t.window}: {clock(x.windowStart)} – {clock(x.windowEnd).slice(-8)}</p>
        {x.note && <p>{d.driver.note}: {x.note}</p>}
        {x.recipientName && <p>{d.track.received.replace("{name}", x.recipientName)}</p>}
        {x.failReason && <p className="text-danger">{x.failReason}</p>}
      </div>

      <h2 className="mt-6 text-xl font-bold">{t.assignTitle}: <span data-testid="assigned-driver">{x.driver?.name ?? d.admin.deliveries.unassigned}</span></h2>
      {canAssign(x.status) && (
        <form action={assignAction.bind(null, lang, x.id)} className="mt-2 flex flex-wrap items-end gap-2" aria-label={t.assignTitle}>
          <div><label className="label" htmlFor="driver">{d.admin.deliveries.assignTo}</label>
            <select id="driver" name="driver" className="field">{drivers.map((dr) => <option key={dr.id} value={dr.id}>{dr.name} ({dr.vehicle})</option>)}</select></div>
          <button className="btn" data-testid="assign">{d.admin.deliveries.assign}</button>
        </form>
      )}

      <h2 className="mt-6 text-xl font-bold">{t.actions}</h2>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        {x.status === "ASSIGNED" && <form action={acceptAction.bind(null, lang, x.id)}><button className="btn" data-testid="accept">{t.accept}</button></form>}
        {x.status === "ACCEPTED" && <form action={pickUpAction.bind(null, lang, x.id)}><button className="btn" data-testid="pickup">{t.pickedUp}</button></form>}
        {x.status === "PICKED_UP" && <form action={startAction.bind(null, lang, x.id)}><button className="btn" data-testid="start">{t.start}</button></form>}
        {x.status === "IN_TRANSIT" && (
          <>
            {x.positionIndex < LAST_INDEX ? <form action={simulateAction.bind(null, lang, x.id)}><button className="btn btn-ghost" data-testid="simulate">{t.simulate}</button></form> : <p className="text-sm font-semibold text-ok" data-testid="arrived">{t.arrivedNote}</p>}
            <form action={deliverAction.bind(null, lang, x.id)} className="flex items-end gap-2" aria-label={t.deliver}>
              <div><label className="label" htmlFor="rec">{t.recipient}</label><input id="rec" name="recipient" className="field w-44" required minLength={2} maxLength={60} /></div>
              <button className="btn" data-testid="deliver">{t.deliver}</button>
            </form>
            <form action={failAction.bind(null, lang, x.id)} className="flex items-end gap-2" aria-label={t.fail}>
              <div><label className="label" htmlFor="why">{t.reason}</label><input id="why" name="reason" className="field w-44" required minLength={3} maxLength={120} /></div>
              <button className="btn btn-ghost" data-testid="fail">{t.fail}</button>
            </form>
          </>
        )}
        {x.status === "FAILED" && <form action={returnedAction.bind(null, lang, x.id)}><button className="btn" data-testid="returned">{t.returned}</button></form>}
        {["PENDING", "ASSIGNED", "ACCEPTED"].includes(x.status) && <form action={cancelAction.bind(null, lang, x.id)}><button className="btn btn-danger" data-testid="cancel">{t.cancel}</button></form>}
      </div>

      <div className="mt-6">
        <LiveMap markers={markers} routes={[route]} label={d.admin.map.simulated} />
        <p className="mt-1 text-xs text-muted">{d.admin.map.legend} · {d.admin.map.simulated}</p>
        {x.status === "IN_TRANSIT" && <p className="text-sm font-semibold" data-testid="position">{d.track.position.replace("{n}", String(x.positionIndex + 1)).replace("{total}", String(ROUTE_POINTS))}</p>}
      </div>

      <h2 className="mt-6 text-xl font-bold">{t.history}</h2>
      <ul className="mt-2 grid gap-1 text-sm" data-testid="history">
        {x.events.map((e) => <li key={e.id}><time dateTime={e.createdAt.toISOString()}>{clock(e.createdAt)}</time> · {d.track.steps[e.toStatus]} · {e.actor}{e.note ? ` – ${e.note}` : ""}</li>)}
      </ul>
      <p className="mt-4"><Link className="underline" href={`/${lang}/track/${x.token}`}>{t.track}</Link></p>
    </div>
  );
}
