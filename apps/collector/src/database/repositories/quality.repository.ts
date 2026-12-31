import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  AgentQualitySample, EventChange, ProbeObservation, QualityEvent, QualityEventsPage,
  QualityEvidence, QualitySeries, QualitySeverity, QualityTarget,
} from '@neko-master/shared';
import { advanceEvent, type RuleState, type Signal } from '../../modules/quality/event-engine.js';
import { HOUR, pack, percentile, toISO, verdict, type HourRow } from '../../modules/quality/metrics.js';

interface TargetRow {
  config: string;
  fingerprint: string;
  generation: number;
}
interface EventRow { data: string; }
const invalidators = new WeakMap<Database.Database, (backendId: number | null) => void>();
const histories = new WeakMap<Database.Database, number>();
const token = /^[a-zA-Z0-9_.-]{1,80}$/;
const identity = (s: Signal) => JSON.stringify([s.ruleId, s.pathId, s.subjectKey, s.revision ?? '']);

export class QualityRepository {
  constructor(private db: Database.Database) {}

  historyGeneration() { return histories.get(this.db) ?? 0; }

  onInvalidate(callback?: (id: number | null) => void) {
    if (callback) invalidators.set(this.db, callback);
    else invalidators.delete(this.db);
  }

  invalidate(backendId: number | null) {
    invalidators.get(this.db)?.(backendId);
    this.db.prepare('UPDATE quality_targets SET generation=generation+1 WHERE (? IS NULL OR backend_id=?)')
      .run(backendId, backendId);
    this.db.prepare(`UPDATE observability_events SET data=json_set(data,'$.uncertain',json('true'))
      WHERE (? IS NULL OR backend_id=?) AND resolved_ms IS NULL`).run(backendId, backendId);
  }

  prune(backendId: number | null, before: number | null, scope: 'samples' | 'hours' | 'all' = 'all', remove = false) {
    this.db.transaction(() => {
      histories.set(this.db, this.historyGeneration() + 1);
      const byBackend = backendId === null ? '1' : 'backend_id = ?';
      const args = backendId === null ? [] : [backendId];
      if (scope !== 'hours') {
        this.db.prepare(`DELETE FROM quality_samples WHERE ${byBackend} AND observed_ms < ?`)
          .run(...args, before ?? Number.MAX_SAFE_INTEGER);
      }
      if (scope === 'samples') return;
      const hours = `${byBackend} AND hour_ms < ?`;
      const params = [...args, before === null ? Number.MAX_SAFE_INTEGER : Math.floor(before / HOUR) * HOUR];
      // Keep only random batch identifiers until ClickHouse confirms deletion.
      this.db.prepare(`INSERT OR IGNORE INTO quality_purge SELECT batch_id FROM quality_hourly
        WHERE ${hours} AND (synced_ms IS NOT NULL OR ?)`).run(...params, Number(process.env.CH_ENABLED === '1'));
      this.db.prepare(`DELETE FROM quality_hourly WHERE ${hours}`).run(...params);
      const filters = before === null ? byBackend : `${byBackend} AND resolved_ms < ?`;
      const eventArgs = before === null ? args : [...args, before];
      this.db.prepare(`DELETE FROM event_transitions WHERE (backend_id,event_id) IN
        (SELECT backend_id,id FROM observability_events WHERE ${filters})`).run(...eventArgs);
      this.db.prepare(`DELETE FROM observability_events WHERE ${filters}`).run(...eventArgs);
      if (before === null) {
        this.invalidate(backendId);
        this.db.prepare(`DELETE FROM quality_state WHERE ${byBackend}`).run(...args);
        if (remove) this.db.prepare(`DELETE FROM quality_targets WHERE ${byBackend}`).run(...args);
      } else {
        this.db.prepare(`DELETE FROM quality_state WHERE ${byBackend} AND observed_ms < ?
          AND (json_extract(state,'$.event.id') IS NULL OR json_extract(state,'$.event.resolvedAt') IS NOT NULL)`)
          .run(...params);
      }
    })();
  }

