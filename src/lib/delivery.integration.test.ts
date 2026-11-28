import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { ROUTE_POINTS } from "@/lib/rules";
import { DeliveryError, LAST_INDEX, accept, advancePosition, assign, cancel, createDelivery, createDriver, createZone, deliver, driverJobs, fail, markReturned, pickUp, routeOf, startTransit, stats, trackView, transition, updateDriver, updateZone } from "@/lib/delivery";

// All times are in 2040 ("now" is passed in), so these tests never touch the demo deliveries (which are for the real current time).
const T = new Date("2040-02-01T10:00:00Z");
const at = (min: number, base = T) => new Date(base.getTime() + min * 60_000);
const tag = `T${Date.now() % 100000}`;
const emailDomain = "@delivery-test.example";
const driverIds: string[] = [];
const zoneIds: string[] = [];
let zone = "";
let n = 0;

const driver = async (capacity = 3) => {
  const d = await createDriver({ name: `Test driver ${tag}-${++n}`, vehicle: "Test van", capacity }, "test");
  driverIds.push(d.id);
  return d.id;
};
const delivery = (over: Record<string, unknown> = {}, now = T) =>
  createDelivery({ customerName: "Test Customer", customerEmail: `cust${emailDomain}`, pickupAddress: `1 Pickup Street ${++n}, Brussels`, dropAddress: `2 Drop Street ${n}, Brussels`, zoneId: zone, ...over }, "test", now);
/** Runs a delivery all the way to "in transit". */
async function toTransit(driverId: string, now = T) {
  const d = await delivery({}, now);
  await assign(d.id, driverId, "test", now);
  await accept(d.id, "test", { now: at(1, now), actingDriverId: driverId });
  await pickUp(d.id, "test", { now: at(2, now), actingDriverId: driverId });
  await startTransit(d.id, "test", { now: at(3, now), actingDriverId: driverId });
  return d.id;
}
const row = (id: string) => db.delivery.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  await db.setting.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
  zone = (await createZone({ name: `Test zone ${tag}`, feeCents: 450, lat: 50.8466, lon: 4.3528 }, "test")).id;
  zoneIds.push(zone);
});
afterAll(async () => {
  await db.delivery.deleteMany({ where: { customerEmail: { endsWith: emailDomain } } });
  await db.driver.deleteMany({ where: { id: { in: driverIds } } });
  await db.zone.deleteMany({ where: { id: { in: zoneIds } } });
  await db.activityLog.deleteMany({ where: { actor: { in: ["test", "customer"] } } });
  await db.$disconnect();
});

