import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { createDeliveryAction } from "../actions";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Flash } from "@/components/Flash";
import { db } from "@/lib/db";
import { isLate, type Status } from "@/lib/rules";
import { requireUser } from "@/lib/session";
import { formatPrice } from "@/lib/site";

export const dynamic = "force-dynamic";

const STATUSES = ["PENDING", "ASSIGNED", "ACCEPTED", "PICKED_UP", "IN_TRANSIT", "DELIVERED", "FAILED", "RETURNED", "CANCELLED"] as const;
const clock = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeStyle: "short", dateStyle: "short", timeZone: "Europe/Brussels" }).format(d);

export default async function Deliveries({ params, searchParams }: PageProps<"/[lang]/admin/deliveries">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang);
  const sp = await searchParams;
  const status = STATUSES.find((s) => s === sp.status);
  const d = await getDictionary(lang);
  const t = d.admin.deliveries;
  const [rows, zones] = await Promise.all([
    db.delivery.findMany({ where: status ? { status } : {}, include: { zone: true, driver: { select: { name: true } } }, orderBy: { deliveryNo: "desc" }, take: 100 }),
    db.zone.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
  ]);
  const now = new Date();
  return (
    <div>
      <AutoRefresh seconds={10} />
      <h1 className="text-3xl font-bold">{t.title}</h1>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.detail.done} />
      <form action={createDeliveryAction.bind(null, lang)} className="card mt-4 grid gap-3 md:grid-cols-3" aria-label={t.new}>
        <h2 className="text-lg font-bold md:col-span-3">{t.new}</h2>
        <div><label className="label" htmlFor="n-name">{d.home.name}</label><input id="n-name" name="name" className="field" required minLength={2} maxLength={60} /></div>
        <div><label className="label" htmlFor="n-email">{d.home.email}</label><input id="n-email" name="email" type="email" className="field" required maxLength={120} /></div>
        <div><label className="label" htmlFor="n-zone">{d.home.zone}</label><select id="n-zone" name="zone" className="field">{zones.map((z) => <option key={z.id} value={z.id}>{z.name} · {formatPrice(z.feeCents, lang)}</option>)}</select></div>
        <div className="md:col-span-1"><label className="label" htmlFor="n-pickup">{d.home.pickup}</label><input id="n-pickup" name="pickup" className="field" required minLength={5} maxLength={120} /></div>
        <div className="md:col-span-1"><label className="label" htmlFor="n-drop">{d.home.drop}</label><input id="n-drop" name="drop" className="field" required minLength={5} maxLength={120} /></div>
        <div className="flex items-end"><button className="btn" data-testid="btn-create-delivery">{t.create}</button></div>
      </form>

      <form method="get" className="mt-6 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="status">{t.status}</label>
          <select id="status" name="status" defaultValue={status ?? ""} className="field"><option value="">{t.all}</option>{STATUSES.map((s) => <option key={s} value={s}>{d.track.steps[s]}</option>)}</select></div>
        <button className="btn btn-ghost">{t.filter}</button>
      </form>
      {rows.length === 0 ? <p className="mt-6 text-muted">{t.empty}</p> : (
        <div className="card mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="deliveries">
            <caption className="sr-only">{t.title}</caption>
            <thead><tr className="border-b border-line"><th className="py-2">{t.no}</th><th>{t.customer}</th><th>{t.zone}</th><th>{t.status}</th><th>{t.driver}</th><th>{t.window}</th><th> </th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line" data-testid="delivery-row" data-delivery={r.deliveryNo}>
                  <td className="py-2 font-mono font-semibold">#{r.deliveryNo}</td><td>{r.customerName}</td><td>{r.zone.name}</td>
                  <td>{d.track.steps[r.status]}{isLate(r.windowEnd, r.status as Status, now) && <span className="ml-1 rounded bg-danger px-1 text-xs text-white">{t.late}</span>}</td>
                  <td>{r.driver?.name ?? t.unassigned}</td><td className="font-mono text-xs">{clock(r.windowStart)}–{clock(r.windowEnd).slice(-5)}</td>
                  <td><Link className="underline" href={`/${lang}/admin/deliveries/${r.id}`}>{t.open}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
