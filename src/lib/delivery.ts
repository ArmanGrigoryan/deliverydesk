import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { ROUTE_POINTS, WITH_DRIVER, canAssign, canMove, checkMove, completionRate, driverFull, estimateWindow, haversineKm, isActive, isLate, routePoints, simulatedPoint, validAddress, validName, type Status } from "@/lib/rules";

export class DeliveryError extends Error {
  constructor(
    public code: "INVALID" | "NOT_FOUND" | "INACTIVE" | "DRIVER_FULL" | "BAD_STATE" | "WRONG_DRIVER" | "NOT_ARRIVED" | "SAME_DRIVER" | "DUPLICATE",
    public detail?: string,
  ) {
    super(code);
  }
}

type Tx = Prisma.TransactionClient;
const inTx = <T>(fn: (tx: Tx) => Promise<T>) => db.$transaction(fn, { maxWait: 15_000, timeout: 30_000 });
const log = (tx: Tx, actor: string, action: string, entity: string, entityId?: string, detail?: string) => tx.activityLog.create({ data: { actor, action, entity, entityId, detail } });
const ev = (tx: Tx, deliveryId: string, from: Status | null, to: Status, actor: string, note?: string, at?: Date) => tx.deliveryEvent.create({ data: { deliveryId, fromStatus: from, toStatus: to, actor, note: note ?? null, ...(at ? { createdAt: at } : {}) } });

export const LAST_INDEX = ROUTE_POINTS - 1;

export async function getSettings() {
  return (await db.setting.findUnique({ where: { id: 1 } })) ?? { id: 1, depotLat: 50.8503, depotLon: 4.3517, speedKmh: 25, bufferMinutes: 20, windowMinutes: 30 };
}

/** The simulated route of a delivery (pickup to drop-off). */
export const routeOf = (d: { pickupLat: number; pickupLon: number; dropLat: number; dropLon: number }) => routePoints({ lat: d.pickupLat, lon: d.pickupLon }, { lat: d.dropLat, lon: d.dropLon });

export const createInput = z.object({
  customerName: z.string().trim(),
  customerEmail: z.string().trim().email().max(120),
  pickupAddress: z.string().trim(),
  dropAddress: z.string().trim(),
  zoneId: z.string().min(1),
  note: z.string().trim().max(200).optional(),
  locale: z.enum(["en", "nl", "fr"]).default("en"),
});

/**
 * Creates a delivery request. Coordinates are SIMULATED: the pickup is placed around the depot and the drop-off around the chosen zone's
 * centre, derived from the address text, so the same address always lands on the same spot. The estimated window is an estimate.
 */
export async function createDelivery(raw: unknown, actor = "customer", now = new Date()) {
  const p = createInput.safeParse(raw);
  if (!p.success) throw new DeliveryError("INVALID");
  const i = p.data;
  if (!validName(i.customerName) || !validAddress(i.pickupAddress) || !validAddress(i.dropAddress)) throw new DeliveryError("INVALID");
  const [zone, s] = await Promise.all([db.zone.findUnique({ where: { id: i.zoneId } }), getSettings()]);
  if (!zone) throw new DeliveryError("NOT_FOUND");
  if (!zone.active) throw new DeliveryError("INACTIVE", zone.name);
  const pickup = simulatedPoint(i.pickupAddress, { lat: s.depotLat, lon: s.depotLon }, 1);
  const drop = simulatedPoint(i.dropAddress, { lat: zone.lat, lon: zone.lon }, 1.5);
  const km = Math.round(haversineKm(pickup, drop) * 100) / 100;
  const w = estimateWindow(now, km, s.speedKmh, s.bufferMinutes, s.windowMinutes);
  const token = randomBytes(18).toString("base64url");
  return inTx(async (tx) => {
    const d = await tx.delivery.create({
      data: {
        token, customerName: i.customerName, customerEmail: i.customerEmail.toLowerCase(), pickupAddress: i.pickupAddress, dropAddress: i.dropAddress, note: i.note || null, zoneId: zone.id, feeCents: zone.feeCents,
        pickupLat: pickup.lat, pickupLon: pickup.lon, dropLat: drop.lat, dropLon: drop.lon, distanceKm: km, windowStart: w.start, windowEnd: w.end, locale: i.locale, createdAt: now,
      },
    });
    await ev(tx, d.id, null, "PENDING", actor, undefined, now);
    await log(tx, actor, "delivery.created", "Delivery", d.id, `#${d.deliveryNo} ${zone.name}`);
    return d;
  });
}