  target(backendId: number, pathId: string, targetId: string) {
    const row = this.db.prepare(`SELECT config,fingerprint,generation FROM quality_targets
      WHERE backend_id=? AND path_id=? AND target_id=?`).get(backendId, pathId, targetId) as TargetRow | undefined;
    if (row) return { ...row, config: JSON.parse(row.config) as QualityTarget };
  }

  configure(config: QualityTarget, fingerprint: string) {
    this.db.prepare(`INSERT INTO quality_targets(backend_id,path_id,target_id,revision,fingerprint,config)
      VALUES(?,?,?,?,?,?) ON CONFLICT(backend_id,path_id,target_id) DO UPDATE SET
      revision=excluded.revision, fingerprint=excluded.fingerprint, config=excluded.config, generation=generation+1`)
      .run(config.backendId, config.pathId, config.targetId, config.revision, fingerprint, JSON.stringify(config));
    this.db.prepare(`UPDATE observability_events SET data=json_set(data,'$.uncertain',json('true'))
      WHERE backend_id=? AND resolved_ms IS NULL AND json_extract(data,'$.pathId')=?
      AND json_extract(data,'$.subjectKey')=? AND json_extract(data,'$.revision')<>?`)
      .run(config.backendId, config.pathId, config.targetId, config.revision);
  }

  recordAgent(backendId: number, bindingId: string, sample: AgentQualitySample): boolean {
    if (!sample || typeof bindingId !== 'string' || !token.test(bindingId)
      || typeof sample.targetId !== 'string' || !token.test(sample.targetId)
      || typeof sample.runId !== 'string' || !token.test(sample.runId)
      || (sample.revision !== undefined && (typeof sample.revision !== 'string' || !token.test(sample.revision)))
      || typeof sample.observedAt !== 'string' || !Number.isFinite(Date.parse(sample.observedAt))
      || Math.abs(Date.now() - Date.parse(sample.observedAt)) > 300_000
      || !['ok','dns_error','connect_error','tls_error','timeout','unexpected_http','restricted','skipped','unknown'].includes(sample.result)
      || (sample.totalMs !== null && (!Number.isFinite(sample.totalMs) || sample.totalMs < 0 || sample.totalMs > 60_000))
      || (sample.statusCode != null && (!Number.isInteger(sample.statusCode) || sample.statusCode < 100 || sample.statusCode > 599))) return false;
    const { sent, received, rttSamples } = sample;
    if (sent !== undefined || received !== undefined || rttSamples !== undefined) {
      if (!sent || !Number.isInteger(sent) || sent < 1 || sent > 100 || !Array.isArray(rttSamples)
        || received !== rttSamples.length || received > sent || rttSamples.some(x => !Number.isFinite(x) || x < 0 || x > 60_000)) return false;
    }
    if (!this.db.prepare('SELECT 1 FROM backend_configs WHERE id=? AND listening=1 AND enabled=1').get(backendId)) return false;
    const observedAt = toISO(Date.parse(sample.observedAt));
    const pathId = 'agent.' + bindingId;
    const revision = sample.revision ?? '1';
    const latest = this.latest(backendId, pathId, sample.targetId, revision);
    if (latest && Date.parse(observedAt) - Date.parse(latest.observedAt) < 10_000) return false;
    return this.record({
      backendId, pathId, targetId: sample.targetId, revision,
      runId: JSON.stringify([bindingId, sample.targetId, sample.runId]), observedAt, scheduledAt: observedAt,
      result: [401,403,407,429,451].includes(sample.statusCode ?? 0) ? 'restricted' : sample.result,
      statusCode: sample.statusCode ?? null, totalMs: sample.totalMs, sent, received, rttSamples,
      dnsMs: null, tcpMs: null, tlsMs: null, ttfbMs: null, vantage: 'agent', routeEvidence: 'unverified',
    });
  }

  latest(backendId: number, pathId: string, targetId: string, revision: string) {
    const row = this.db.prepare(`SELECT sample FROM quality_samples WHERE backend_id=? AND path_id=?
      AND target_id=? AND revision=? ORDER BY observed_ms DESC LIMIT 1`)
      .get(backendId, pathId, targetId, revision) as { sample: string } | undefined;
    if (row) return JSON.parse(row.sample) as ProbeObservation;
  }

