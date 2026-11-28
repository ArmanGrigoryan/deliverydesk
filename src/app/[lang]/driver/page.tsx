import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { acceptAction, deliverAction, failAction, pickUpAction, returnedAction, simulateAction, startAction } from "./actions";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Flash } from "@/components/Flash";
import { db } from "@/lib/db";
import { LAST_INDEX, driverJobs } from "@/lib/delivery";
import { ROUTE_POINTS } from "@/lib/rules";
import { requireUser } from "@/lib/session";
import { signOut } from "@/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Driver", robots: { index: false, follow: false } };

const clock = (d: Date, lang: string) => new Intl.DateTimeFormat(`${lang}-BE`, { timeStyle: "short", timeZone: "Europe/Brussels" }).format(d);

/** The driver's mobile view: big buttons, the assigned jobs and their next step. Positions are simulated; nothing is tracked. */
export default async function DriverPage({ params, searchParams }: PageProps<"/[lang]/driver">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const user = await requireUser(lang);
  if (user.role !== "DRIVER") redirect(`/${lang}/admin`);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.driver;
  const driver = await db.driver.findUnique({ where: { userId: user.id } });
  const [jobs, failed] = driver
    ? await Promise.all([driverJobs(driver.id), db.delivery.findMany({ where: { driverId: driver.id, status: "FAILED" }, include: { zone: true }, orderBy: { deliveryNo: "asc" } })])
    : [[], []];
  async function out() {
    "use server";
    await signOut({ redirectTo: `/${lang}/login` });
  }
  return (
    <div className="mx-auto max-w-md px-3 py-6" data-testid="driver">
      <AutoRefresh seconds={6} />
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{driver ? t.hello.replace("{name}", driver.name) : t.title}</h1>
        <form action={out}><button className="underline">{d.admin.nav.signOut}</button></form>
      </div>
      <Flash sp={sp} errors={d.admin.errors} ok={t.done} />
      <p className="mt-1 text-xs text-muted">{t.simulatedNote}</p>
      {!driver ? <p className="err mt-4">{t.noProfile}</p> : jobs.length === 0 && failed.length === 0 ? <p className="mt-6 text-lg text-muted" data-testid="no-jobs">{t.none}</p> : null}

      <ul className="mt-4 grid gap-4">
        {jobs.map((j) => (
          <li key={j.id} className="card" data-testid="job" data-delivery={j.deliveryNo} data-status={j.status}>
            <div className="flex items-center justify-between gap-2">
              <p className="font-display text-2xl font-bold">#{j.deliveryNo}</p>
              <span className="rounded bg-white px-2 py-1 text-sm font-semibold" data-testid="job-status">{d.track.steps[j.status]}</span>
            </div>
            <p className="mt-2 text-sm"><strong>{t.pickup}:</strong> {j.pickupAddress}</p>
            <p className="text-sm"><strong>{t.drop}:</strong> {j.dropAddress} ({j.zone.name})</p>
            <p className="text-sm"><strong>{t.customer}:</strong> {j.customerName}</p>
            {j.note && <p className="text-sm"><strong>{t.note}:</strong> {j.note}</p>}
            <p className="text-sm text-muted">{t.window}: {clock(j.windowStart, lang)} – {clock(j.windowEnd, lang)}</p>
            <div className="mt-3 grid gap-2">
              {j.status === "ASSIGNED" && <form action={acceptAction.bind(null, lang, j.id)}><button className="btn w-full !min-h-14 text-lg" data-testid="accept">{t.accept}</button></form>}
              {j.status === "ACCEPTED" && <form action={pickUpAction.bind(null, lang, j.id)}><button className="btn w-full !min-h-14 text-lg" data-testid="pickup">{t.pickedUp}</button></form>}
              {j.status === "PICKED_UP" && <form action={startAction.bind(null, lang, j.id)}><button className="btn w-full !min-h-14 text-lg" data-testid="start">{t.start}</button></form>}
              {j.status === "IN_TRANSIT" && (
                <>
                  <p className="text-sm font-semibold" data-testid="job-position">{t.position.replace("{n}", String(j.positionIndex + 1)).replace("{total}", String(ROUTE_POINTS))}</p>
                  {j.positionIndex < LAST_INDEX ? (
                    <form action={simulateAction.bind(null, lang, j.id)}><button className="btn btn-ghost w-full !min-h-14 text-lg" data-testid="simulate">{t.simulate}</button></form>
                  ) : <p className="rounded bg-green-100 p-2 font-semibold text-green-900" data-testid="arrived">{t.arrived}</p>}
                  <form action={deliverAction.bind(null, lang, j.id)} className="grid gap-2" aria-label={t.deliver}>
                    <div><label className="label" htmlFor={`rc-${j.id}`}>{t.recipient}</label><input id={`rc-${j.id}`} name="recipient" className="field" required minLength={2} maxLength={60} /></div>
                    <button className="btn w-full !min-h-14 text-lg" data-testid="deliver">{t.deliver}</button>
                  </form>
                  <form action={failAction.bind(null, lang, j.id)} className="grid gap-2" aria-label={t.fail}>
                    <div><label className="label" htmlFor={`fr-${j.id}`}>{t.reason}</label><input id={`fr-${j.id}`} name="reason" className="field" required minLength={3} maxLength={120} /></div>
                    <button className="btn btn-danger w-full !min-h-14 text-lg" data-testid="fail">{t.fail}</button>
                  </form>
                </>
              )}
            </div>
          </li>
        ))}
        {failed.map((j) => (
          <li key={j.id} className="card" data-testid="job" data-delivery={j.deliveryNo} data-status={j.status}>
            <p className="font-display text-2xl font-bold">#{j.deliveryNo} · {d.track.steps.FAILED}</p>
            <p className="text-sm">{j.failReason}</p>
            <p className="mt-1 text-sm text-danger">{t.failedWaiting}</p>
            <form action={returnedAction.bind(null, lang, j.id)} className="mt-2"><button className="btn w-full !min-h-14 text-lg" data-testid="returned">{t.returned}</button></form>
          </li>
        ))}
      </ul>
    </div>
  );
}
