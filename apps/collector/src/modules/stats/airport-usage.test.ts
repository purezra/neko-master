import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AirportUsageSnapshot } from '@neko-master/shared';
import { createTestBackend, createTestDatabase } from '../../__tests__/helpers.js';
import type { StatsDatabase } from '../db/db.js';
import { createApp } from '../app/app.js';
import { RealtimeStore } from '../realtime/realtime.store.js';
import { AirportUsageService, parseAirportProviders } from './airport-usage.service.js';

const start = '2026-11-10T15:55:00.000Z', end = '2026-11-11T15:55:00.000Z';
const snapshot = (observedAt: string, nodes = ['A [1]%']): AirportUsageSnapshot => ({ observedAt, used: 10, total: 1000, expire: 0, nodes, ambiguousNodes: 0 });
const payload = { providers: {
  airport1: { vehicleType: 'HTTP', proxies: [{ name: 'A [1]%', type: 'Shadowsocks' }, { name: 'shared', type: 'VLESS' }], subscriptionInfo: { Upload: 10, Download: 20, Total: 1000, Expire: 0 } },
  airport2: { vehicleType: 'HTTP', proxies: [{ name: 'B', type: 'VLESS' }, { name: 'shared', type: 'VLESS' }], subscriptionInfo: { Upload: 5, Download: 15, Total: 500 } },
  compatible: { vehicleType: 'Compatible', proxies: [{ name: 'B' }] },
} };