  record(sample: ProbeObservation, floor = 500): boolean {
    const { backendId, pathId, targetId, revision, runId } = sample;
    const at = Date.parse(sample.observedAt);
    const hour = Math.floor(at / HOUR) * HOUR;
    return this.db.transaction(() => {
      const previous = this.latest(backendId, pathId, targetId, revision);
      if (previous && Date.parse(previous.observedAt) >= at) return false;
      const result = this.db.prepare(`INSERT OR IGNORE INTO quality_samples
        (backend_id,run_id,path_id,target_id,revision,observed_ms,sample) VALUES (?,?,?,?,?,?,?)`)
        .run(backendId, runId, pathId, targetId, revision, at, JSON.stringify(sample));
      if (!result.changes) return false;
      this.db.prepare(`INSERT INTO quality_hourly
        (backend_id,path_id,target_id,revision,hour_ms,batch_id,version,payload)
        VALUES(?,?,?,?,?,?,1,json_array(json(?)))
        ON CONFLICT(backend_id,hour_ms,path_id,target_id,revision) DO UPDATE SET
          payload=json_insert(payload,'$[#]',json(?)), version=version+1,synced_ms=NULL`)
        .run(backendId, pathId, targetId, revision, hour, randomUUID(), JSON.stringify(pack(sample)), JSON.stringify(pack(sample)));
      const key = { backendId, pathId, subjectKey: targetId, revision };
      const verdictNow = verdict(sample.result);
      this.observe({ ...key, ruleId: 'service', at,
        verdict: sample.routeEvidence === 'unverified' ? 'missing' : verdictNow, detail: sample.result,
        severity: sample.routeEvidence === 'verified' ? 'critical' : 'warning' });
      const window = Math.floor(at / 900_000) * 900_000;
      if (sample.routeEvidence !== 'unverified' && previous && Date.parse(previous.observedAt) < window) {
        const rows = this.db.prepare(`SELECT observed_ms AS at, json_extract(sample,'$.totalMs') AS ms
          FROM quality_samples WHERE backend_id=? AND path_id=? AND target_id=? AND revision=?
          AND observed_ms>=? AND observed_ms<? AND json_extract(sample,'$.result')='ok'
          AND json_extract(sample,'$.totalMs') IS NOT NULL ORDER BY ms`)
          .all(backendId, pathId, targetId, revision, window - 25 * HOUR, window) as { at: number; ms: number }[];
        const current = rows.filter(r => r.at >= window - 900_000).map(r => r.ms);
        // Keep adjacent detection windows out of the baseline. A sustained
        // slowdown must not make its own threshold climb during confirmation.
        const history = rows.filter(r => r.at < window - HOUR).map(r => r.ms);
        const signal: Signal = { ...key, ruleId: 'latency', at: window, verdict: 'missing' };
        const locked = this.state(signal)?.latencyThreshold;
        const threshold = locked ?? Math.max(floor, 2 * (percentile(history, .95) ?? 0));
        const p95 = percentile(current, .95);
        this.observe({ ...signal, latencyThreshold: threshold,
          verdict: (locked === undefined && history.length < 30) || current.length < 10 ? 'missing'
            : p95 > threshold ? 'bad' : p95 < threshold * .8 ? 'good' : 'hold',
          detail: p95 === null ? undefined : `${p95} ms / ${threshold} ms` });
      }
      return true;
    })();
  }

  hours(backendId: number, start: number, end: number, pathId?: string, targetId?: string, revision?: string) {
    return this.db.prepare(`SELECT * FROM quality_hourly WHERE backend_id=? AND hour_ms>=? AND hour_ms<?
      AND (? IS NULL OR path_id=?) AND (? IS NULL OR target_id=?) AND (? IS NULL OR revision=?)
      ORDER BY hour_ms`).iterate(backendId, Math.floor(start / HOUR) * HOUR, end,
        pathId ?? null, pathId ?? null, targetId ?? null, targetId ?? null, revision ?? null, revision ?? null) as IterableIterator<HourRow>;
  }

