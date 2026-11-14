import type { AirportUsageSnapshot } from "@neko-master/shared";

export type AirportDailyPoint = AirportUsageSnapshot & { day: string; breakBefore: boolean; consumed: number | null };

/** Keep the latest actual observation of each local date; never invent historical counters. */
export function getAirportDailyPoints(snapshots: AirportUsageSnapshot[], offsetMinutes: number): AirportDailyPoint[] {
  const sorted = [...snapshots].sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  const days = new Map<string, { snapshot: AirportUsageSnapshot; index: number }>();
  sorted.forEach((snapshot, index) => {
    const day = new Date(Date.parse(snapshot.observedAt) - offsetMinutes * 60000).toISOString().slice(0, 10);
    days.set(day, { snapshot, index });
  });
  let previousIndex: number | undefined;
  return [...days].map(([day, { snapshot, index }]) => {
    const previous = previousIndex === undefined ? undefined : sorted[previousIndex];
    // A reset or an outage inside the day also breaks the line, even if the final counter caught up.
    const broken = previousIndex === undefined || sorted.slice(previousIndex + 1, index + 1).some((point, offset) => {
      const before = sorted[previousIndex! + offset];
      return before.used === null || point.used === null || point.used < before.used || point.total !== before.total ||
        point.expire !== before.expire || Date.parse(point.observedAt) - Date.parse(before.observedAt) > 3 * 3600000;
    });
    previousIndex = index;
    return { ...snapshot, day, breakBefore: broken,
      consumed: !broken && previous?.used !== null && previous?.used !== undefined && snapshot.used !== null ? snapshot.used - previous.used : null };
  });
}

export function airportValue(point: AirportUsageSnapshot, mode: "remaining" | "used"): number | null {
  if (point.used === null) return null;
  return mode === "used" ? point.used : point.total !== null && point.total > 0 ? Math.max(0, point.total - point.used) : null;
}
