import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { TelemetryConfig, TelemetryLatest, TelemetryPoint, TelemetryReport, TelemetrySeries } from '@neko-master/shared';
import type { StatsDatabase } from '../db/db.js';
import { appendSample, measure } from './measurements.js';
import { readBuckets, syncEnabled, type Span } from './telemetry.clickhouse.js';

export class TelemetryError extends Error {
  constructor(readonly status: number, readonly code: string, readonly revision?: number) { super(code); }
}

const digest = (token: string) => createHash('sha256').update(token).digest();
const minute = 60000;
const hour = 60 * minute;

function backend(db: StatsDatabase, id: number) {
  const result = db.getBackend(id);
  if (!result) throw new TelemetryError(404, 'backend_not_found');
  return result;
}

export class TelemetryService {
  constructor(private readonly db: StatsDatabase) {}

  bind(config: TelemetryConfig) {
    backend(this.db, config.backendId);
    const repo = this.db.repos.telemetry;
    if (repo.binding(config.backendId)) throw new TelemetryError(409, 'already_bound');
    const token = 'tl_' + randomBytes(32).toString('base64url');
    return { binding: repo.bind(config, digest(token).toString('hex')), token };
  }

  report(report: TelemetryReport, token: string, now = Date.now()) {
    const id = report.backendId;
    const repo = this.db.repos.telemetry;
    return repo.atomic(() => {
      const auth = repo.binding(id);
      if (!auth || !timingSafeEqual(digest(token), Buffer.from(auth.digest, 'hex')) ||
          auth.binding.agentId !== report.agentId) throw new TelemetryError(401, 'unauthorized');
      const { binding } = auth;
      if (binding.bindingRevision !== report.bindingRevision) {
        throw new TelemetryError(409, 'revision_changed', binding.bindingRevision);
      }
      const gateway = backend(this.db, id);
      if (!gateway.enabled || !gateway.listening) throw new TelemetryError(409, 'paused');
      let state = repo.state(id);
      if (state?.session === report.sessionId && state.request === report.requestId) return { duplicate: true };
      if (repo.retired(id, report.sessionId)) throw new TelemetryError(409, 'retired_session');
      const first = report.samples[0];
      if (state && state.session !== report.sessionId) {
        if (Date.parse(first.observedAt) <= Date.parse(state.sample.observedAt) ||
            (state.boot === report.bootId && now - state.received < 30000)) {
          throw new TelemetryError(409, 'session_busy');
        }
        repo.retire(id, state.session, now);
        state = null;
      }
      if (state && state.boot !== report.bootId) throw new TelemetryError(409, 'boot_changed');
      for (const sample of report.samples) {
        const at = Date.parse(sample.observedAt);
        if (at < auth.validFrom || at < now - 300000 || at > now + 10000) throw new TelemetryError(409, 'expired');
        if (state && (sample.seq <= state.sample.seq || at <= Date.parse(state.sample.observedAt))) {
          throw new TelemetryError(409, 'out_of_order');
        }
        if (sample.interfaces.some(i => !binding.interfaces.some(b => b.name === i.name))) {
          throw new TelemetryError(403, 'interface_forbidden');
        }
        sample.observedAt = new Date(at).toISOString();
        const point = measure(binding, sample, state?.sample);
        repo.accumulate(id, point, appendSample);
        state = {
          sample, point, session: report.sessionId, boot: report.bootId, request: report.requestId,
          received: now, dropped: report.dropped ?? 0,
        };
      }
      for (const probe of report.probes ?? []) {
        if (!binding.targets.includes(probe.targetId)) throw new TelemetryError(403, 'target_forbidden');
        const at = Date.parse(probe.observedAt);
        if (at < auth.validFrom || Math.abs(at - now) > 300000) throw new TelemetryError(409, 'expired');
        this.db.repos.quality.recordAgent(id, binding.agentId, probe);
      }
      if (state) repo.save(id, state);
      return { duplicate: false };
    });
  }

  latest(id: number): TelemetryLatest {
    const gateway = backend(this.db, id);
    const repo = this.db.repos.telemetry;
    const last = repo.state(id);
    return {
      backendId: id, point: last?.point ?? null, dropped: last?.dropped ?? 0,
      receivedAt: last ? new Date(last.received).toISOString() : null,
      state: !gateway.listening || !gateway.enabled ? 'paused' : !last ? 'unknown'
        : Date.now() - Date.parse(last.sample.observedAt) > 45000 ? 'stale'
        : last.point.interfaces.some(i => i.gaps.length) ? 'partial' : 'ok',
      sync: repo.syncStatus(id, syncEnabled()),
    };
  }
}

