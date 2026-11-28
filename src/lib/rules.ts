// Pure delivery rules (no database access) so they are easy to test. Money is integer cents; times are Date objects (UTC instants).
// All coordinates are SIMULATED: they are derived from the addresses and the zone, never geocoded or tracked.

export type Status = "PENDING" | "ASSIGNED" | "ACCEPTED" | "PICKED_UP" | "IN_TRANSIT" | "DELIVERED" | "FAILED" | "RETURNED" | "CANCELLED";

/** Statuses in which a driver is holding the job. */
export const WITH_DRIVER: Status[] = ["ASSIGNED", "ACCEPTED", "PICKED_UP", "IN_TRANSIT"];
export const isActive = (s: Status) => s !== "DELIVERED" && s !== "RETURNED" && s !== "CANCELLED" && s !== "FAILED";
export const isFinished = (s: Status) => s === "DELIVERED" || s === "RETURNED" || s === "CANCELLED";
export const countsForDriver = (s: Status) => WITH_DRIVER.includes(s);

// ---- State machine ----

export type MoveCheck = "OK" | "BAD_TRANSITION";
/**
 * PENDING -> ASSIGNED -> ACCEPTED -> PICKED_UP -> IN_TRANSIT -> DELIVERED | FAILED -> RETURNED.
 * Cancelling is possible before pickup. (Re-assigning an ASSIGNED job to another driver is not a status change.)
 */
export function checkMove(from: Status, to: Status): MoveCheck {
  const ok: Record<Status, Status[]> = {
    PENDING: ["ASSIGNED", "CANCELLED"],
    ASSIGNED: ["ACCEPTED", "CANCELLED"],
    ACCEPTED: ["PICKED_UP", "CANCELLED"],
    PICKED_UP: ["IN_TRANSIT"],
    IN_TRANSIT: ["DELIVERED", "FAILED"],
    FAILED: ["RETURNED"],
    DELIVERED: [],
    RETURNED: [],
    CANCELLED: [],
  };
  return ok[from].includes(to) ? "OK" : "BAD_TRANSITION";
}

/** A job can be (re)assigned while it waits for a driver or has not been accepted yet. */
export const canAssign = (s: Status) => s === "PENDING" || s === "ASSIGNED";
/** The simulated vehicle moves only while the delivery is in transit. */
export const canMove = (s: Status) => s === "IN_TRANSIT";
/** A driver can hold at most `capacity` unfinished jobs. */
export const driverFull = (activeJobs: number, capacity: number) => activeJobs >= capacity;

// ---- Simulated geography ----

export type Point = { lat: number; lon: number };
export const ROUTE_POINTS = 6;

/** Great-circle distance in kilometres. */
export function haversineKm(a: Point, b: Point): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** A small stable number (0..1) from text, so the same address always gets the same simulated spot. */
export function hash01(s: string, salt = ""): number {
  let h = 2166136261;
  for (const ch of `${salt}|${s.trim().toLowerCase()}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 100000) / 100000;
}

/** A simulated coordinate near a centre (within about `radiusKm`), derived from an address. */
export function simulatedPoint(address: string, centre: Point, radiusKm = 1.5): Point {
  const r = radiusKm * (0.35 + 0.65 * hash01(address, "r"));
  const angle = 2 * Math.PI * hash01(address, "a");
  const dLat = (r * Math.cos(angle)) / 111;
  const dLon = (r * Math.sin(angle)) / (111 * Math.cos((centre.lat * Math.PI) / 180));
  return { lat: Math.round((centre.lat + dLat) * 1e6) / 1e6, lon: Math.round((centre.lon + dLon) * 1e6) / 1e6 };
}

/** The simulated route: `n` points from pickup to drop-off along a gentle curve (so the line is not a straight ruler). */
export function routePoints(from: Point, to: Point, n = ROUTE_POINTS): Point[] {
  return Array.from({ length: n }, (_, i) => {
    const t = n === 1 ? 0 : i / (n - 1);
    const bend = Math.sin(Math.PI * t) * 0.12; // up to 12% of the span, sideways
    const dLat = to.lat - from.lat, dLon = to.lon - from.lon;
    return { lat: Math.round((from.lat + dLat * t - dLon * bend) * 1e6) / 1e6, lon: Math.round((from.lon + dLon * t + dLat * bend) * 1e6) / 1e6 };
  });
}

// ---- Estimates ----

/** Minutes for a trip: a fixed buffer (assignment and pickup) plus driving at an average speed. */
export const etaMinutes = (distanceKm: number, speedKmh: number, bufferMinutes: number) => Math.ceil(bufferMinutes + (distanceKm / Math.max(1, speedKmh)) * 60);

/** The estimated delivery window: from now + eta for `windowMinutes`. An estimate, never a promise. */
export function estimateWindow(now: Date, distanceKm: number, speedKmh: number, bufferMinutes: number, windowMinutes: number) {
  const start = new Date(now.getTime() + etaMinutes(distanceKm, speedKmh, bufferMinutes) * 60_000);
  return { start, end: new Date(start.getTime() + windowMinutes * 60_000) };
}

/** A job is late when its window has passed and it has not been delivered, returned or cancelled. */
export const isLate = (windowEnd: Date, s: Status, now: Date) => !isFinished(s) && now.getTime() > windowEnd.getTime();

// ---- Statistics ----

/** Share of finished attempts that ended in delivery: delivered / (delivered + failed + returned). Returned jobs count once as a failure. */
export function completionRate(delivered: number, failed: number, returned: number): number {
  const attempts = delivered + Math.max(failed, returned);
  return attempts === 0 ? 0 : Math.round((delivered / attempts) * 100);
}

export const validName = (s: string) => s.trim().length >= 2 && s.trim().length <= 60;
export const validAddress = (s: string) => s.trim().length >= 5 && s.trim().length <= 120;
