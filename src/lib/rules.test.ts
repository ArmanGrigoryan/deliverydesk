import { describe, expect, it } from "vitest";
import { ROUTE_POINTS, canAssign, canMove, checkMove, completionRate, countsForDriver, driverFull, estimateWindow, etaMinutes, hash01, haversineKm, isActive, isFinished, isLate, routePoints, simulatedPoint, validAddress, validName } from "./rules";

describe("state machine", () => {
  it("pending, assigned, accepted, picked up, in transit, delivered", () => {
    const path = ["PENDING", "ASSIGNED", "ACCEPTED", "PICKED_UP", "IN_TRANSIT", "DELIVERED"] as const;
    for (let i = 0; i < path.length - 1; i++) expect(checkMove(path[i], path[i + 1])).toBe("OK");
  });
  it("a failed delivery is returned", () => {
    expect(checkMove("IN_TRANSIT", "FAILED")).toBe("OK");
    expect(checkMove("FAILED", "RETURNED")).toBe("OK");
  });
  it("cancelling only before pickup", () => {
    for (const s of ["PENDING", "ASSIGNED", "ACCEPTED"] as const) expect(checkMove(s, "CANCELLED")).toBe("OK");
    for (const s of ["PICKED_UP", "IN_TRANSIT", "FAILED", "DELIVERED"] as const) expect(checkMove(s, "CANCELLED")).toBe("BAD_TRANSITION");
  });
  it("no skipping, no going back, nothing after a final state", () => {
    expect(checkMove("PENDING", "ACCEPTED")).toBe("BAD_TRANSITION");
    expect(checkMove("ASSIGNED", "PICKED_UP")).toBe("BAD_TRANSITION");
    expect(checkMove("ACCEPTED", "IN_TRANSIT")).toBe("BAD_TRANSITION");
    expect(checkMove("PICKED_UP", "DELIVERED")).toBe("BAD_TRANSITION");
    expect(checkMove("IN_TRANSIT", "ASSIGNED")).toBe("BAD_TRANSITION");
    expect(checkMove("PICKED_UP", "FAILED")).toBe("BAD_TRANSITION");
    for (const s of ["DELIVERED", "RETURNED", "CANCELLED"] as const) for (const t of ["PENDING", "ASSIGNED", "DELIVERED", "RETURNED"] as const) expect(checkMove(s, t)).toBe("BAD_TRANSITION");
  });
  it("assign, move, capacity and groups", () => {
    expect(canAssign("PENDING")).toBe(true);
    expect(canAssign("ASSIGNED")).toBe(true);
    expect(canAssign("ACCEPTED")).toBe(false);
    expect(canMove("IN_TRANSIT")).toBe(true);
    expect(canMove("PICKED_UP")).toBe(false);
    expect(driverFull(2, 3)).toBe(false);
    expect(driverFull(3, 3)).toBe(true);
    expect(countsForDriver("ACCEPTED")).toBe(true);
    expect(countsForDriver("DELIVERED")).toBe(false);
    expect(isActive("IN_TRANSIT")).toBe(true);
    expect(isActive("FAILED")).toBe(false);
    expect(isFinished("RETURNED")).toBe(true);
    expect(isFinished("FAILED")).toBe(false);
  });
});

describe("simulated geography", () => {
  const brussels = { lat: 50.8503, lon: 4.3517 };
  it("haversine distance", () => {
    expect(haversineKm(brussels, brussels)).toBe(0);
    // Brussels to Antwerp is about 41 km as the crow flies
    expect(haversineKm(brussels, { lat: 51.2194, lon: 4.4025 })).toBeGreaterThan(40);
    expect(haversineKm(brussels, { lat: 51.2194, lon: 4.4025 })).toBeLessThan(43);
    expect(haversineKm({ lat: 50, lon: 4 }, { lat: 51, lon: 4 })).toBeCloseTo(111.2, 0);
  });
  it("the same address always gets the same simulated point, near the centre", () => {
    const a = simulatedPoint("12 Test Street, Brussels", brussels);
    const b = simulatedPoint("12 test street, brussels ", brussels);
    expect(a).toEqual(b); // case and spaces do not matter
    expect(simulatedPoint("14 Test Street, Brussels", brussels)).not.toEqual(a);
    expect(haversineKm(a, brussels)).toBeLessThanOrEqual(1.5);
    expect(hash01("x")).toBeGreaterThanOrEqual(0);
    expect(hash01("x")).toBeLessThan(1);
  });
  it("the route starts at the pickup, ends at the drop-off and has the right number of points", () => {
    const from = { lat: 50.85, lon: 4.35 }, to = { lat: 50.88, lon: 4.4 };
    const r = routePoints(from, to);
    expect(r).toHaveLength(ROUTE_POINTS);
    expect(r[0]).toEqual(from);
    expect(r.at(-1)).toEqual(to);
    expect(r[2]).not.toEqual({ lat: from.lat + (to.lat - from.lat) * 0.4, lon: from.lon + (to.lon - from.lon) * 0.4 }); // gently curved, not a ruler line
    expect(routePoints(from, to, 2)).toEqual([from, to]);
  });
});

describe("estimates", () => {
  it("eta = buffer + driving time at the average speed, rounded up", () => {
    expect(etaMinutes(0, 25, 20)).toBe(20);
    expect(etaMinutes(5, 25, 20)).toBe(32); // 12 min driving
    expect(etaMinutes(1, 25, 20)).toBe(23); // 2.4 -> rounded up
  });
  it("the window starts at now + eta and lasts the window length", () => {
    const now = new Date("2030-01-01T10:00:00Z");
    const w = estimateWindow(now, 5, 25, 20, 30);
    expect(w.start.toISOString()).toBe("2030-01-01T10:32:00.000Z");
    expect(w.end.toISOString()).toBe("2030-01-01T11:02:00.000Z");
  });
  it("late = past the window and not finished", () => {
    const end = new Date("2030-01-01T11:00:00Z");
    expect(isLate(end, "IN_TRANSIT", new Date("2030-01-01T11:00:01Z"))).toBe(true);
    expect(isLate(end, "IN_TRANSIT", end)).toBe(false);
    expect(isLate(end, "PENDING", new Date("2030-01-01T12:00:00Z"))).toBe(true);
    expect(isLate(end, "DELIVERED", new Date("2030-01-01T12:00:00Z"))).toBe(false);
    expect(isLate(end, "CANCELLED", new Date("2030-01-01T12:00:00Z"))).toBe(false);
  });
});

describe("statistics and validation", () => {
  it("completion rate", () => {
    expect(completionRate(9, 1, 1)).toBe(90); // a failed delivery that was returned counts once
    expect(completionRate(3, 0, 0)).toBe(100);
    expect(completionRate(0, 2, 0)).toBe(0);
    expect(completionRate(0, 0, 0)).toBe(0);
  });
  it("names and addresses", () => {
    expect(validName("Ann")).toBe(true);
    expect(validName("A")).toBe(false);
    expect(validAddress("1 Main St")).toBe(true);
    expect(validAddress("Main")).toBe(false);
  });
});
