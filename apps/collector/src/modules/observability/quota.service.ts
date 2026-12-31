import type { ObservationScope, QuotaBinding, QuotaForecast } from '@neko-master/shared';
import type { StatsDatabase } from '../db/db.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_GAP = 3 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const hourKey = (ms: number) => iso(ms).slice(0, 13) + ':00:00';
const valid = (n: number | null): n is number => n !== null && Number.isSafeInteger(n) && n >= 0;

interface Sample {
  at: number;
  used: number | null;
  total: number | null;
  expiresAt: string | null;
}
interface Series {
  backendId: number;
  name: string;
  binding: QuotaBinding;
  accountId: string;
  points: Sample[];
}

function readSeries(db: StatsDatabase, scope: ObservationScope, from: number, to: number): Series[] {
  const { backendId, bindings } = scope;
  const backend = db.getBackend(backendId);
  if (!backend || backend.url.startsWith('agent://')) return [];
  const series = new Map<string, Series>();
  const add = (kind: QuotaBinding['kind'], localId: string, name: string, sample: Sample) => {
    if (!localId || !(sample.at >= from && sample.at <= to)) return;
    let row = series.get(localId);
    if (!row) {
      const binding = bindings.find(b => b.kind === kind && b.localId === localId)
        ?? { kind, localId, account: '', resetDay: null, timeZone: 'Asia/Shanghai' };
      const accountId = JSON.stringify(binding.account ? ['account', binding.account] : [kind, backendId, localId]);
      row = { backendId, name, binding, accountId, points: [] };
      series.set(localId, row);
    }
    row.name = name;
    row.points.push(sample);
  };
  if (backend.type === 'honk') {
    for (const s of db.repos.honkUsage.queryProviderSnapshots(backendId, hourKey(from), hourKey(to + HOUR))) {
      add('honk', s.providerId, s.provider, {
        at: Date.parse(s.observedAt), total: s.totalBytes, expiresAt: s.expiresAt,
        used: s.status === 'ok' && valid(s.uploadBytes) && valid(s.downloadBytes)
          ? s.uploadBytes + s.downloadBytes : null,
      });
    }
  } else if (backend.type === 'clash') {
    for (const s of db.repos.airport.history(backendId, iso(from), iso(to), undefined, false)) {
      add('clash', s.name, s.name, {
        at: Date.parse(s.observedAt), used: s.used, total: s.total,
        expiresAt: s.expire && s.expire > 0 && s.expire < 8.64e12 ? iso(s.expire * 1000) : null,
      });
    }
  }
  for (const row of series.values()) row.points.sort((a, b) => a.at - b.at);
  return [...series.values()];
}

function continuous(a: Sample, b: Sample): boolean {
  return valid(a.used) && valid(b.used) && b.used >= a.used && b.total === a.total
    && b.expiresAt === a.expiresAt && b.at - a.at <= MAX_GAP && b.at > a.at;
}

// Calendar-day keys use UTC arithmetic on the local date, including 23/25 hour days.
function calendar(timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const key = (ms: number) => Date.parse(formatter.format(ms) + 'T00:00:00Z');
  function midnight(date: number): number {
    let lo = date - DAY, hi = date + DAY;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (key(mid) < date) lo = mid;
      else hi = mid;
    }
    return hi;
  }
  return { key, midnight };
}

