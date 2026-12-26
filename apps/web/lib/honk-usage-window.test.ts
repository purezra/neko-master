import { expect, it, vi } from "vitest";
import { honkUsageWindow } from "@/lib/honk-usage-window";
import { diagnosticKeys } from "@/lib/stats-query-keys";

it("advances both ends of the rolling window on each poll", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-27T00:00:00Z"));
    const first = honkUsageWindow(24);
    vi.advanceTimersByTime(15_000);
    const next = honkUsageWindow(24);
    expect(next).toEqual({ start: "2026-12-26T00:00:15.000Z", end: "2026-12-27T00:00:15.000Z" });
    expect(Date.parse(next.end) - Date.parse(first.end)).toBe(15_000);
    const key = diagnosticKeys.honkUsageWindow(3, 24);
    expect(key).not.toEqual(diagnosticKeys.honkUsage(3, first));
    expect(key).not.toEqual(diagnosticKeys.honkUsageWindow(5, 24));
    expect(key).not.toEqual(diagnosticKeys.honkUsageWindow(3, 1));
  } finally {
    vi.useRealTimers();
  }
});