  hasHours(backendId: number, start: number, end: number) {
    return !!this.db.prepare('SELECT 1 FROM quality_hourly WHERE backend_id=? AND hour_ms>=? AND hour_ms<? LIMIT 1')
      .get(backendId, Math.floor(start / HOUR) * HOUR, end);
  }

  pending(limit: number) {
    return this.db.prepare('SELECT * FROM quality_hourly WHERE synced_ms IS NULL ORDER BY hour_ms LIMIT ?').all(limit) as HourRow[];
  }
  markSynced(rows: HourRow[], now: number) {
    const update = this.db.prepare('UPDATE quality_hourly SET synced_ms=? WHERE batch_id=? AND version=?');
    this.db.transaction(() => { for (const row of rows) update.run(now, row.batch_id, row.version); })();
  }
  purges() {
    return (this.db.prepare('SELECT batch_id FROM quality_purge LIMIT 200').all() as { batch_id: string }[]).map(r => r.batch_id);
  }
  purged(ids: string[]) {
    const done = this.db.prepare('DELETE FROM quality_purge WHERE batch_id=?');
    this.db.transaction(() => { for (const id of ids) done.run(id); })();
  }
  syncState(backendId: number) {
    const row = this.db.prepare(`SELECT count(*) FILTER(WHERE synced_ms IS NULL) AS pending, max(synced_ms) AS latest
      FROM quality_hourly WHERE backend_id=?`).get(backendId) as { pending: number; latest: number | null };
    return { pending: row.pending, lastSyncedAt: row.latest ? toISO(row.latest) : null };
  }

  private state(signal: Signal) {
    const row = this.db.prepare('SELECT state FROM quality_state WHERE backend_id=? AND identity=?')
      .get(signal.backendId, identity(signal)) as { state: string } | undefined;
    if (row) return JSON.parse(row.state) as RuleState;
  }

  private save(signal: Signal, state: RuleState) {
    this.db.prepare('INSERT OR REPLACE INTO quality_state(backend_id,identity,observed_ms,state) VALUES(?,?,?,?)')
      .run(signal.backendId, identity(signal), signal.at, JSON.stringify(state));
  }

  observe(signal: Signal) {
    return this.db.transaction(() => {
      const previous = this.state(signal);
      if (previous?.event && !previous.event.resolvedAt) {
        previous.event = this.event(signal.backendId, previous.event.id);
      }
      const result = advanceEvent(previous, signal, randomUUID());
      if (!result) return;
      const { next, change } = result;
      if (next.event && (change === 'opened' || change === 'changed')) {
        next.event.logRefs = this.nearbyLogs(signal.backendId, toISO(signal.at - 300_000), toISO(signal.at + 1), 5)
          .map(({ at, key }) => ({ at, key }));
      }
      this.save(signal, next);
      if (next.event) {
        this.writeEvent(next.event);
        if (change) this.transition(next.event, signal.at, change, signal.detail ?? null);
      }
      return next;
    })();
  }

  private transition(event: QualityEvent, at: number, change: EventChange, detail: string | null) {
    this.db.prepare(`INSERT INTO event_transitions(backend_id,event_id,at_ms,change,severity,detail)
      VALUES(?,?,?,?,?,?)`).run(event.backendId, event.id, at, change, event.severity, detail);
  }

  private writeEvent(event: QualityEvent) {
    this.db.prepare(`INSERT OR REPLACE INTO observability_events(backend_id,id,opened_ms,resolved_ms,severity,data)
      VALUES(?,?,?,?,?,?)`).run(event.backendId, event.id, Date.parse(event.openedAt),
        event.resolvedAt ? Date.parse(event.resolvedAt) : null, event.severity, JSON.stringify(event));
  }

  event(backendId: number, id: string) {
    const row = this.db.prepare('SELECT data FROM observability_events WHERE backend_id=? AND id=?')
      .get(backendId, id) as EventRow | undefined;
    if (row) return JSON.parse(row.data) as QualityEvent;
  }

