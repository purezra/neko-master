import type { DashboardRange, DashboardWindow, EgressSource } from '@neko-master/shared';
import { SIX_HOURS_MS } from '../../shared/utils/fact-table-routing.js';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const BUCKETS = [60, 300, 900, 3600, 86400];

export interface Segment extends DashboardRange {
  unit: 'hour' | 'minute';
}

export interface DashboardPlan {
  requested: DashboardRange;
  effective: DashboardRange | null;
  segments: Segment[];
  reasons: string[];
  now: number;
}

export function parseDashboardRange(start: string, end: string, maxDays = 93): DashboardRange {
  const times = [start, end].map(value => {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN;
    const day = new Date(value.slice(0, 10));
    return Number.isFinite(day.valueOf()) && day.toISOString().startsWith(value.slice(0, 10)) ? Date.parse(value) : NaN;
  });
  if (!times.every(Number.isFinite) || times[0] < 0 || times[1] <= times[0] || times[1] - times[0] > maxDays * DAY) {
    throw new RangeError('Invalid dashboard range');
  }
  return { start: iso(times[0]), end: iso(times[1]) };
}

const iso = (time: number) => new Date(time).toISOString();
const floor = (ms: number, unit: number) => Math.floor(ms / unit) * unit;
const ceil = (ms: number, unit: number) => Math.ceil(ms / unit) * unit;

// Never expand an edge to include the preceding or following traffic.
// minuteFrom is a retention boundary, not proof of continuous coverage.
export function planDashboardRange(requested: DashboardRange, now = Date.now(), minuteFrom = 0, fine = false, hourFrom = 0): DashboardPlan {
  const from = Date.parse(requested.start);
  const to = Date.parse(requested.end);
  let start = ceil(from, MINUTE);
  let end = floor(Math.min(to, now), MINUTE);
  const segments: Segment[] = [];
  const reasons: string[] = [];
  if (to > floor(now, MINUTE)) reasons.push('collecting');
  if (start !== from || to % MINUTE) reasons.push('partial_minute');
  if (start < hourFrom && start < minuteFrom) {
    start = Math.min(hourFrom, minuteFrom);
    reasons.push('hours_expired');
  }
  if (start < minuteFrom) {
    if (fine) start = minuteFrom;
    else {
      start = Math.min(ceil(start, HOUR), minuteFrom);
      if (floor(end, HOUR) < minuteFrom && end % HOUR) {
        // If both endpoints lie in the retention hour we can still use its
        // retained suffix. Otherwise keep only complete historical hours.
        if (start >= floor(end, HOUR) && end > minuteFrom) start = minuteFrom;
        else end = floor(end, HOUR);
      }
    }
    if (start !== ceil(from, MINUTE) || end !== floor(Math.min(to, now), MINUTE)) reasons.push('minutes_expired');
  }
  const add = (unit: Segment['unit'], a: number, b: number) => {
    if (b > a) segments.push({ unit, start: iso(a), end: iso(b) });
  };
  const left = ceil(start, HOUR);
  const right = floor(end, HOUR);
  if (!fine && (end - start > SIX_HOURS_MS || start < minuteFrom) && left < right) {
    add('minute', start, left);
    add('hour', left, right);
    add('minute', right, end);
  } else add('minute', start, end);
  if (!segments.length) reasons.push('no_complete_bucket');
  return { requested, segments, reasons, now, effective: segments.length ? { start: iso(start), end: iso(end) } : null };
}

export function windowResult<T>(backendId: number, plan: DashboardPlan, data: T | null, source: EgressSource = 'connection',
  bucketSeconds = plan.effective ? (Date.parse(plan.effective.end) - Date.parse(plan.effective.start)) / 1000 : 0,
): DashboardWindow<T> {
  return {
    backendId, requested: plan.requested, effective: plan.effective, bucketSeconds, persistedThrough: null,
    coverage: [{ backendId, source, state: data ? 'partial' : 'unknown', observedAt: null, lastSuccessAt: null,
      expected: null, observed: null, unit: null,
      reasons: [...plan.reasons, ...(source === 'connection' ? ['coverage_unknown'] : []), ...(!data ? ['no_samples'] : [])] }],
    data,
  };
}
