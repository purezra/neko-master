import type Database from 'better-sqlite3';

/**
 * Decides whether a time-range query reads the minute tables
 * (minute_stats / minute_dim_stats) or the hourly tables
 * (hourly_stats / hourly_dim_stats).
 *
 * Long ranges use the hourly tables for speed. Ranges that start before the
 * minute-table retention window also use them: those minute rows have been
 * deleted by the retention cleanup, while the hourly rows are kept longer.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const DEFAULT_MINUTE_RETENTION_DAYS = 7;

let minuteRetentionDays = DEFAULT_MINUTE_RETENTION_DAYS;

/** Called by the cleanup service whenever it resolves the effective retention. */
export function setMinuteRetentionDays(days: number): void {
  if (Number.isFinite(days) && days > 0) {
    minuteRetentionDays = days;
  }
}

export function getMinuteRetentionDays(): number {
  return minuteRetentionDays;
}

/** True when minute rows at startMs have already been removed by retention. */
export function isBeforeMinuteRetention(startMs: number, nowMs = Date.now()): boolean {
  return startMs < nowMs - minuteRetentionDays * DAY_MS;
}

export function shouldUseHourlyTables(startMs: number, endMs: number, nowMs = Date.now()): boolean {
  if (endMs - startMs > SIX_HOURS_MS) return true;
  return isBeforeMinuteRetention(startMs, nowMs);
}

// Retention is a policy, not proof that cleanup has already removed rows.
// Imported data and installations with cleanup disabled can retain minutes.
// Probe the first affected hour using the backend/minute index. In particular,
// do not return the same hourly total for two adjacent half-hour exports.
export function needsHourlyFallback(db: Database.Database, backendId: number, startMs: number): boolean {
  if (!isBeforeMinuteRetention(startMs)) return false;
  const hour = new Date(startMs).toISOString().slice(0, 13);
  return !db.prepare(`SELECT 1 FROM minute_stats
    WHERE backend_id = ? AND minute BETWEEN ? AND ? LIMIT 1`)
    .get(backendId, hour + ':00:00', hour + ':59:00');
}

export function useHourlyFacts(db: Database.Database, backendId: number, startMs: number, endMs: number): boolean {
  if (!shouldUseHourlyTables(startMs, endMs)) return false;
  return endMs - startMs > SIX_HOURS_MS || needsHourlyFallback(db, backendId, startMs);
}