  acknowledge(backendId: number, id: string, now: number) {
    return this.db.transaction(() => {
      const event = this.event(backendId, id);
      if (!event || event.acknowledgedAt) return event;
      event.acknowledgedAt = toISO(now);
      this.writeEvent(event);
      this.transition(event, now, 'acknowledged', null);
      return event;
    })();
  }

  events(backendId: number, start: number, end: number, severity?: QualitySeverity, cursor?: string): QualityEventsPage {
    const [ms, id] = cursor?.split(':') ?? [String(end), ''];
    const rows = this.db.prepare(`SELECT data FROM observability_events WHERE backend_id=? AND opened_ms<?
      AND (resolved_ms IS NULL OR resolved_ms>=?) AND (? IS NULL OR severity=?)
      AND (opened_ms,id)<(?,?) ORDER BY opened_ms DESC,id DESC LIMIT 31`)
      .all(backendId, end, start, severity ?? null, severity ?? null, Number(ms), id) as EventRow[];
    const items = rows.slice(0, 30).map(r => JSON.parse(r.data) as QualityEvent);
    const tail = items.at(-1);
    const { active } = this.db.prepare(`SELECT count(*) AS active FROM observability_events
      WHERE backend_id=? AND resolved_ms IS NULL AND (? IS NULL OR severity=?)`)
      .get(backendId, severity ?? null, severity ?? null) as { active: number };
    return { items, active, nextCursor: tail && rows.length > 30 ? Date.parse(tail.openedAt) + ':' + tail.id : null };
  }

  private nearbyLogs(backendId: number, start: string, end: string, limit: number) {
    // gateway_logs uses (backend_id, ts, message) as its key. A digest keeps
    // references stable through VACUUM without copying the original message.
    const rows = this.db.prepare(`SELECT ts AS at,error_kind AS kind,device_ip AS device,group_name AS 'group',message
      FROM gateway_logs WHERE backend_id=? AND ts>=? AND ts<? ORDER BY ts DESC,message DESC LIMIT ?`)
      .all(backendId, start, end, limit) as (Omit<QualityEvidence['logs'][number], 'key'> & { message: string })[];
    return rows.map(({ message, ...row }) => ({ ...row, key: createHash('sha256').update(message).digest('hex') }));
  }

  evidence(backendId: number, id: string): QualityEvidence | undefined {
    const event = this.event(backendId, id);
    if (!event) return;
    const start = toISO(Date.parse(event.openedAt) - 300_000);
    const end = toISO(Date.parse(event.openedAt) + 300_000);
    const transitions = this.db.prepare(`SELECT at_ms,change,severity,detail FROM event_transitions
      WHERE backend_id=? AND event_id=? ORDER BY seq LIMIT 200`).all(backendId, id) as
      { at_ms: number; change: EventChange; severity: QualitySeverity; detail: string | null }[];
    const logs = this.nearbyLogs(backendId, start, end, 30);
    const devices = this.db.prepare(`SELECT source_ip AS ip,sum(upload) AS upload,sum(download) AS download
      FROM minute_dim_stats WHERE backend_id=? AND minute>=? AND minute<? AND source_ip!=''
      GROUP BY source_ip ORDER BY sum(upload+download) DESC LIMIT 10`)
      .all(backendId, start.slice(0, 16) + ':00', end.slice(0, 16) + ':00') as QualityEvidence['devices'];
    const samples = (this.db.prepare(`SELECT sample FROM quality_samples WHERE backend_id=? AND path_id=? AND target_id=?
      AND revision=? AND observed_ms>=? AND observed_ms<? ORDER BY observed_ms LIMIT 60`)
      .all(backendId, event.pathId, event.subjectKey, event.revision, Date.parse(start), Date.parse(end)) as
      { sample: string }[]).map(r => JSON.parse(r.sample) as ProbeObservation);
    return { event, start, end, logs, devices, samples,
      transitions: transitions.map(({ at_ms, ...t }) => ({ ...t, at: toISO(at_ms) })) };
  }