describe('airport usage snapshots and attribution', () => {
  let db: StatsDatabase, cleanup: () => void, app: FastifyInstance, backendId: number;
  const fetchMock = vi.fn<typeof fetch>();
  const url = (path: string, id = backendId, provider = 'airport1', from = start, to = end) => `/api/stats/airports/${path}?${new URLSearchParams({ backendId: String(id), provider, start: from, end: to })}`;
  beforeEach(async () => {
    ({ db, cleanup } = createTestDatabase());
    backendId = createTestBackend(db);
    fetchMock.mockReset().mockResolvedValue(Response.json(payload));
    vi.stubGlobal('fetch', fetchMock);
    app = await createApp({ port: 0, db, realtimeStore: new RealtimeStore(), autoListen: false });
  });
  afterEach(async () => { await app.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); cleanup(); });

  it('parses real subscription counters, rejects invalid values and excludes shared nodes', () => {
    const parsed = parseAirportProviders(payload, start);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({ name: 'airport1', snapshot: { ...snapshot(start), used: 30, ambiguousNodes: 1 } });
    expect(parsed[1].snapshot.nodes).toEqual(['B']);
    expect(parseAirportProviders({ providers: { invalid: { proxies: [], subscriptionInfo: { Upload: -1, Download: 2, Total: '100' } } } }, start)[0].snapshot).toMatchObject({ used: null, total: null });
    expect(() => parseAirportProviders({}, start)).toThrow();
  });

  it('samples with gateway auth, persists across service restart, coalesces requests and returns backend-isolated history without node payloads', async () => {
    db.updateBackend(backendId, { token: 'test-secret' });
    const from = new Date(Date.now() - 3600000).toISOString(), to = new Date(Date.now() + 3600000).toISOString();
    const responses = await Promise.all([app.inject(url('history', backendId, '', from, to)), app.inject(url('history', backendId, '', from, to))]);
    expect(responses.every(response => response.statusCode === 200)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer test-secret' });
    expect(responses[0].json()).toMatchObject({ supported: true, refreshFailed: false, providers: [{ name: 'airport1', snapshots: [{ used: 30, nodes: [] }] }, { name: 'airport2' }] });
    const restored = new AirportUsageService(db);
    expect((await restored.history(db.getBackend(backendId)!, from, to)).providers).toHaveLength(2);
    await restored.stop();
    const other = createTestBackend(db, 'other', 'agent://remote');
    expect((await app.inject(url('history', other, '', from, to))).json()).toMatchObject({ supported: false, providers: [] });
  });

  it('only polls enabled, listening gateways and resumes sampling after listening restarts', async () => {
    fetchMock.mockImplementation(async () => Response.json(payload));
    const disabled = createTestBackend(db, 'disabled');
    db.updateBackend(disabled, { enabled: false });
    db.setBackendListening(backendId, false);
    const sampler = new AirportUsageService(db);
    vi.useFakeTimers();
    try {
      sampler.start();
      await vi.advanceTimersByTimeAsync(300_000);
      expect(fetchMock).not.toHaveBeenCalled();
      db.setBackendListening(backendId, true);
      await vi.advanceTimersByTimeAsync(300_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      await sampler.stop();
      vi.useRealTimers();
    }
  });

  it('reads saved history without contacting a paused gateway or reporting a stale failure', async () => {
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot(start) }]);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect((await app.inject(url('history'))).json().refreshFailed).toBe(true);
    db.setBackendListening(backendId, false);
    const paused = await app.inject(url('history'));
    expect(paused.json()).toMatchObject({ supported: true, refreshFailed: false, providers: [{ name: 'airport1' }] });
    db.setBackendListening(backendId, true);
    await app.inject(url('history'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('ignores a quota response if listening stopped while the request was in flight', async () => {
    const sampler = new AirportUsageService(db);
    const pending = sampler.sample(db.getBackend(backendId)!);
    db.setBackendListening(backendId, false);
    await pending;
    await sampler.stop();
    expect(db.repos.airport.history(backendId, start, '2099-01-01T00:00:00Z')).toEqual([]);
  });

  it('does not warn or retry a request that fails after the gateway is disabled', async () => {
    const warn = vi.spyOn(console, 'warn');
    const sampler = new AirportUsageService(db);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const pending = sampler.sample(db.getBackend(backendId)!);
    db.updateBackend(backendId, { enabled: false });
    await pending;
    const history = await sampler.history(db.getBackend(backendId)!, start, end);
    await sampler.stop();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
    expect(history.refreshFailed).toBe(false);
  });

  it('preserves historical counters with a visible failure flag when the gateway is offline', async () => {
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot(start) }]);
    fetchMock.mockRejectedValue(new Error('offline'));
    const response = await app.inject(url('history'));
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ refreshFailed: true, providers: [{ name: 'airport1', snapshots: [{ used: 10 }] }] });
  });

  it('recovers from a failed sample on retry and does not resurrect a deleted backend after an in-flight request', async () => {
    const sampler = new AirportUsageService(db);
    const backend = db.getBackend(backendId)!;
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await sampler.sample(backend);
    clock.mockReturnValue(now + 6000);
    await sampler.sample(backend);
    expect(db.repos.airport.history(backendId, new Date(now - 60000).toISOString(), new Date(now + 60000).toISOString())).toHaveLength(2);
    clock.mockReturnValue(now + 3600000);
    let resolve!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }));
    const pending = sampler.sample(backend);
    db.deleteBackend(backendId);
    resolve(Response.json(payload));
    await pending;
    expect(db.repos.airport.history(backendId, start, new Date(now + 7200000).toISOString())).toEqual([]);
    await sampler.stop();
  });

  it('groups domain × device traffic by exact exit name, excludes unstable ownership, uses half-open hours and adds device labels', async () => {
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot(start, ['A [1]%', 'changed']) }]);
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot(end) }]);
    const sourceIP = '192.168.1.20';
    db.repos.device.saveProfile(backendId, { sourceIP, displayName: 'Work PC', groupName: 'Alice' });
    const base = { domain: 'video.test', ip: '203.0.113.1', sourceIP, rule: 'Match', rulePayload: '', upload: 10, download: 90 };
    const update = (chain: string, timestamp: string) => ({ ...base, chain, chains: chain.split(' > '), timestampMs: Date.parse(timestamp) });
    db.batchUpdateTrafficStats(backendId, [update('A [1]% > Proxy', '2026-11-10T16:00:00Z'), update('A [1]% > Other', '2026-11-11T14:59:00Z'),
      update('A [1]% > Proxy', '2026-11-11T15:00:00Z'), update('A [1]% suffix > Proxy', '2026-11-11T01:00:00Z'),
      update('changed > Proxy', '2026-11-11T01:00:00Z'), update('DIRECT', '2026-11-11T01:00:00Z')]);
    const other = createTestBackend(db, 'other');
    db.batchUpdateTrafficStats(other, [update('A [1]% > Proxy', '2026-11-11T01:00:00Z')]);
    const response = await app.inject(url('usage'));
    expect(response.statusCode).toBe(200);
    // The window is half-open at hour granularity: [15:00 day1, 15:00 day2). The
    // 15:00 hour of day2 belongs to the *next* segment, so it is not counted here.
    expect(response.json()).toEqual({ start: '2026-11-10T15:00:00.000Z', end: '2026-11-11T15:00:00.000Z', totalBytes: 200, excludedNodes: 1,
      rows: [{ domain: 'video.test', sourceIP, bytes: 200, displayName: 'Work PC', groupName: 'Alice' }] });
  });

  it('never counts the shared boundary hour in two adjacent segments', async () => {
    const day2 = '2026-11-11T15:55:00.000Z', day3 = '2026-11-12T15:55:00.000Z';
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot(start) }]);
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot(day2) }]);
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot(day3) }]);
    const base = { ip: '203.0.113.4', sourceIP: '192.168.1.30', rule: 'Match', rulePayload: '', chain: 'A [1]% > Proxy', chains: ['A [1]% > Proxy'], upload: 10, download: 90 };
    db.batchUpdateTrafficStats(backendId, [
      { ...base, domain: 'first.test', timestampMs: Date.parse('2026-11-10T20:00:00Z') },
      { ...base, domain: 'shared.test', timestampMs: Date.parse('2026-11-11T15:00:00Z') },
      { ...base, domain: 'second.test', timestampMs: Date.parse('2026-11-12T10:00:00Z') },
    ]);
    const first = await app.inject(url('usage', backendId, 'airport1', start, day2));
    const second = await app.inject(url('usage', backendId, 'airport1', day2, day3));
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(first.json().rows.map((row: { domain: string }) => row.domain)).toEqual(['first.test']);
    // The shared hour (day2 15:00) is claimed by the later segment only.
    expect(second.json().rows.map((row: { domain: string }) => row.domain)).toEqual(['second.test', 'shared.test']);
    expect(first.json().totalBytes + second.json().totalBytes).toBe(300);
  });

  it('keeps the drilldown usable after the newest hour is resampled', async () => {
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot(start) }]);
    const sourceIP = '192.168.1.21';
    db.batchUpdateTrafficStats(backendId, [{ domain: 'news.test', ip: '203.0.113.9', sourceIP, rule: 'Match', rulePayload: '', chain: 'A [1]% > Proxy',
      chains: ['A [1]% > Proxy'], upload: 10, download: 40, timestampMs: Date.parse('2026-11-10T16:00:00Z') }]);
    // Same hour, later sample: the row is overwritten and observed_at moves on.
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot('2026-11-10T15:59:00.000Z') }]);
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot(end) }]);
    const response = await app.inject(url('usage', backendId, 'airport1', start, end));
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ totalBytes: 50, rows: [{ domain: 'news.test', bytes: 50 }] });
  });

  it('reports a sub-hour selection as its whole hour bucket without demanding the next snapshot', async () => {
    // Only the 15:00 hour was ever sampled: asking for 15:56–15:59 must not require
    // an out-of-range 16:00 snapshot (that used to be a 400).
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot('2026-11-10T15:55:00.000Z') }]);
    db.batchUpdateTrafficStats(backendId, [{ domain: 'sub.test', ip: '203.0.113.11', sourceIP: '', rule: 'Match', rulePayload: '', chain: 'A [1]% > Proxy',
      chains: ['A [1]% > Proxy'], upload: 10, download: 90, timestampMs: Date.parse('2026-11-10T15:57:00Z') }]);
    const response = await app.inject(url('usage', backendId, 'airport1', '2026-11-10T15:56:00.000Z', '2026-11-10T15:59:00.000Z'));
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      start: '2026-11-10T15:00:00.000Z', end: '2026-11-10T16:00:00.000Z', totalBytes: 100,
      rows: [{ domain: 'sub.test', bytes: 100 }],
    });
  });

  it('keeps the full total when the domain-device ranking exceeds 50 rows', () => {
    db.batchUpdateTrafficStats(backendId, Array.from({ length: 60 }, (_, index) => ({
      domain: `domain-${index}.test`, ip: '', sourceIP: '', rule: 'Match', rulePayload: '', chain: 'A', chains: ['A'],
      upload: 1, download: 9, timestampMs: Date.parse(start),
    })));
    const rows = db.repos.airport.usage(backendId, ['A'], '2026-11-10T00:00:00.000Z', '2026-11-11T00:00:00.000Z');
    expect(rows).toHaveLength(50); expect(rows[0].totalBytes).toBe(600);
  });

  it('validates ranges and backend selection and refuses invented snapshot endpoints or showcase access', async () => {
    expect((await app.inject('/api/stats/airports/history')).statusCode).toBe(400);
    expect((await app.inject(url('history', 9999))).statusCode).toBe(404);
    expect((await app.inject(url('history', backendId, '', end, start))).statusCode).toBe(400);
    expect((await app.inject(url('history', backendId, '', '2026-01-01T00:00:00Z', end))).statusCode).toBe(400);
    expect((await app.inject(url('usage'))).statusCode).toBe(400);
    vi.stubEnv('SHOWCASE_SITE_MODE', 'true');
    expect((await app.inject(url('history'))).statusCode).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retains one latest snapshot per UTC hour and removes metadata through retention and backend deletion', () => {
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot(start) }]);
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: { ...snapshot('2026-11-10T15:59:00.000Z'), used: 20 } }]);
    expect(db.repos.airport.history(backendId, start, end)).toMatchObject([{ used: 20 }]);
    db.repos.config.deleteOldHourlyStats('2026-11-11T00:00:00');
    expect(db.repos.airport.history(backendId, start, end)).toEqual([]);
    db.repos.airport.save(backendId, [{ name: 'airport1', snapshot: snapshot(end) }]);
    db.deleteBackend(backendId);
    expect(db.repos.airport.history(backendId, start, end)).toEqual([]);
  });

  it('routes attribution to ClickHouse while keeping device metadata in SQLite', async () => {
    db.repos.device.saveProfile(backendId, { sourceIP: '192.168.1.20', displayName: 'Work PC', groupName: 'Alice' });
    Object.assign(app.statsService, { clickHouseReader: { shouldUseForRange: () => true,
      getAirportUsage: async () => [{ domain: 'ch.test', sourceIP: '192.168.1.20', bytes: 99, totalBytes: 200 }] } });
    expect(await app.statsService.getAirportUsageWithRouting(backendId, ['A'], start, end)).toEqual({ totalBytes: 200,
      rows: [{ domain: 'ch.test', sourceIP: '192.168.1.20', bytes: 99, displayName: 'Work PC', groupName: 'Alice' }] });
  });
});
