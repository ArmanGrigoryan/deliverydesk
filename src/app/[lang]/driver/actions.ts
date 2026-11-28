"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { DeliveryError, accept, advancePosition, deliver, fail, markReturned, pickUp, startTransit } from "@/lib/delivery";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Runs a driver action as the logged-in driver: the service refuses jobs that belong to someone else. */
async function run(lang: string, fn: (actor: string, driverId: string) => Promise<unknown>) {
  const user = await requireUser(lang, ["DRIVER"]);
  const driver = await db.driver.findUnique({ where: { userId: user.id } });
  if (!driver) redirect(`/${lang}/driver?err=NOT_FOUND`);
  try {
    await fn(`${driver.name} (driver)`, driver.id);
  } catch (e) {
    if (e instanceof DeliveryError) redirect(`/${lang}/driver?err=${e.code}`);
    throw e;
  }
  revalidatePath(`/${lang}`, "layout");
  redirect(`/${lang}/driver?ok=1`);
}

export async function acceptAction(lang: string, id: string) {
  await run(lang, (a, d) => accept(id, a, { actingDriverId: d }));
}
export async function pickUpAction(lang: string, id: string) {
  await run(lang, (a, d) => pickUp(id, a, { actingDriverId: d }));
}
export async function startAction(lang: string, id: string) {
  await run(lang, (a, d) => startTransit(id, a, { actingDriverId: d }));
}
export async function simulateAction(lang: string, id: string) {
  await run(lang, (a, d) => advancePosition(id, a, { actingDriverId: d }));
}
export async function deliverAction(lang: string, id: string, fd: FormData) {
  await run(lang, (a, d) => deliver(id, str(fd, "recipient"), a, { actingDriverId: d }));
}
export async function failAction(lang: string, id: string, fd: FormData) {
  await run(lang, (a, d) => fail(id, str(fd, "reason"), a, { actingDriverId: d }));
}
export async function returnedAction(lang: string, id: string) {
  await run(lang, (a, d) => markReturned(id, a, { actingDriverId: d }));
}
