import { describe, expect, it } from "vitest";
import type { AirportUsageSnapshot } from "@neko-master/shared";
import { airportValue, getAirportDailyPoints } from "./airport-usage";

const point = (observedAt: string, used: number | null = 10): AirportUsageSnapshot => ({ observedAt, used, total: 100, expire: 0, nodes: [], ambiguousNodes: 0 });
describe("subscription daily observations", () => {
  it("uses the last real observation of each local date without filling missing days", () => {
    const rows = getAirportDailyPoints([point("2026-11-10T16:00:00Z", 30), point("2026-11-10T15:00:00Z", 10), point("2026-11-10T17:00:00Z", 40)], -480);
    expect(rows.map(row => [row.day, row.used, row.consumed])).toEqual([["2026-11-10", 10, null], ["2026-11-11", 40, 30]]);
    expect(getAirportDailyPoints([point("2026-11-10T15:00:00Z"), point("2026-11-13T15:00:00Z")], -480)).toHaveLength(2);
  });
  it("breaks the line and withholds consumption across resets inside a date, even when the final counter catches up", () => {
    const rows = getAirportDailyPoints([point("2026-11-10T23:00:00Z", 80), point("2026-11-11T00:00:00Z", 2), point("2026-11-11T01:00:00Z", 90)], 0);
    expect(rows[1]).toMatchObject({ breakBefore: true, consumed: null });
  });
  it("marks missing counters, quota changes and sampling outages as discontinuities", () => {
    for (const next of [point("2026-11-11T00:00:00Z", null), { ...point("2026-11-11T00:00:00Z"), total: 200 }, point("2026-11-11T08:00:00Z", 50)]) {
      expect(getAirportDailyPoints([point("2026-11-10T23:00:00Z"), next], 0)[1]).toMatchObject({ breakBefore: true, consumed: null });
    }
  });
  it("never fabricates a zero quota and clamps remaining traffic when usage exceeds the plan", () => {
    expect(airportValue(point("2026-11-11", null), "used")).toBeNull();
    expect(airportValue({ ...point("2026-11-11"), total: 0 }, "remaining")).toBeNull();
    expect(airportValue(point("2026-11-11", 120), "remaining")).toBe(0);
    expect(airportValue(point("2026-11-11", 50), "used")).toBe(50);
  });
});
