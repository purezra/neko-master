import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection, ProbeObservation, ProbeResult } from '@neko-master/shared';
import { createTestBackend, createTestDatabase } from '../../__tests__/helpers.js';
import { QualityRepository } from '../../database/repositories/quality.repository.js';
import { aggregate, HOUR, toISO } from './metrics.js';
import { PassiveMonitor, quotaVerdict, uploadVerdict } from './event-rules.js';
import { QualityProjection } from './quality-projection.js';
import { RealtimeStore } from '../realtime/realtime.store.js';
import { StatsDatabase } from '../db/db.js';
import type { FastifyInstance } from 'fastify';

const start = Date.UTC(2026, 7, 1);
let ctx: ReturnType<typeof createTestDatabase>;
let backendId: number;
let repo: QualityRepository;
const sample = (n: number, result: ProbeResult = 'ok', pathId = 'collector.reference'): ProbeObservation => ({
  backendId, pathId, targetId: 'docs', revision: '1', runId: pathId + n,
  observedAt: toISO(start + n * 60_000), scheduledAt: toISO(start + n * 60_000),
  dnsMs: null, tcpMs: null, tlsMs: null, ttfbMs: null, totalMs: n, statusCode: null,
  routeEvidence: 'reference', result, vantage: 'collector',
});

beforeEach(() => {
  ctx = createTestDatabase();
  backendId = createTestBackend(ctx.db);
  repo = ctx.db.repos.quality;
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); ctx.cleanup(); });