/**
 * Assigns (or re-assigns, until the driver accepts) a delivery to a driver. The driver's capacity is checked under a per-driver lock,
 * so simultaneous assignments can never push a driver over the limit.
 */
export async function assign(deliveryId: string, driverId: string, actor: string, now = new Date()) {
  return inTx(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"driver:" + driverId}))`;
    const [d, driver] = await Promise.all([tx.delivery.findUnique({ where: { id: deliveryId } }), tx.driver.findUnique({ where: { id: driverId } })]);
    if (!d || !driver) throw new DeliveryError("NOT_FOUND");
    if (!driver.active) throw new DeliveryError("INACTIVE", driver.name);
    if (!canAssign(d.status as Status)) throw new DeliveryError("BAD_STATE");
    if (d.driverId === driverId && d.status === "ASSIGNED") throw new DeliveryError("SAME_DRIVER");
    const holding = await tx.delivery.count({ where: { driverId, status: { in: WITH_DRIVER }, id: { not: deliveryId } } });
    if (driverFull(holding, driver.capacity)) throw new DeliveryError("DRIVER_FULL", driver.name);
    const res = await tx.delivery.updateMany({ where: { id: deliveryId, status: { in: ["PENDING", "ASSIGNED"] } }, data: { status: "ASSIGNED", driverId } });
    if (res.count === 0) throw new DeliveryError("BAD_STATE");
    await ev(tx, deliveryId, d.status as Status, "ASSIGNED", actor, `${d.status === "ASSIGNED" ? "Re-assigned to" : "Assigned to"} ${driver.name}`, now);
    await log(tx, actor, "delivery.assigned", "Delivery", deliveryId, `#${d.deliveryNo} -> ${driver.name}`);
  });
}

type Opts = { actingDriverId?: string; recipientName?: string; reason?: string; now?: Date };

/** A status change by the driver (or by the dispatcher on their behalf). Every change is recorded in the history. */
export async function transition(deliveryId: string, to: Status, actor: string, o: Opts = {}) {
  const now = o.now ?? new Date();
  return inTx(async (tx) => {
    const d = await tx.delivery.findUnique({ where: { id: deliveryId } });
    if (!d) throw new DeliveryError("NOT_FOUND");
    if (o.actingDriverId && d.driverId !== o.actingDriverId) throw new DeliveryError("WRONG_DRIVER");
    if (checkMove(d.status as Status, to) !== "OK") throw new DeliveryError("BAD_STATE");
    const data: Prisma.DeliveryUpdateManyMutationInput = { status: to };
    let note: string | undefined;
    if (to === "IN_TRANSIT") data.positionIndex = 0;
    if (to === "DELIVERED") {
      const who = (o.recipientName ?? "").trim();
      if (who.length < 2 || who.length > 60) throw new DeliveryError("INVALID");
      if (d.positionIndex !== LAST_INDEX) throw new DeliveryError("NOT_ARRIVED");
      data.recipientName = who;
      note = `Received by ${who}`;
    }
    if (to === "FAILED") {
      const why = (o.reason ?? "").trim();
      if (why.length < 3 || why.length > 120) throw new DeliveryError("INVALID");
      data.failReason = why;
      note = why;
    }
    const res = await tx.delivery.updateMany({ where: { id: deliveryId, status: d.status }, data });
    if (res.count === 0) throw new DeliveryError("BAD_STATE");
    await ev(tx, deliveryId, d.status as Status, to, actor, note, now);
    await log(tx, actor, `delivery.${to.toLowerCase()}`, "Delivery", deliveryId, `#${d.deliveryNo} ${d.status} -> ${to}`);
  });
}

