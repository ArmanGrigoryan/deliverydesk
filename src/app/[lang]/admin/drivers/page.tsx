import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { createDriverAction, updateDriverAction } from "../actions";
import { Flash } from "@/components/Flash";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Drivers({ params, searchParams }: PageProps<"/[lang]/admin/drivers">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang, ["OWNER"]);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.drivers;
  const rows = await db.driver.findMany({ include: { user: { select: { email: true } } }, orderBy: { name: "asc" } });
  return (
    <div>
      <h1 className="text-3xl font-bold">{t.title}</h1>
      <p className="mt-1 text-sm text-muted">{t.note}</p>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.detail.done} />
      <ul className="mt-4 grid gap-3" data-testid="drivers">
        {rows.map((r) => (
          <li key={r.id} className="card" data-testid="driver-row" data-name={r.name}>
            <form action={updateDriverAction.bind(null, lang, r.id)} className="flex flex-wrap items-end gap-3" aria-label={r.name}>
              <div className="min-w-40"><p className="font-semibold">{r.name}</p><p className="text-sm text-muted">{r.vehicle} · {t.login}: {r.user?.email ?? t.none}</p></div>
              <div><label className="label" htmlFor={`cap-${r.id}`}>{t.capacity}</label><input id={`cap-${r.id}`} name="capacity" type="number" min={1} max={20} step={1} defaultValue={r.capacity} className="field w-24" required /></div>
              <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={r.active} /> {t.active}</label>
              <button className="btn btn-ghost">{t.save}</button>
            </form>
          </li>
        ))}
      </ul>
      <form action={createDriverAction.bind(null, lang)} className="card mt-6 grid gap-3 md:grid-cols-4" aria-label={t.add}>
        <h2 className="text-lg font-bold md:col-span-4">{t.add}</h2>
        <div><label className="label" htmlFor="d-name">{t.name}</label><input id="d-name" name="name" className="field" required minLength={2} maxLength={40} /></div>
        <div><label className="label" htmlFor="d-veh">{t.vehicle}</label><input id="d-veh" name="vehicle" className="field" required minLength={2} maxLength={40} /></div>
        <div><label className="label" htmlFor="d-cap">{t.capacity}</label><input id="d-cap" name="capacity" type="number" min={1} max={20} step={1} defaultValue={3} className="field" required /></div>
        <div className="flex items-end"><button className="btn" data-testid="btn-create-driver">{t.create}</button></div>
      </form>
    </div>
  );
}