  markers(backendId: number, start: number, end: number): QualitySeries['markers'] {
    const rows = this.db.prepare(`SELECT t.at_ms, json_extract(e.data,'$.ruleId') AS ruleId,t.change
      FROM event_transitions t JOIN observability_events e ON e.backend_id=t.backend_id AND e.id=t.event_id
      WHERE t.backend_id=? AND t.at_ms>=? AND t.at_ms<? AND t.change!='acknowledged'
      ORDER BY t.at_ms DESC LIMIT 100`).all(backendId, start, end) as
      { at_ms: number; ruleId: Signal['ruleId']; change: EventChange }[];
    return rows.map(({ at_ms, ...r }) => ({ ...r, at: toISO(at_ms) }));
  }

  errorMarkers(backendId: number, start: number, end: number): QualitySeries['errors'] {
    return this.db.prepare(`SELECT ts AS at,error_kind AS kind FROM gateway_logs
      WHERE backend_id=? AND ts>=? AND ts<? ORDER BY ts DESC LIMIT 50`)
      .all(backendId, toISO(start), toISO(end)) as QualitySeries['errors'];
  }

  passive(backendId: number, start: number, end: number) {
    const params = [backendId, toISO(start), toISO(end)];
    const totals = this.db.prepare(`SELECT COUNT(*) AS errors, max(ts) AS lastAt FROM gateway_logs
      WHERE backend_id=? AND ts>=? AND ts<?`).get(...params) as { errors: number; lastAt: string | null };
    const kinds = this.db.prepare(`SELECT coalesce(error_kind,'unknown') AS kind, count(*) AS count
      FROM gateway_logs WHERE backend_id=? AND ts>=? AND ts<? GROUP BY error_kind ORDER BY count DESC LIMIT 8`)
      .all(...params) as { kind: string; count: number }[];
    return { ...totals, kinds };
  }

  checkSelections(backendId: number, now: number) {
    const rows = this.db.prepare(`SELECT group_id AS name, tcp_member_id AS member,observed_at AS stamp,'policy.tcp' AS path
      FROM honk_groups WHERE backend_id=? AND tcp_member_id IS NOT NULL
      UNION ALL SELECT group_id, udp_member_id, observed_at, 'policy.udp'
      FROM honk_groups WHERE backend_id=? AND udp_member_id IS NOT NULL
      UNION ALL SELECT policy_group, selected_policy, updated_at, 'policy' FROM surge_policy_cache
      WHERE backend_id=? AND selected_policy IS NOT NULL LIMIT 500`)
      .all(backendId, backendId, backendId) as { name: string; member: string; stamp: string; path: string }[];
    for (const row of rows) {
      const at = Date.parse(row.stamp.includes('T') ? row.stamp : row.stamp.replace(' ', 'T') + 'Z');
      if (!row.member || !Number.isFinite(at) || now - at > 600_000 || at > now) continue;
      const signal: Signal = { backendId, ruleId: 'selection', subjectKey: row.name, pathId: row.path, at, verdict: 'bad', severity: 'info' };
      const last = this.state(signal);
      if (last && last.at >= at) continue;
      this.db.transaction(() => {
        if (last?.previous && last.previous !== row.member) {
          signal.detail = toISO(last.at) + ' · ' + last.previous + ' → ' + row.member;
          const next = this.observe(signal);
          if (next) this.save(signal, { ...next, previous: row.member });
        } else {
          this.save(signal, { ...last, at, failures: 0, successes: 0, previous: row.member });
        }
      })();
    }
  }

  uploadWindows(backendId: number, end: number) {
    const stmt = this.db.prepare(`SELECT sum(upload) AS bytes, count(*) AS minutes FROM minute_stats
      WHERE backend_id=? AND minute>=? AND minute<?`);
    return Array.from({ length: 8 }, (_, day) => {
      const stop = end - day * 24 * HOUR;
      const row = stmt.get(backendId, toISO(stop - 300_000).slice(0, 19), toISO(stop).slice(0, 19)) as
        { bytes: number; minutes: number };
      return row.minutes === 5 ? row.bytes : null;
    });
  }
}