export const accept = (id: string, actor: string, o: Opts = {}) => transition(id, "ACCEPTED", actor, o);
export const pickUp = (id: string, actor: string, o: Opts = {}) => transition(id, "PICKED_UP", actor, o);
export const startTransit = (id: string, actor: string, o: Opts = {}) => transition(id, "IN_TRANSIT", actor, o);
export const deliver = (id: string, recipientName: string, actor: string, o: Opts = {}) => transition(id, "DELIVERED", actor, { ...o, recipientName });
export const fail = (id: string, reason: string, actor: string, o: Opts = {}) => transition(id, "FAILED", actor, { ...o, reason });
export const markReturned = (id: string, actor: string, o: Opts = {}) => transition(id, "RETURNED", actor, o);
export const cancel = (id: string, actor: string, o: Opts = {}) => transition(id, "CANCELLED", actor, o);

/**
 * SIMULATED movement: the vehicle moves one point along the stored route. Nothing is tracked: someone presses the button.
 * Only possible while the delivery is in transit; at the last point the vehicle has arrived.
 */
export async function advancePosition(deliveryId: string, actor: string, o: Opts = {}) {
  const now = o.now ?? new Date();
  return inTx(async (tx) => {
    const d = await tx.delivery.findUnique({ where: { id: deliveryId } });
    if (!d) throw new DeliveryError("NOT_FOUND");
    if (o.actingDriverId && d.driverId !== o.actingDriverId) throw new DeliveryError("WRONG_DRIVER");
    if (!canMove(d.status as Status)) throw new DeliveryError("BAD_STATE");
    if (d.positionIndex >= LAST_INDEX) return { index: d.positionIndex, arrived: true };
    const res = await tx.delivery.updateMany({ where: { id: deliveryId, status: "IN_TRANSIT", positionIndex: d.positionIndex }, data: { positionIndex: { increment: 1 } } });
    if (res.count === 0) throw new DeliveryError("BAD_STATE");
    const index = d.positionIndex + 1;
    await ev(tx, deliveryId, "IN_TRANSIT", "IN_TRANSIT", actor, `Simulated position ${index + 1} of ${ROUTE_POINTS}`, now);
    return { index, arrived: index >= LAST_INDEX };
  });
}

/** What the customer's tracking page shows: the delivery, the simulated route and current point, and the history. */
export async function trackView(token: string, now = new Date()) {
  const d = await db.delivery.findUnique({ where: { token }, include: { zone: true, driver: { select: { name: true, vehicle: true } }, events: { orderBy: { createdAt: "asc" } } } });
  if (!d) return null;
  const route = routeOf(d);
  const point = d.status === "IN_TRANSIT" || d.status === "DELIVERED" ? route[d.positionIndex] : null;
  return { delivery: d, route, point, late: isLate(d.windowEnd, d.status as Status, now) };
}

/** Jobs a driver is holding, oldest first (for the driver's mobile view). */
export async function driverJobs(driverId: string) {
  return db.delivery.findMany({ where: { driverId, status: { in: WITH_DRIVER } }, include: { zone: true }, orderBy: [{ windowEnd: "asc" }, { deliveryNo: "asc" }] });
}

/** Dashboard numbers: active deliveries, completion rate over 7 days, late jobs and the workload of every driver. */
export async function stats(now = new Date()) {
  const week = new Date(now.getTime() - 7 * 86_400_000);
  const [open, recent, drivers] = await Promise.all([
    db.delivery.findMany({ where: { status: { in: ["PENDING", ...WITH_DRIVER] } }, select: { status: true, windowEnd: true, driverId: true } }),
    db.delivery.groupBy({ by: ["status"], where: { createdAt: { gte: week, lte: now } }, _count: true }),
    db.driver.findMany({ orderBy: { name: "asc" } }),
  ]);
  const count = (s: string) => recent.find((r) => r.status === s)?._count ?? 0;
  return {
    active: open.filter((o) => isActive(o.status as Status)).length,
    pending: open.filter((o) => o.status === "PENDING").length,
    late: open.filter((o) => isLate(o.windowEnd, o.status as Status, now)).length,
    delivered: count("DELIVERED"),
    failed: count("FAILED") + count("RETURNED"),
    rate: completionRate(count("DELIVERED"), count("FAILED"), count("RETURNED")),
    workload: drivers.map((dr) => ({ driver: dr, holding: open.filter((o) => o.driverId === dr.id && WITH_DRIVER.includes(o.status as Status)).length })),
  };
}

