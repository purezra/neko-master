import type { ProbeObservation, ProbeResult, QualityMetrics } from '@neko-master/shared';

export const HOUR = 3_600_000;
export const toISO = (ms: number) => new Date(ms).toISOString();
export const percentile = (sorted: number[], p: number) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
export function verdict(result: ProbeResult) {
  if (result === 'ok') return 'good';
  if (result === 'unknown' || result === 'restricted' || result === 'skipped') return 'missing';
  return 'bad';
}

// Ordered per-hour samples preserve exact quantiles and partial-hour boundaries after raw retention.
type Point = [number, ProbeResult, number | null, number | null, string, number,
  number | null, number | null, number | null, number | null, number | null, number[] | null];
export function pack(sample: ProbeObservation): Point {
  return [Date.parse(sample.observedAt), sample.result, sample.totalMs, sample.statusCode, sample.runId,
    Date.parse(sample.scheduledAt), sample.dnsMs, sample.tcpMs, sample.tlsMs, sample.ttfbMs,
    sample.sent ?? null, sample.rttSamples ?? null];
}

export interface HourRow {
  backend_id: number;
  path_id: string;
  target_id: string;
  revision: string;
  batch_id: string;
  version: number;
  hour_ms: number;
  payload: string;
}

export class Metrics {
  private durations: number[] = [];
  private first = Infinity;
  private last?: { point: Point; row: HourRow };
  private successAt = 0;
  private failureAt = 0;
  private planned = 0;
  private valid = 0;
  private success = 0;
  private restricted = 0;
  private skipped = 0;
  private timeouts = 0;
  private sent = 0;
  private received = 0;
  private rtt = 0;
  private jitter = 0;
  private pairs = 0;
  private priorRtt?: number;

  add(row: HourRow, point: Point) {
    const [at, result, totalMs, , , , , , , , sent, samples] = point;
    this.first = Math.min(this.first, at);
    this.planned++;
    const status = verdict(result);
    if (status !== 'missing') this.valid++;
    if (status === 'good') {
      this.success++;
      this.successAt = Math.max(this.successAt, at);
      if (totalMs !== null) this.durations.push(totalMs);
    }
    if (status === 'bad') this.failureAt = Math.max(this.failureAt, at);
    if (result === 'restricted') this.restricted++;
    if (result === 'skipped') this.skipped++;
    if (result === 'timeout') this.timeouts++;
    if (sent && samples) {
      this.sent += sent;
      this.received += samples.length;
      for (const value of samples) {
        this.rtt += value;
        if (this.priorRtt !== undefined) {
          this.jitter += Math.abs(this.priorRtt - value);
          this.pairs++;
        }
        this.priorRtt = value;
      }
    }
    if (!this.last || this.last.point[0] <= at) this.last = { point, row };
  }

  private observation(): ProbeObservation {
    const { point, row } = this.last!;
    const [at, result, totalMs, statusCode, runId, scheduled, dnsMs, tcpMs, tlsMs, ttfbMs] = point;
    const agent = row.path_id.startsWith('agent.');
    return {
      backendId: row.backend_id, pathId: row.path_id, targetId: row.target_id, revision: row.revision,
      observedAt: toISO(at), scheduledAt: toISO(scheduled), result, totalMs, statusCode, runId,
      dnsMs, tcpMs, tlsMs, ttfbMs, vantage: agent ? 'agent' : 'collector',
      routeEvidence: agent ? 'unverified' : 'reference',
    };
  }

  finish(): QualityMetrics {
    this.durations.sort((a, b) => a - b);
    return {
      planned: this.planned, valid: this.valid, success: this.success, restricted: this.restricted,
      skipped: this.skipped, timeouts: this.timeouts,
      availability: this.valid ? this.success / this.valid : null,
      coverage: this.planned ? this.valid / this.planned : null,
      p50: percentile(this.durations, .5), p95: percentile(this.durations, .95),
      firstAt: toISO(this.first), lastSuccess: this.successAt ? toISO(this.successAt) : null,
      lastFailure: this.failureAt ? toISO(this.failureAt) : null, last: this.observation(),
      rtt: this.sent ? { sent: this.sent, received: this.received, meanMs: this.received ? this.rtt / this.received : null,
        jitterMs: this.pairs ? this.jitter / this.pairs : null } : null,
    };
  }
}

export class QualityBuckets {
  private groups = new Map<string, { at: number; metrics: Metrics }>();

  add(row: HourRow, start: number, end: number, bucketMs?: number) {
    const points = JSON.parse(row.payload) as Point[];
    const prefix = JSON.stringify([row.path_id, row.target_id, row.revision]);
    let previous: { at: number; metrics: Metrics } | undefined;
    for (const p of points) {
      if (p[0] < start || p[0] >= end) continue;
      const at = bucketMs ? Math.floor(p[0] / bucketMs) * bucketMs : 0;
      if (previous?.at === at) {
        previous.metrics.add(row, p);
        continue;
      }
      const key = prefix + ':' + at;
      let group = this.groups.get(key);
      if (!group) {
        group = { at, metrics: new Metrics() };
        this.groups.set(key, group);
      }
      group.metrics.add(row, p);
      previous = group;
    }
  }

  finish() {
    return Array.from(this.groups.values(), ({ at, metrics }) => ({ at: toISO(at), metrics: metrics.finish() }));
  }
}

export function aggregate(rows: Iterable<HourRow>, start: number, end: number, bucketMs?: number) {
  const buckets = new QualityBuckets();
  for (const row of rows) buckets.add(row, start, end, bucketMs);
  return buckets.finish();
}