describe("creating deliveries", () => {
  it("fee from the zone, simulated coordinates, an estimated window, history from the start", async () => {
    const d = await delivery();
    expect([d.status, d.feeCents, d.driverId]).toEqual(["PENDING", 450, null]);
    expect(d.distanceKm).toBeGreaterThan(0);
    expect(d.windowStart.getTime()).toBeGreaterThan(T.getTime());
    expect(d.windowEnd.getTime() - d.windowStart.getTime()).toBe(30 * 60_000);
    const events = await db.deliveryEvent.findMany({ where: { deliveryId: d.id } });
    expect(events.map((e) => [e.fromStatus, e.toStatus])).toEqual([[null, "PENDING"]]);
    // the same address always gets the same simulated drop-off point
    const same = await createDelivery({ customerName: "Test Customer", customerEmail: `cust${emailDomain}`, pickupAddress: d.pickupAddress, dropAddress: d.dropAddress, zoneId: zone }, "test", T);
    expect([same.dropLat, same.dropLon]).toEqual([d.dropLat, d.dropLon]);
  });
  it("validates names, addresses, email and zone; inactive zones are refused", async () => {
    await expect(delivery({ customerName: "x" })).rejects.toMatchObject({ code: "INVALID" });
    await expect(delivery({ dropAddress: "abc" })).rejects.toMatchObject({ code: "INVALID" });
    await expect(delivery({ pickupAddress: "" })).rejects.toMatchObject({ code: "INVALID" });
    await expect(delivery({ customerEmail: "bad" })).rejects.toMatchObject({ code: "INVALID" });
    await expect(delivery({ zoneId: "nope" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const z = await createZone({ name: `Test off ${tag}`, feeCents: 100, lat: 50.8, lon: 4.3 }, "test");
    zoneIds.push(z.id);
    await updateZone(z.id, { feeCents: 100, active: false }, "test");
    await expect(delivery({ zoneId: z.id })).rejects.toMatchObject({ code: "INACTIVE" });
  });
});

describe("assigning drivers", () => {
  it("assigns a pending delivery; a driver at capacity is refused; re-assigning frees the first driver", async () => {
    const a = await driver(1);
    const b = await driver(1);
    const d1 = await delivery();
    const d2 = await delivery();
    await assign(d1.id, a, "test", at(1));
    expect((await row(d1.id)).status).toBe("ASSIGNED");
    await expect(assign(d2.id, a, "test", T)).rejects.toMatchObject({ code: "DRIVER_FULL" });
    await expect(assign(d1.id, a, "test", T)).rejects.toMatchObject({ code: "SAME_DRIVER" });
    await assign(d1.id, b, "test", at(2)); // re-assigned: driver a is free again
    await assign(d2.id, a, "test", T);
    expect((await row(d1.id)).driverId).toBe(b);
    expect((await db.deliveryEvent.findMany({ where: { deliveryId: d1.id }, orderBy: { createdAt: "asc" } })).map((e) => e.note)).toEqual([null, expect.stringContaining("Assigned to"), expect.stringContaining("Re-assigned to")]);
  });
  it("5 simultaneous assignments to a driver with capacity 2: exactly 2 succeed", async () => {
    const dr = await driver(2);
    const ds = await Promise.all(Array.from({ length: 5 }, () => delivery()));
    const results = await Promise.allSettled(ds.map((d) => assign(d.id, dr, "test", T)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason.code === "DRIVER_FULL")).toBe(true);
    expect(await db.delivery.count({ where: { driverId: dr } })).toBe(2);
  });
  it("inactive drivers and accepted jobs cannot be assigned", async () => {
    const dr = await driver(3);
    const other = await driver(3);
    const d = await delivery();
    await updateDriver(other, { capacity: 3, active: false }, "test");
    await expect(assign(d.id, other, "test", T)).rejects.toMatchObject({ code: "INACTIVE" });
    await assign(d.id, dr, "test", T);
    await accept(d.id, "test", { actingDriverId: dr, now: at(1) });
    await expect(assign(d.id, dr, "test", T)).rejects.toMatchObject({ code: "BAD_STATE" });
    await expect(assign("nope", dr, "test", T)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("a driver holding jobs cannot be deactivated; lowering the capacity keeps their jobs", async () => {
    const dr = await driver(3);
    const d = await delivery();
    await assign(d.id, dr, "test", T);
    await expect(updateDriver(dr, { capacity: 3, active: false }, "test")).rejects.toMatchObject({ code: "BAD_STATE" });
    await updateDriver(dr, { capacity: 1, active: true }, "test");
    expect((await driverJobs(dr)).map((j) => j.id)).toEqual([d.id]);
  });
});

describe("the delivery journey", () => {
  it("assigned -> accepted -> picked up -> in transit -> simulated movement -> delivered, with the whole history", async () => {
    const dr = await driver();
    const id = await toTransit(dr);
    expect((await row(id)).positionIndex).toBe(0);
    await expect(deliver(id, "Mrs Smith", "test", { actingDriverId: dr })).rejects.toMatchObject({ code: "NOT_ARRIVED" }); // still at the start
    for (let i = 1; i <= LAST_INDEX; i++) {
      const r = await advancePosition(id, "test", { actingDriverId: dr, now: at(3 + i) });
      expect(r).toEqual({ index: i, arrived: i === LAST_INDEX });
    }
    expect(await advancePosition(id, "test", { actingDriverId: dr })).toEqual({ index: LAST_INDEX, arrived: true }); // stays at the destination
    await expect(deliver(id, "x", "test", { actingDriverId: dr })).rejects.toMatchObject({ code: "INVALID" });
    await deliver(id, "Mrs Smith", "test", { actingDriverId: dr, now: at(20) });
    const done = await row(id);
    expect([done.status, done.recipientName]).toEqual(["DELIVERED", "Mrs Smith"]);
    const events = await db.deliveryEvent.findMany({ where: { deliveryId: id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.toStatus)).toEqual(["PENDING", "ASSIGNED", "ACCEPTED", "PICKED_UP", "IN_TRANSIT", ...Array(LAST_INDEX).fill("IN_TRANSIT"), "DELIVERED"]);
    expect(events.at(-1)?.note).toBe("Received by Mrs Smith");
    await expect(advancePosition(id, "test")).rejects.toMatchObject({ code: "BAD_STATE" }); // finished
  });
  it("no skipping steps; movement only while in transit", async () => {
    const dr = await driver();
    const d = await delivery();
    await assign(d.id, dr, "test", T);
    await expect(pickUp(d.id, "test", { actingDriverId: dr })).rejects.toMatchObject({ code: "BAD_STATE" });
    await expect(startTransit(d.id, "test", { actingDriverId: dr })).rejects.toMatchObject({ code: "BAD_STATE" });
    await expect(advancePosition(d.id, "test", { actingDriverId: dr })).rejects.toMatchObject({ code: "BAD_STATE" });
    await accept(d.id, "test", { actingDriverId: dr });
    await expect(accept(d.id, "test", { actingDriverId: dr })).rejects.toMatchObject({ code: "BAD_STATE" });
    await pickUp(d.id, "test", { actingDriverId: dr });
    await expect(advancePosition(d.id, "test", { actingDriverId: dr })).rejects.toMatchObject({ code: "BAD_STATE" }); // picked up, not in transit
    await expect(deliver(d.id, "Someone", "test", { actingDriverId: dr })).rejects.toMatchObject({ code: "BAD_STATE" });
  });
  it("another driver cannot act on the job; the dispatcher (no driver id) can", async () => {
    const mine = await driver();
    const theirs = await driver();
    const d = await delivery();
    await assign(d.id, mine, "test", T);
    await expect(accept(d.id, "test", { actingDriverId: theirs })).rejects.toMatchObject({ code: "WRONG_DRIVER" });
    await accept(d.id, "dispatcher", {}); // on the driver's behalf
    expect((await row(d.id)).status).toBe("ACCEPTED");
  });
  it("a failed delivery needs a reason and is then returned; a delivered one is final", async () => {
    const dr = await driver();
    const id = await toTransit(dr);
    await expect(fail(id, "", "test", { actingDriverId: dr })).rejects.toMatchObject({ code: "INVALID" });
    await fail(id, "Nobody home", "test", { actingDriverId: dr, now: at(15) });
    expect(await row(id)).toMatchObject({ status: "FAILED", failReason: "Nobody home" });
    await expect(deliver(id, "Late", "test")).rejects.toMatchObject({ code: "BAD_STATE" });
    await markReturned(id, "test", { actingDriverId: dr, now: at(40) });
    expect((await row(id)).status).toBe("RETURNED");
    await expect(transition(id, "DELIVERED", "test", { recipientName: "x" })).rejects.toMatchObject({ code: "BAD_STATE" });
  });
  it("cancelling works before pickup, frees the driver's capacity, and not after pickup", async () => {
    const dr = await driver(1);
    const a = await delivery();
    await assign(a.id, dr, "test", T);
    const b = await delivery();
    await expect(assign(b.id, dr, "test", T)).rejects.toMatchObject({ code: "DRIVER_FULL" });
    await cancel(a.id, "test");
    await assign(b.id, dr, "test", T); // capacity is free again
    await accept(b.id, "test", { actingDriverId: dr });
    await pickUp(b.id, "test", { actingDriverId: dr });
    await expect(cancel(b.id, "test")).rejects.toMatchObject({ code: "BAD_STATE" });
    expect(await cancel((await delivery()).id, "test")).toBeUndefined(); // a pending one can be cancelled too
  });
});

describe("tracking and statistics", () => {
  it("the tracking view has the simulated route, the current point only while moving, and the history", async () => {
    const dr = await driver();
    const d = await delivery();
    const before = await trackView(d.token, T);
    expect([before?.point, before?.route.length, before?.late]).toEqual([null, ROUTE_POINTS, false]);
    await assign(d.id, dr, "test", T);
    await accept(d.id, "test", { actingDriverId: dr });
    await pickUp(d.id, "test", { actingDriverId: dr });
    await startTransit(d.id, "test", { actingDriverId: dr });
    await advancePosition(d.id, "test", { actingDriverId: dr });
    await advancePosition(d.id, "test", { actingDriverId: dr });
    const moving = await trackView(d.token, T);
    expect(moving?.point).toEqual(routeOf(await row(d.id))[2]);
    expect(moving?.delivery.driver?.name).toContain("Test driver");
    expect(moving?.delivery.events.length).toBe(1 + 4 + 2);
    expect((await trackView(d.token, at(24 * 60)))?.late).toBe(true); // a day later it is past its window
    expect(await trackView("not-a-token")).toBeNull();
  });
  it("dashboard: active, pending, late, completion rate and driver workload", async () => {
    const S = new Date("2040-04-01T10:00:00Z"); // used only by this test
    const dr = await driver(5);
    const okId = await toTransit(dr, S);
    for (let i = 0; i < LAST_INDEX; i++) await advancePosition(okId, "test", { now: at(5, S) });
    await deliver(okId, "Customer", "test", { now: at(10, S) });
    const badId = await toTransit(dr, S);
    await fail(badId, "Refused", "test", { now: at(12, S) });
    await markReturned(badId, "test", { now: at(30, S) });
    const open = await toTransit(dr, S); // still in transit
    await delivery({}, S); // pending
    const s = await stats(at(8 * 60, S)); // hours later: the open ones are past their window
    expect(s.active).toBeGreaterThanOrEqual(2);
    expect(s.pending).toBeGreaterThanOrEqual(1);
    expect(s.late).toBeGreaterThanOrEqual(2);
    expect([s.delivered, s.failed, s.rate]).toEqual([1, 1, 50]);
    expect(s.workload.find((w) => w.driver.id === dr)?.holding).toBe(1);
    expect(open).toBeTruthy();
  });
});

describe("setup", () => {
  it("validates zones and drivers", async () => {
    await expect(createZone({ name: "x", feeCents: 100, lat: 50, lon: 4 }, "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(createZone({ name: `Test zone ${tag}`, feeCents: 100, lat: 50, lon: 4 }, "test")).rejects.toMatchObject({ code: "DUPLICATE" });
    await expect(createZone({ name: `Test bad ${tag}`, feeCents: -1, lat: 50, lon: 4 }, "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(createZone({ name: `Test far ${tag}`, feeCents: 1, lat: 120, lon: 4 }, "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(createDriver({ name: "x", vehicle: "van", capacity: 2 }, "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(createDriver({ name: "Valid name", vehicle: "van", capacity: 0 }, "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(updateZone("nope", { feeCents: 1, active: true }, "test")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updateDriver("nope", { capacity: 2, active: true }, "test")).rejects.toBeInstanceOf(DeliveryError);
  });
  it("a new zone fee applies to new deliveries only", async () => {
    const old = await delivery();
    await updateZone(zone, { feeCents: 900, active: true }, "test");
    const fresh = await delivery();
    expect([old.feeCents, fresh.feeCents]).toEqual([450, 900]);
    await updateZone(zone, { feeCents: 450, active: true }, "test");
    expect((await row(old.id)).feeCents).toBe(450);
  });
});
