import { describe, expect, it } from "vitest";
import type { LiveOverview } from "@neko-master/shared";
import { controlStatus, liveTotals, periodBoundary } from "./gateway-health";

const healthy = { listening: true, health: { status: "healthy" as const, lastChecked: 1000 } };
const down = { listening: true, health: { status: "unhealthy" as const, lastChecked: 1000 } };

describe("gateway evidence", () => {
  it("never treats listening, stale checks or a single healthy member as all healthy", () => {
    expect(controlStatus([healthy, healthy], 1200)).toBe("healthy");
    expect(controlStatus([healthy, down], 1200)).toBe("unknown");
    expect(controlStatus([down], 1200)).toBe("unhealthy");
    expect(controlStatus([{ listening: true }], 1200)).toBe("unknown");
    expect(controlStatus([healthy], 100_000)).toBe("unknown");
    expect(controlStatus([{ ...healthy, listening: false }], 1200)).toBe("unknown");
  });
  it("does not silently replace missing samples or sum across a topology change", () => {
    const live: LiveOverview = { backendId: 1, sampledAt: 0, state: "ok", uploadBps: 0, downloadBps: 100,
      activeConnections: 1, activeDevices: 1, devices: [], rateWindowMs: 1000, reasons: [], source: "connection" };
    expect(liveTotals([1, 2], [live]).downloadBps).toBeNull();
    expect(liveTotals([1], [live]).uploadBps).toBe(0);
    const first = { ...live, sampledAt: 2000, rateSamples: [
      { at: 1000, span: 1000, up: 0, down: 800 }, { at: 2000, span: 1000, up: 0, down: 100 },
    ] };
    const second = { ...live, backendId: 2, sampledAt: 3000, rateSamples: [
      { at: 3000, span: 2000, up: 0, down: 300 },
    ] };
    expect(liveTotals([1, 2], [first, second]).downloadBps).toBe(250);
    expect(liveTotals([1, 2], [first, { ...second, rateSamples: [{ at: 3000, span: 1000, up: 0, down: 5 }] }]).downloadBps).toBeNull();
    const parent = { backendId: 1, role: "independent" as const, revision: 1, effectiveFrom: 1, parentId: null };
    const child = { ...parent, backendId: 2 };
    const change = { ...child, role: "reference" as const, revision: 2, effectiveFrom: 5, parentId: 1 };
    expect(periodBoundary([1, 2], [parent, child, change], 2)).toBeNull();
    expect(periodBoundary([1, 2], [parent, change], 5)).toEqual([1]);
    expect(periodBoundary([1, 2], [], 1)).toBeNull();
  });
});
