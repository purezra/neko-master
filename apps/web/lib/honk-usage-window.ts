// Evaluate on every fetch. A rolling window shares a cache key across polls,
// while explicit historical ranges use their own fixed timestamps.
export function honkUsageWindow(hours: number, now = Date.now()) {
  return {
    start: new Date(now - hours * 3_600_000).toISOString(),
    end: new Date(now).toISOString(),
  };
}