describe('quality events and retention', () => {
  it('compares independent selection snapshots and only alerts on two complete route observations', () => {
    const host = 'service.example.org';
    vi.stubEnv('FLOWLENS_QUALITY_RULES', JSON.stringify([{ backendId, host, expectedNode: 'expected' }]));
    ctx.db.updateBackend(backendId, { type: 'honk' });
    const realtimeStore = new RealtimeStore();
    const monitor = new PassiveMonitor({ db: ctx.db, realtimeStore,
      backendService: { getHealthStatus: () => undefined } } as unknown as FastifyInstance);
    const check = (n: number, complete: boolean, node: string) => {
      const now = start + n * 60_000;
      ctx.db.repos.honkUsage.saveGroups(backendId, toISO(now), [{ id: 'g', name: 'Group', exit: null,
        selection: { tcp_member_id: 'same', udp_member_id: n === 0 ? 'a' : 'b' } }]);
      realtimeStore.recentConnections.observe(backendId, [{ id: '1', metadata: { host },
        chains: [node, 'policy'], honkRouting: { chainComplete: complete, ruleSource: 'reported' } } as Connection], now);
      monitor.tick(now);
    };
    check(0, false, 'other');
    check(1, false, 'other');
    check(2, true, 'other');
    const page = repo.events(backendId, start, start + HOUR);
    expect(page.active).toBe(0);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ ruleId: 'selection', pathId: 'policy.udp' });
    expect(repo.evidence(backendId, page.items[0].id)?.transitions[0].detail).toContain('a → b');
    check(3, true, 'other');
    expect(repo.events(backendId, start, start + HOUR).active).toBe(1);
    check(4, true, 'expected');
    check(5, true, 'expected');
    expect(repo.events(backendId, start, start + HOUR).active).toBe(0);
  });

  it('survives reopening SQLite, links gateway errors without copying messages, and isolates deletes', () => {
    const other = createTestBackend(ctx.db, 'second');
    ctx.db.repos.gatewayLog.insertMany(backendId, [{ ts: toISO(start + 80_000), message: 'never copied',
      level: 'warning', groupName: 'group', matchRule: null, deviceIp: '192.0.2.1', target: null,
      errorKind: 'dns', errorOwner: null }]);
    repo.record(sample(1, 'timeout'));
    repo.record(sample(2, 'timeout'));
    repo.record({ ...sample(1), backendId: other });
    const reopened = new StatsDatabase((ctx.db as unknown as { dbPath: string }).dbPath);
    try {
      const persisted = reopened.repos.quality;
      expect(persisted.record(sample(2, 'timeout'))).toBe(false);
      persisted.record(sample(3, 'timeout'));
      const item = persisted.events(backendId, start, start + HOUR).items[0];
      const evidence = persisted.evidence(backendId, item.id)!;
      expect(item.logRefs?.[0].key).toBe(evidence.logs[0].key);
      expect(evidence.logs[0].device).toBe('192.0.2.1');
      expect(JSON.stringify(evidence)).not.toContain('never copied');
      expect(persisted.errorMarkers(backendId, start, start + HOUR)).toEqual([{ at: toISO(start + 80_000), kind: 'dns' }]);
      expect(persisted.passive(other, start, start + HOUR).errors).toBe(0);
      reopened.deleteBackend(backendId);
      expect(persisted.event(backendId, item.id)).toBeUndefined();
      expect(persisted.hasHours(backendId, start, start + HOUR)).toBe(false);
      expect(persisted.hasHours(other, start, start + HOUR)).toBe(true);
    } finally {
      reopened.close();
    }
  });

  it('requires two slow windows with adequate history and two healthy windows to recover', () => {
    for (let i = 0; i <= 240; i++) {
      repo.record({ ...sample(i), totalMs: i >= 90 && i < 210 ? 1800 : 200 });
      if (i === 105) expect(repo.events(backendId, start, start + 3 * HOUR).active).toBe(0);
      if (i === 120) expect(repo.events(backendId, start, start + 3 * HOUR).active).toBe(1);
      if (i === 210) expect(repo.events(backendId, start, start + 4 * HOUR).active).toBe(1);
    }
    const { items } = repo.events(backendId, start, start + 3 * HOUR);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ ruleId: 'latency', state: 'resolved' });
  });

  it('does not count a fresh empty snapshot twice and ignores a paused backend', () => {
    const realtimeStore = new RealtimeStore();
    const monitor = new PassiveMonitor({ db: ctx.db, realtimeStore,
      backendService: { getHealthStatus: () => undefined } } as unknown as FastifyInstance);
    monitor.tick(start);
    monitor.tick(start + 15_000);
    const incident = repo.events(backendId, start, start + HOUR).items[0];
    expect(incident.ruleId).toBe('collector');
    realtimeStore.recentConnections.observe(backendId, [], start + 20_000);
    monitor.tick(start + 20_000);
    monitor.tick(start + 25_000);
    expect(repo.event(backendId, incident.id)?.state).toBe('recovering');
    realtimeStore.recentConnections.observe(backendId, [], start + 30_000);
    monitor.tick(start + 30_000);
    expect(repo.event(backendId, incident.id)?.state).toBe('resolved');
    ctx.db.setBackendListening(backendId, false);
    monitor.tick(start + 200_000);
    expect(repo.events(backendId, start, start + HOUR).active).toBe(0);
  });

  it('persists one incident and one recovery, pauses on unknown, isolates revisions and paths', () => {
    repo.record(sample(1, 'dns_error'));
    repo.record(sample(2, 'timeout'));
    expect(repo.record(sample(2, 'timeout'))).toBe(false);
    expect(repo.record(sample(0, 'timeout'))).toBe(false);
    expect(repo.events(backendId, start, start + HOUR).items).toHaveLength(0);
    repo.record(sample(3, 'connect_error'));
    repo.record(sample(4, 'unknown'));
    repo.record(sample(5, 'ok', 'agent.other'));
    repo.record({ ...sample(6), revision: '2' });
    const item = repo.events(backendId, start + 5 * 60_000, start + HOUR).items[0];
    expect(item).toMatchObject({ state: 'open', uncertain: true, count: 3 });
    expect(repo.acknowledge(backendId + 1, item.id, start)).toBeUndefined();
    repo.acknowledge(backendId, item.id, start + 255_000);
    repo.acknowledge(backendId, item.id, start + 256_000);
    repo.record(sample(7));
    expect(repo.event(backendId, item.id)?.state).toBe('recovering');
    repo.record(sample(8));
    expect(repo.event(backendId, item.id)).toMatchObject({ state: 'resolved', acknowledgedAt: toISO(start + 255_000) });
    expect(repo.evidence(backendId, item.id)?.transitions.map(t => t.change)).toEqual(['opened', 'acknowledged', 'resolved']);
    expect(repo.events(backendId, start, start + HOUR).items).toHaveLength(1);
    expect(repo.events(backendId, start + 9 * 60_000, start + HOUR).items).toHaveLength(0);
    repo.prune(null, start + HOUR);
    expect(repo.evidence(backendId, item.id)).toBeUndefined();
  });

  it('keeps partial-hour exact quantiles across raw pruning and excludes restricted and skipped', () => {
    repo.record(sample(1, 'restricted'));
    repo.record(sample(2, 'skipped'));
    repo.record(sample(3, 'timeout'));
    for (let i = 4; i <= 62; i++) repo.record(sample(i));
    ctx.db.deleteOldMinuteStats(toISO(start + 3 * HOUR));
    const end = start + 62 * 60_000;
    const [result] = aggregate(repo.hours(backendId, start, end), start, end);
    expect(result.metrics).toMatchObject({ valid: 59, planned: 61, success: 58, restricted: 1, skipped: 1,
      timeouts: 1, p50: 32, p95: 59, availability: 58 / 59, coverage: 59 / 61 });
    expect(repo.latest(backendId, 'collector.reference', 'docs', '1')).toBeUndefined();
    ctx.db.deleteOldHourlyStats(toISO(start + 3 * HOUR));
    expect([...repo.hours(backendId, start, end)]).toHaveLength(0);
  });

  it('does not expire active events and paginates equal timestamps without overlap', () => {
    for (let i = 0; i < 39; i++) repo.observe({ backendId, at: start, ruleId: 'upload',
      verdict: 'bad', pathId: 'traffic', subjectKey: 'device-' + i });
    repo.prune(null, start + HOUR);
    const page = repo.events(backendId, start, start + HOUR);
    const next = repo.events(backendId, start, start + HOUR, undefined, page.nextCursor!);
    expect(page.active).toBe(39);
    expect(new Set([...page.items, ...next.items].map(i => i.id)).size).toBe(39);
    ctx.db.cleanupOldData(backendId, 0);
    expect(repo.events(backendId, start, start + HOUR).active).toBe(0);
  });

  it('accepts only recent bounded agent reports and computes RTT independently', () => {
    const report = { targetId: 'web', observedAt: toISO(Date.now()), result: 'ok' as const,
      totalMs: 12, runId: 'abc', sent: 4, received: 3, rttSamples: [8, 10, 6] };
    expect(repo.recordAgent(backendId, 'wan', { ...report, sent: 2 })).toBe(false);
    expect(repo.recordAgent(backendId, 'wan', report)).toBe(true);
    expect(repo.recordAgent(backendId, 'wan', report)).toBe(false);
    const now = Date.now();
    const [group] = aggregate(repo.hours(backendId, now - HOUR, now + HOUR), now - HOUR, now + HOUR);
    expect(group.metrics.rtt).toEqual({ sent: 4, received: 3, meanMs: 8, jitterMs: 3 });
    expect(group.metrics.last.routeEvidence).toBe('unverified');
  });

  it('requires comparable days and valid budgets', () => {
    expect(uploadVerdict([600_000_000, 0, 0, 0, null])).toBe('missing');
    expect(uploadVerdict([600_000_000, 0, 0, 0, 0])).toBe('bad');
    expect(uploadVerdict([100, 0, 0, 0, 0])).toBe('good');
    expect(quotaVerdict({ risk: 'exhausted', daysToReset: null, daysLeft: 0 })).toBe('bad');
    expect(quotaVerdict({ risk: 'early', daysToReset: 4, daysLeft: 3.5 })).toBe('hold');
    expect(quotaVerdict({ risk: 'early', daysToReset: 4, daysLeft: 2 })).toBe('bad');
    expect(quotaVerdict({ risk: 'unknown', daysToReset: 4, daysLeft: null })).toBe('missing');
  });

  it('retries projection failures, handles changed versions, and purges deleted batches', async () => {
    for (const name of ['CH_ENABLED','CH_WRITE_ENABLED','CH_STRICT_STATS']) vi.stubEnv(name, '1');
    vi.stubEnv('STATS_QUERY_SOURCE', 'clickhouse');
    const fake = vi.fn().mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fake);
    const ch = new QualityProjection(repo);
    repo.record(sample(1));
    await ch.sync();
    expect(repo.syncState(backendId).pending).toBe(1);
    fake.mockResolvedValueOnce(new Response(''));
    await ch.sync();
    const [hour] = [...repo.hours(backendId, start, start + HOUR)];
    const body = JSON.stringify({ batch_id: hour.batch_id, v: hour.version, body: hour.payload });
    fake.mockResolvedValueOnce(new Response(body));
    expect((await ch.readWithRouting(backendId, start, start + HOUR)).source).toBe('clickhouse');
    repo.record(sample(2));
    fake.mockResolvedValueOnce(new Response(body));
    await expect(ch.readWithRouting(backendId, start, start + HOUR)).rejects.toThrow('unavailable');
    ctx.db.cleanupOldData(backendId, 0);
    expect(repo.purges()).toEqual([hour.batch_id]);
    fake.mockResolvedValueOnce(new Response(''));
    await ch.sync();
    expect(repo.purges()).toEqual([]);
    expect(repo.pending(100)).toHaveLength(0);
  });
});