function segments(start: number, end: number): Span[] {
  const a = Math.ceil(start / hour) * hour;
  const b = Math.floor(end / hour) * hour;
  if (end <= start) return [];
  if (a >= b || (end - start <= 24 * hour && start >= Date.now() - 24 * hour)) {
    return [{ start, end, seconds: 60 }];
  }
  return [
    { start, end: a, seconds: 60 }, { start: a, end: b, seconds: 3600 }, { start: b, end, seconds: 60 },
  ].filter(s => s.end > s.start);
}

export function validInstant(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,9})?)?(Z|[+-]\d\d:\d\d)$/.test(s) &&
    Number.isFinite(Date.parse(s));
}

export async function telemetrySeries(db: StatsDatabase, id: number, start: string, end: string, name?: string): Promise<TelemetrySeries> {
  backend(db, id);
  if (!validInstant(start) || !validInstant(end) || Date.parse(start) >= Date.parse(end) ||
      Date.parse(end) - Date.parse(start) > 181 * 24 * hour) throw new TelemetryError(400, 'invalid_range');
  const a = Math.ceil(Date.parse(start) / minute) * minute;
  const b = Math.floor(Math.min(Date.parse(end), Date.now()) / minute) * minute;
  const { rows, source } = await readBuckets(db.repos.telemetry, id, segments(a, b));
  const points: TelemetryPoint[] = [];
  for (const row of rows) {
    const point: TelemetryPoint = JSON.parse(row.payload);
    if (name) point.interfaces = point.interfaces.filter(i => i.name === name);
    if (point.interfaces.length) points.push(point);
  }
  const expectedMinutes = Math.max(0, (b - a) / minute);
  const reasons = new Set<string>();
  if (Date.parse(start) !== a || Date.parse(end) !== b) reasons.add('boundary');
  if (!points.length) reasons.add('no_samples');
  if ([...new Map(points.map(p => [p.at, p.seconds])).values()].reduce((sum, seconds) => sum + seconds / 60, 0) < expectedMinutes) reasons.add('missing_buckets');
  for (const p of points) {
    for (const wan of p.interfaces) {
      for (const gap of wan.gaps) reasons.add(gap);
      if (wan.minutes < p.seconds / 60 || wan.durationMs < p.seconds * 1000 - 6000) reasons.add('partial');
    }
  }
  const config = db.getRetentionConfig();
  const last = points.at(-1);
  return {
    backendId: id, requested: { start, end }, expectedMinutes, source, points, reasons: [...reasons],
    effective: last ? { start: points[0].at, end: new Date(Date.parse(last.at) + last.seconds * 1000).toISOString() } : null,
    retention: { minutesDays: config.connectionLogsDays, hoursDays: config.hourlyStatsDays },
  };
}

export async function getWanTotals(db: StatsDatabase, id: number, start: string, end: string) {
  const { points, reasons, expectedMinutes } = await telemetrySeries(db, id, start, end);
  const gateway = backend(db, id);
  let download = 0, upload = 0, observedMinutes = 0;
  if (new Set(points.map(p => p.bindingRevision)).size > 1) reasons.push('binding_changed');
  else if (points.some(p => p.location !== 'router')) reasons.push('host_only');
  else if (points.some(p => p.interfaces.length !== 1)) reasons.push('multiple_interfaces');
  else for (const p of points) {
    const wan = p.interfaces[0];
    if (wan.download === null || wan.upload === null) continue;
    download += wan.download;
    upload += wan.upload;
    observedMinutes += wan.minutes;
  }
  if (!Number.isSafeInteger(download) || !Number.isSafeInteger(upload)) {
    reasons.push('overflow');
    observedMinutes = 0;
  }
  const state: 'paused' | 'unknown' | 'partial' | 'ok' = !gateway.enabled || !gateway.listening ? 'paused'
    : !observedMinutes ? 'unknown' : reasons.length ? 'partial' : 'ok';
  return {
    state, reasons, expectedMinutes, observedMinutes, observedAt: points.at(-1)?.observedAt ?? null,
    download: observedMinutes ? download : null, upload: observedMinutes ? upload : null,
  };
}
