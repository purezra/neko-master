import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { observationBoundary, type ScopeChange } from '@neko-master/shared';
import { createTestBackend, createTestDatabase } from '../../__tests__/helpers.js';
import { createApp } from '../app/app.js';
import type { StatsDatabase } from '../db/db.js';
import { RealtimeStore } from '../realtime/realtime.store.js';
import { getQuotaForecasts, getSubscriptionDeltas } from './quota.service.js';

const HOUR = 3_600_000;
const now = Date.parse('2026-02-16T04:00:00Z');
const scope = (backendId: number, account = ''): ScopeChange => ({
  backendId, revision: 0, role: 'independent', parentId: null,
  bindings: [{ kind: 'clash', localId: 'plan', account, resetDay: 31, timeZone: 'Asia/Shanghai' }],
});

describe('observation scope and quota evidence', () => {
  let db: StatsDatabase, cleanup: () => void, a: number, b: number;
  beforeEach(() => {
    ({ db, cleanup } = createTestDatabase());
    a = createTestBackend(db);
    b = createTestBackend(db, 'second', 'http://localhost:9901');
  });
  afterEach(() => { vi.unstubAllEnvs(); cleanup(); });
  function save(id: number, until = 0, adjust = 0) {
    db.repos.airport.save(id, Array.from({ length: 241 + until }, (_, i) => ({
      name: 'plan', snapshot: { observedAt: new Date(now + (i - 240) * HOUR).toISOString(),
        used: i + adjust, total: 480, expire: 1_900_000_000, nodes: [], ambiguousNodes: 0 },
    })));
  }

  it('keeps history, enforces optimistic revisions and rejects broken topology atomically', () => {
    const repo = db.repos.observation;
    const entries = repo.save([scope(a), { ...scope(b), role: 'reference', parentId: a }], now);
    expect(observationBoundary([a, b], entries)).toEqual({ ids: [a], unverified: false });
    expect(observationBoundary([b], entries).ids).toEqual([b]);
    expect(observationBoundary([a, b], repo.scopes(now - 1)).unverified).toBe(true);
    expect(repo.topology(now - 1, now + 1)).toHaveLength(4);
    expect(() => repo.save([scope(a)], now + 1)).toThrow();
    expect(() => repo.save([{ ...entries[0], role: 'reference', parentId: b }], now + 2)).toThrow();
    expect(repo.scopes()[0].revision).toBe(1);
    db.deleteBackendData(a);
    expect(repo.scopes()[0].role).toBe('independent');
    db.deleteBackend(a);
    expect(repo.scopes().find(s => s.backendId === b)?.role).toBe('unknown');
  });

  it('uses local day closes, clamps February, ignores future readings and never infers reset from expiry', () => {
    save(a, 24);
    expect(getQuotaForecasts(db, a, now)[0]).toMatchObject({
      used: 240, daily7: 24, daily30: null, validDays7: 7, yesterday: 24, today: 13,
      daysLeft: 10, risk: 'unknown', reason: 'cycle', resetAt: null,
    });
    db.repos.observation.save([scope(a)], now - 1);
    expect(getQuotaForecasts(db, a, now)[0]).toMatchObject({
      resetAt: '2026-02-27T16:00:00.000Z', daysToReset: 11.5, dailyBudget: 240 / 11.5, risk: 'early',
    });
    expect(getQuotaForecasts(db, a, now + 28 * HOUR)[0]).toMatchObject({ reason: 'stale', daysLeft: null });
  });

  it('does not merge names, double count aliases, or continue predictions through conflicting readings', () => {
    save(a); save(b);
    const read = (id: number) => getQuotaForecasts(db, id, now)[0];
    expect(read(a).accountId).not.toBe(read(b).accountId);
    db.repos.observation.save([scope(a, 'same'), scope(b, 'same')], now - 1);
    expect(read(a).accountId).toBe(read(b).accountId);
    expect([read(a).primary, read(b).primary]).toEqual([true, false]);
    save(b, 0, 1);
    expect(read(a)).toMatchObject({ reason: 'conflict', risk: 'unknown', daysLeft: null });
  });

  it('refuses to bridge gaps, missing counters and resets for either ledger', () => {
    save(a);
    const start = now - 24 * HOUR;
    expect(getSubscriptionDeltas(db, a, start, now)[0].consumed).toBe(24);
    for (const used of [0, null]) {
      db.repos.airport.save(a, [{ name: 'plan', snapshot: { observedAt: new Date(now).toISOString(),
        used, total: 480, expire: 1_900_000_000, nodes: [], ambiguousNodes: 0 } }]);
      expect(getQuotaForecasts(db, a, now)[0]).toMatchObject({ validDays7: 0, daysLeft: null, today: null });
      expect(getSubscriptionDeltas(db, a, start, now)[0].consumed).toBeNull();
    }
    expect(getSubscriptionDeltas(db, a, start, now + 4 * HOUR)[0].consumed).toBeNull();
  });

  it('isolates same-name Honk subscriptions and requires both directions for the balance', () => {
    db.updateBackend(a, { type: 'honk' });
    const fields = { provider: 'same name', observedAt: new Date(now).toISOString(), hour: '2026-02-16T04:00:00',
      totalBytes: 100, expiresAt: null, nodeCount: 1, status: 'ok', uploadBytes: 40, downloadBytes: 70 };
    db.repos.honkUsage.saveProviderSnapshots(a, [
      { ...fields, providerId: 'p1' }, { ...fields, providerId: 'p2', downloadBytes: null },
      { ...fields, providerId: 'p3', totalBytes: 0 }, { ...fields, providerId: 'p4', status: 'error' },
    ]);
    const result = getQuotaForecasts(db, a, now);
    expect(result[0]).toMatchObject({ localId: 'p1', risk: 'exhausted', remaining: 0, daysLeft: 0 });
    expect(result.slice(1).every(r => r.remaining === null && r.reason === 'missing')).toBe(true);
    expect(new Set(result.map(r => r.accountId)).size).toBe(4);
    expect(getQuotaForecasts(db, a, now - 1)).toHaveLength(0);
  });

  it('resets live sampling for immediate resume and credential changes without touching another gateway', async () => {
    const realtimeStore = new RealtimeStore();
    const app = await createApp({ port: 0, db, autoListen: false, realtimeStore });
    const resets: number[] = [];
    const unregister = realtimeStore.onObservationReset(id => resets.push(id));
    try {
      app.backendService.setBackendListening(a, false);
      app.backendService.setBackendListening(a, true);
      app.backendService.setBackendListening(a, true);
      app.backendService.updateBackend(a, { name: 'only the name' });
      app.backendService.updateBackend(a, { token: 'changed' });
      expect(resets).toEqual([a, a, a]);
    } finally { unregister(); await app.close(); }
  });

  it('partitions connection and outbound totals over the same half-open hours', async () => {
    const app = await createApp({ port: 0, db, autoListen: false, realtimeStore: new RealtimeStore() });
    try {
      db.updateBackend(a, { type: 'honk' });
      const start = Math.floor(Date.now() / HOUR) * HOUR - 5 * HOUR;
      const iso = (ms: number) => new Date(ms).toISOString();
      const minute = iso(start).slice(0, 19);
      db.batchUpdateTrafficStats(a, [start, start + HOUR].map(timestampMs => ({ timestampMs, sourceIP: '192.0.2.1',
        ip: '192.0.2.2', domain: 'example.test', chains: ['n', 'g'], chain: 'n > g', rule: 'g', rulePayload: '',
        upload: 12, download: 30 })));
      db.repos.honkUsage.addUsage(a, minute, ['group', 'node'].map(outboundKind => ({
        source: 'outbound' as const, provider: 'p', policyGroup: 'g', outboundKind, attribution: 'mapped' as const,
        upload: 5, download: 7, connections: 1, resets: 0,
      })));
      db.repos.honkUsage.recordCoverage(a, { minute, observedAt: iso(start), status: 'ok', reset: false, partial: false, reason: null });
      const url = `/api/observability/reconciliation?backendId=${a}&start=${iso(start)}&end=${iso(start + HOUR)}`;
      const response = await app.inject(url);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ connectionBytes: 42, outboundBytes: 12, wanBytes: null,
        outboundPartial: true, outboundCoverage: 1 / 60, directions: { connection: { upload: 12, download: 30 } } });
    } finally { await app.close(); }
  });

  it('handles conflict, validation, no data, and showcase restrictions over HTTP', async () => {
    const app = await createApp({ port: 0, db, autoListen: false, realtimeStore: new RealtimeStore() });
    const base = '/api/observability';
    const put = (change: ScopeChange) => app.inject({ method: 'PUT', url: base + '/scope', payload: { changes: [change] } });
    try {
      expect((await put({ ...scope(a), role: 'reference' })).statusCode).toBe(400);
      expect((await put(scope(a))).statusCode).toBe(200);
      expect((await put(scope(a))).statusCode).toBe(409);
      expect((await app.inject(base + '/quotas?backendId=9999')).statusCode).toBe(404);
      expect((await app.inject(base + '/scope?start=bad')).statusCode).toBe(400);
      const range = '&start=2026-02-15T00:00:00Z&end=2026-02-16T00:00:00Z';
      const ledger = await app.inject(`${base}/reconciliation?backendId=${a}${range}`);
      expect(ledger.statusCode).toBe(200);
      expect(ledger.json()).toMatchObject({ connectionBytes: null, outboundBytes: null, wanBytes: null, subscriptions: [] });
      vi.stubEnv('SHOWCASE_SITE_MODE', 'true');
      expect((await app.inject(base + '/scope')).statusCode).toBe(403);
      expect((await put(scope(b))).statusCode).toBe(403);
    } finally { await app.close(); }
  });
});