/** Every active delivery with its pickup, drop-off and current simulated vehicle position, for the dispatcher map. */
export async function mapData() {
  const rows = await db.delivery.findMany({ where: { status: { in: ["PENDING", ...WITH_DRIVER, "FAILED"] } }, include: { driver: { select: { name: true } } }, orderBy: { deliveryNo: "asc" } });
  return rows.map((d) => ({ d, route: routeOf(d), vehicle: d.status === "IN_TRANSIT" ? routeOf(d)[d.positionIndex] : null }));
}

// ---- Setup (owner) ----

export async function createZone(i: { name: string; feeCents: number; lat: number; lon: number }, actor: string) {
  const n = i.name.trim();
  if (n.length < 2 || n.length > 40 || !Number.isInteger(i.feeCents) || i.feeCents < 0 || i.feeCents > 100_000 || !(Math.abs(i.lat) <= 90) || !(Math.abs(i.lon) <= 180)) throw new DeliveryError("INVALID");
  if (await db.zone.findUnique({ where: { name: n } })) throw new DeliveryError("DUPLICATE", n);
  return db.$transaction(async (tx) => {
    const z = await tx.zone.create({ data: { name: n, feeCents: i.feeCents, lat: i.lat, lon: i.lon } });
    await log(tx, actor, "zone.created", "Zone", z.id, n);
    return z;
  });
}

/** New fees apply to new deliveries only. */
export async function updateZone(id: string, i: { feeCents: number; active: boolean }, actor: string) {
  if (!Number.isInteger(i.feeCents) || i.feeCents < 0 || i.feeCents > 100_000) throw new DeliveryError("INVALID");
  if (!(await db.zone.findUnique({ where: { id } }))) throw new DeliveryError("NOT_FOUND");
  await db.$transaction([db.zone.update({ where: { id }, data: i }), db.activityLog.create({ data: { actor, action: "zone.updated", entity: "Zone", entityId: id, detail: `fee ${i.feeCents} active ${i.active}` } })]);
}

export async function createDriver(i: { name: string; vehicle: string; capacity: number }, actor: string) {
  const n = i.name.trim();
  const v = i.vehicle.trim();
  if (n.length < 2 || n.length > 40 || v.length < 2 || v.length > 40 || !Number.isInteger(i.capacity) || i.capacity < 1 || i.capacity > 20) throw new DeliveryError("INVALID");
  return db.$transaction(async (tx) => {
    const d = await tx.driver.create({ data: { name: n, vehicle: v, capacity: i.capacity } });
    await log(tx, actor, "driver.created", "Driver", d.id, n);
    return d;
  });
}

/** Lowering the capacity never takes jobs away; it only stops new assignments. A driver cannot be deactivated while holding jobs. */
export async function updateDriver(id: string, i: { capacity: number; active: boolean }, actor: string) {
  if (!Number.isInteger(i.capacity) || i.capacity < 1 || i.capacity > 20) throw new DeliveryError("INVALID");
  if (!(await db.driver.findUnique({ where: { id } }))) throw new DeliveryError("NOT_FOUND");
  if (!i.active && (await db.delivery.count({ where: { driverId: id, status: { in: WITH_DRIVER } } })) > 0) throw new DeliveryError("BAD_STATE");
  await db.$transaction([db.driver.update({ where: { id }, data: i }), db.activityLog.create({ data: { actor, action: "driver.updated", entity: "Driver", entityId: id, detail: `capacity ${i.capacity} active ${i.active}` } })]);
}
