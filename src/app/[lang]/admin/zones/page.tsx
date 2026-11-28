import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { createZoneAction, updateZoneAction } from "../actions";
import { Flash } from "@/components/Flash";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Zones({ params, searchParams }: PageProps<"/[lang]/admin/zones">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang, ["OWNER"]);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.zones;
  const rows = await db.zone.findMany({ orderBy: { name: "asc" } });
  return (
    <div>
      <h1 className="text-3xl font-bold">{t.title}</h1>
      <p className="mt-1 text-sm text-muted">{t.note}</p>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.detail.done} />
      <ul className="mt-4 grid gap-3" data-testid="zones">
        {rows.map((r) => (
          <li key={r.id} className="card" data-testid="zone-row" data-name={r.name}>
            <form action={updateZoneAction.bind(null, lang, r.id)} className="flex flex-wrap items-end gap-3" aria-label={r.name}>
              <p className="min-w-32 font-semibold">{r.name}</p>
              <div><label className="label" htmlFor={`fee-${r.id}`}>{t.fee}</label><input id={`fee-${r.id}`} name="fee" type="number" min={0} max={1000} step="0.01" defaultValue={(r.feeCents / 100).toFixed(2)} className="field w-28" required /></div>
              <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={r.active} /> {t.active}</label>
              <button className="btn btn-ghost">{t.save}</button>
            </form>
          </li>
        ))}
      </ul>
      <form action={createZoneAction.bind(null, lang)} className="card mt-6 grid gap-3 md:grid-cols-3" aria-label={t.add}>
        <h2 className="text-lg font-bold md:col-span-3">{t.add}</h2>
        <div><label className="label" htmlFor="z-name">{t.name}</label><input id="z-name" name="name" className="field" required minLength={2} maxLength={40} /></div>
        <div><label className="label" htmlFor="z-fee">{t.fee}</label><input id="z-fee" name="fee" type="number" min={0} max={1000} step="0.01" defaultValue="5.00" className="field" required /></div>
        <div />
        <div><label className="label" htmlFor="z-lat">{t.lat}</label><input id="z-lat" name="lat" type="number" min={-90} max={90} step="any" defaultValue="50.85" className="field" required /></div>
        <div><label className="label" htmlFor="z-lon">{t.lon}</label><input id="z-lon" name="lon" type="number" min={-180} max={180} step="any" defaultValue="4.35" className="field" required /></div>
        <div className="flex items-end"><button className="btn" data-testid="btn-create-zone">{t.create}</button></div>
      </form>
    </div>
  );
}