function forecast(row: Series, peers: Series[], now: number, expectedPeers: number): QuotaForecast {
  const { points, binding, backendId, accountId, name } = row;
  const { kind, localId, resetDay, timeZone } = binding;
  const last = points[points.length - 1];
  const primary = row === peers[0];
  const conflict = expectedPeers > peers.length || peers.some(peer => {
    const other = peer.points[peer.points.length - 1];
    return peer !== row && (other.total !== last.total || other.expiresAt !== last.expiresAt
      || other.used !== last.used || now - other.at > MAX_GAP);
  });
  const cal = calendar(timeZone);
  const today = cal.key(now);
  let reset: number | null = null;
  let cycleStart = -Infinity;
  if (resetDay !== null) {
    const d = new Date(today);
    const boundary = (offset: number) => {
      const month = d.getUTCMonth() + offset;
      return Math.min(Date.UTC(d.getUTCFullYear(), month, resetDay), Date.UTC(d.getUTCFullYear(), month + 1, 0));
    };
    const next = today < boundary(0) ? 0 : 1;
    reset = cal.midnight(boundary(next));
    cycleStart = cal.midnight(boundary(next - 1));
  }
  // Only use the continuous, current cycle. A later reading cannot repair a gap.
  const closes = new Map<number, number>();
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    if (point.at < cycleStart || !valid(point.used) || (i + 1 < points.length && !continuous(point, points[i + 1]))) break;
    const day = cal.key(point.at);
    if (!closes.has(day)) closes.set(day, point.used);
  }
  const delta = (day: number) => {
    const after = closes.get(day), before = closes.get(day - DAY);
    return after === undefined || before === undefined ? null : after - before;
  };
  const average = (length: number, minimum: number) => {
    let sum = 0, count = 0;
    for (let i = 1; i <= length; i++) {
      const value = delta(today - i * DAY);
      if (value !== null) { sum += value; count++; }
    }
    return { count, value: count >= minimum ? sum / count : null };
  };
  const week = average(7, 3), month = average(30, 14);
  const stale = now - last.at > MAX_GAP || last.at < cycleStart;
  const total = valid(last.total) && last.total > 0 ? last.total : null;
  const used = valid(last.used) ? last.used : null;
  const remaining = total !== null && used !== null ? Math.max(0, total - used) : null;
  const daysToReset = reset === null ? null : (reset - now) / DAY;
  const usable = !stale && !conflict && remaining !== null;
  const daysLeft = !usable ? null : remaining === 0 ? 0 : week.value ? remaining / week.value : null;
  return {
    backendId, kind, localId, accountId, primary, name, observedAt: iso(last.at), expiresAt: last.expiresAt,
    used, total, remaining, today: stale ? null : delta(today), yesterday: delta(today - DAY),
    daily7: week.value, validDays7: week.count, daily30: month.value, validDays30: month.count,
    daysLeft, daysToReset, resetAt: reset === null ? null : iso(reset),
    dailyBudget: usable && daysToReset !== null && daysToReset > 0 ? remaining / daysToReset : null,
    risk: !usable ? 'unknown' : remaining === 0 ? 'exhausted' : daysLeft === null || daysToReset === null
      ? 'unknown' : daysLeft < daysToReset ? 'early' : 'within',
    reason: conflict ? 'conflict' : stale ? 'stale' : remaining === null ? 'missing' : remaining === 0 ? null
      : week.value === null ? 'history' : !week.value ? 'idle' : reset === null ? 'cycle' : null,
  };
}

export function getQuotaForecasts(db: StatsDatabase, backendId: number, asOfMs = Date.now()): QuotaForecast[] {
  const scopes = db.repos.observation.scopes(asOfMs);
  const local = scopes.find(s => s.backendId === backendId);
  if (!local) return [];
  const aliases = new Set(local.bindings.map(b => b.account).filter(Boolean));
  const sources = scopes.filter(s => s === local || s.bindings.some(b => aliases.has(b.account)));
  const all = sources.flatMap(s => readSeries(db, s, asOfMs - 32 * DAY, asOfMs))
    .sort((a, b) => a.backendId - b.backendId || a.binding.localId.localeCompare(b.binding.localId));
  return all.filter(s => s.backendId === backendId).map(row => {
    const peers = all.filter(s => s.accountId === row.accountId);
    const count = row.binding.account
      ? sources.reduce((sum, s) => sum + s.bindings.filter(b => b.account === row.binding.account).length, 0) : 1;
    return forecast(row, peers, asOfMs, count);
  });
}

export function getSubscriptionDeltas(db: StatsDatabase, backendId: number, start: number, end: number) {
  const scope = db.repos.observation.scopes(end - 1).find(s => s.backendId === backendId);
  if (!scope) return [];
  return readSeries(db, scope, start - MAX_GAP, end).map(({ points, name, accountId, binding }) => {
    let first = points.length - 1;
    while (first >= 0 && points[first].at > start) first--;
    const last = points[points.length - 1];
    const complete = first >= 0 && first < points.length - 1 && end - last.at <= MAX_GAP
      && points.slice(first + 1).every((point, i) => continuous(points[first + i], point))
      && (!binding.account || scope.effectiveFrom <= start);
    const startUsed = points[first]?.used;
    return { accountId, name, consumed: complete && last.used !== null && valid(startUsed)
      ? last.used - startUsed : null };
  });
}
