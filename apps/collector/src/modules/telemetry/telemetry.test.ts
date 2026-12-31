import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { TelemetryReport, TelemetrySample } from '@neko-master/shared';
import { createTestDatabase } from '../../__tests__/helpers.js';
import { createApp } from '../app/app.js';
import type { StatsDatabase } from '../db/db.js';
import { realtimeStore } from '../realtime/realtime.store.js';
import { getWanTotals, TelemetryService, telemetrySeries } from './telemetry.service.js';
import { startSync } from './telemetry.clickhouse.js';
import { measure } from './measurements.js';

const admin = 'admin123';
const t = Date.parse('2026-12-31T02:00:00Z');
const iso = (ms: number) => new Date(t + ms).toISOString();
const sample = (seq: number, ms: number, n = seq): TelemetrySample => ({
  seq, observedAt: iso(ms), monotonicMs: ms, cpuBusyPct: seq * 10,
  memoryAvailableBytes: '256', memoryTotalBytes: '1024', temperatureC: null,
  interfaces: [{ name: 'pppoe-wan', ifIndex: 6, rxBytes: String(9007199254740993n + BigInt(n)), txBytes: String(n * 10) }],
});
const headers = (token = admin) => ({ authorization: 'Bearer ' + token });

describe('telemetry / direct Honk', () => {
  let db: StatsDatabase, cleanup: () => void, id: number, app: FastifyInstance;
  let token: string, body: TelemetryReport;
  beforeEach(async () => {
    vi.stubEnv('MIN_AGENT_PROTOCOL_VERSION', '1');
    vi.stubEnv('CH_ONLY_MODE', '0');
    vi.stubEnv('STATS_QUERY_SOURCE', 'sqlite');
    vi.stubEnv('CH_STRICT_STATS', '0');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(t);
    ({ db, cleanup } = createTestDatabase());
    id = db.createBackend({ name: 'direct', type: 'honk', url: 'http://127.0.0.1:9090', token: 'gateway-secret' });
    app = await createApp({ db, port: 0, realtimeStore, autoListen: false });
    await app.authService.enableAuth(admin);
    const auth = await app.inject({ method: 'POST', url: '/api/telemetry/bindings', headers: headers(),
      payload: { backendId: id, agentId: 'a', interfaces: [{ name: 'pppoe-wan', uploadBps: 10 }], location: 'router', targets: ['test'] } });
    expect(auth.statusCode, auth.body).toBe(200);
    token = auth.json().token;
    body = { backendId: id, agentId: 'a', bindingRevision: auth.json().binding.bindingRevision,
      requestId: 'batch', protocolVersion: 2, bootId: 'boot', sessionId: 'session',
      samples: [sample(1, 0), sample(2, 5000), sample(3, 15000)] };
    vi.setSystemTime(t + 65000);
  });
  afterEach(async () => {
    await app?.close();
    cleanup();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const send = (payload = body, credential = token, url = '/api/telemetry/report') =>
    app.inject({ method: 'POST', url, headers: headers(credential), payload });

  it('keeps traffic unchanged, retries idempotent, aggregates weighted gauges once and accounts by end minute', async () => {
    const result = await send();
    expect(result.statusCode, result.body).toBe(200);
    expect((await send()).json().duplicate).toBe(true);
    expect(db.getBackend(id)?.token).toBe('gateway-secret');
    expect(db.getAgentHeartbeat(id)).toBeFalsy();
    expect(db.getDomainStats(id, 10)).toEqual([]);
    const series = await telemetrySeries(db, id, iso(0), iso(60000));
    expect(series.points[0].samples).toBe(3);
    expect(series.points[0].gauges.cpu.average).toBeCloseTo(26.6667);
    expect(series.points[0].gauges.temperature.current).toBeNull();
    expect(series.points[0].interfaces[0]).toMatchObject({ download: 2, upload: 20, peakUploadRate: 2, minutes: 1 });
    expect((await getWanTotals(db, id, iso(0), iso(60000)))).toMatchObject({ download: 2, upload: 20, state: 'partial' });
    expect((await send({ ...body, requestId: 'later', samples: [sample(4, 35000), sample(5, 60000)] })).statusCode).toBe(200);
    vi.setSystemTime(t + 120000);
    expect((await getWanTotals(db, id, iso(60000), iso(120000))).upload).toBe(10);
    expect((await getWanTotals(db, id, iso(0), iso(60000))).upload).toBe(30);
  });

  it('atomically rejects unauthorized interfaces, probes and old packets, rejects old sessions after reboot', async () => {
    const invalid = sample(4, 20000);
    invalid.interfaces[0].name = 'eth0';
    expect((await send({ ...body, samples: [...body.samples, invalid] })).statusCode).toBe(403);
    const probe = { targetId: 'blocked', runId: 'run', observedAt: iso(5000), result: 'ok' as const, totalMs: 15 };
    expect((await send({ ...body, probes: [probe] })).statusCode).toBe(403);
    expect(db.repos.telemetry.state(id)).toBeNull();
    expect(db.repos.telemetry.pending()).toHaveLength(0);
    expect((await send({ ...body, probes: [{ ...probe, targetId: 'test' }] })).statusCode).toBe(200);
    expect(db.repos.quality.latest(id, 'agent.a', 'test', '1')).toBeTruthy();
    expect((await send({ ...body, requestId: 'old' })).statusCode).toBe(409);
    expect((await send({ ...body, sessionId: 'new', bootId: 'b', samples: [sample(1, 50000)] })).statusCode).toBe(200);
    expect(db.repos.telemetry.state(id)?.point.interfaces[0].download).toBeNull();
    expect((await send({ ...body, samples: [sample(6, 60000)] })).statusCode).toBe(409);
  });

  it('requires scoped authentication, rejects over-limit reports and blocks showcase', async () => {
    expect((await send(body, admin)).statusCode).toBe(401);
    expect((await send({ ...body, backendId: id + 1 })).statusCode).toBe(401);
    expect((await send({ ...body, protocolVersion: 1 })).statusCode).toBe(426);
    expect((await send({ ...body, samples: Array(33).fill(sample(1, 0)) })).statusCode).toBe(400);
    expect((await send(body, token, '/api/agent/report')).statusCode).toBe(400);
    expect((await send(body, token, '/api/telemetry/report?spoof=1')).statusCode).toBe(401);
    const url = '/api/telemetry/bindings?backendId=' + id;
    expect((await app.inject({ url, headers: headers(token) })).statusCode).toBe(401);
    const response = await app.inject({ url, cookies: { 'neko-session': admin } });
    expect(response.body).not.toContain(token);
    expect(response.json().binding.agentId).toBe('a');
    vi.stubEnv('SHOWCASE_SITE_MODE', 'true');
    expect((await send()).statusCode).toBe(403);
    vi.stubEnv('SHOWCASE_SITE_MODE', 'false');
    app.authService.disableAuth();
    expect((await app.inject({ url })).statusCode).toBe(403);
  });

  it('prevents old or missing protocol bypass on all four traffic endpoints', async () => {
    const backendId = db.createBackend({ name: 'agent', url: 'agent://a', token: 'agent-secret', type: 'clash' });
    for (const route of ['config', 'policy-state', 'report', 'heartbeat']) {
      const url = '/api/agent/' + route;
      const res = await app.inject({ url, method: 'POST', headers: headers('agent-secret'), payload: { backendId, agentId: 'a' } });
      expect(res.statusCode, res.body).toBe(426);
      expect(res.json().minProtocolVersion).toBe(2);
    }
  });

  it('separates minute and hourly retention, invalidates in-flight reports on clear and revoke', async () => {
    await send();
    db.deleteOldMinuteStats(iso(60000));
    expect(db.repos.telemetry.pending().map(r => r.seconds)).toEqual([3600]);
    vi.setSystemTime(t + 48 * 3600000);
    expect((await getWanTotals(db, id, iso(0), iso(3600000))).upload).toBe(20);
    db.deleteOldHourlyStats(iso(3600000).slice(0, 19));
    expect(db.repos.telemetry.pending()).toHaveLength(0);
    db.cleanupOldData(id, 0);
    expect((await send()).json()).toMatchObject({ code: 'revision_changed', bindingRevision: body.bindingRevision + 1 });
    expect(db.repos.telemetry.state(id)).toBeNull();
    db.cleanupOldData(null, 0);
    db.deleteBackendData(id);
    expect(db.repos.telemetry.binding(id)?.binding.bindingRevision).toBe(body.bindingRevision + 3);
    db.repos.telemetry.revoke(id);
    expect((await send()).statusCode).toBe(401);
    db.deleteBackend(id);
    expect(db.repos.telemetry.binding(id)).toBeNull();
  });

  it('marks gaps, supports multiple independent interfaces and never bridges a pause', async () => {
    const config = db.repos.telemetry.binding(id)!.binding;
    config.interfaces.push({ name: 'wan2' });
    const before = sample(1, 0, 100), next = sample(2, 5000);
    expect(measure(config, next, before).interfaces.map(i => i.gaps)).toEqual([['reset'], ['unavailable']]);
    next.interfaces[0].ifIndex++;
    expect(measure(config, next, before).interfaces[0].gaps).toEqual(['interface']);
    expect(measure(config, sample(2, 50000), before).interfaces[0].gaps).toEqual(['timeout']);
    expect(measure(config, { ...next, monotonicMs: 1 }, before).interfaces[0].gaps).toEqual(['clock']);
    await send();
    db.setBackendListening(id, false);
    expect((await send()).json().code).toBe('paused');
    db.setBackendListening(id, true);
    expect((await send()).json().code).toBe('expired');
    expect(new TelemetryService(db).latest(id).point).toBeNull();
  });

  it('distinguishes observed zero, missing minutes, out-of-range counters and an invalid interface filter', async () => {
    const unsafe = { ...sample(1, 0), interfaces: [{ name: 'pppoe-wan', ifIndex: 6, rxBytes: 123, txBytes: '0' }] };
    expect((await send({ ...body, samples: [unsafe as unknown as TelemetrySample] })).statusCode).toBe(400);
    const huge = sample(1, 0);
    huge.interfaces[0].rxBytes = '18446744073709551616';
    expect((await send({ ...body, samples: [huge] })).statusCode).toBe(400);
    const zeros = [sample(1, 0, 0), sample(2, 5000, 0)];
    expect((await send({ ...body, samples: zeros })).statusCode).toBe(200);
    expect((await getWanTotals(db, id, iso(0), iso(60000))).download).toBe(0);
    expect((await getWanTotals(db, id, iso(-60000), iso(0))).download).toBeNull();
    const url = '/api/telemetry/latest?backendId=' + id + '&interface=';
    expect((await app.inject({ url: url + 'wan2', headers: headers() })).statusCode).toBe(404);
    const latest = await app.inject({ url: url + 'pppoe-wan', headers: headers() });
    expect(latest.json().point.interfaces[0].uploadRate).toBe(0);
  });

  it('skips multi-WAN reconciliation and reports new baselines after a clear', async () => {
    const r = db.repos.telemetry;
    r.revoke(id);
    const second = new TelemetryService(db).bind({
      backendId: id, agentId: 'a', location: 'router', targets: [], interfaces: [{ name: 'pppoe-wan' }, { name: 'wan2' }],
    });
    expect((await send()).statusCode).toBe(401);
    const samples = [sample(1, 65000), sample(2, 70000)];
    for (const s of samples) s.interfaces.push({ ...s.interfaces[0], name: 'wan2', ifIndex: 9 });
    const request = { ...body, bindingRevision: second.binding.bindingRevision, samples };
    vi.setSystemTime(t + 120000);
    expect((await send(request, second.token)).statusCode).toBe(200);
    expect((await getWanTotals(db, id, iso(60000), iso(120000))).reasons).toContain('multiple_interfaces');
    expect((await telemetrySeries(db, id, iso(60000), iso(120000), 'wan2')).points[0].interfaces).toHaveLength(1);
    db.cleanupOldData(null, 0);
    const revision = (await send(request, second.token)).json().bindingRevision;
    expect((await send({ ...request, bindingRevision: revision, samples: [sample(3, 120000)] }, second.token)).statusCode).toBe(200);
    expect(r.state(id)?.point.interfaces[0].download).toBeNull();
    db.deleteBackend(id);
    expect(r.binding(id)).toBeNull();
    expect(r.pending()).toEqual([]);
  });

  it('retries failed projections, protects pending updates and performs versioned purges', async () => {
    await send();
    const r = db.repos.telemetry;
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: URL | string) => {
      const query = new URL(url).searchParams.get('query')!;
      calls.push(query);
      if (query.startsWith('INSERT')) {
        if (calls.length === 2) return new Response('', { status: 503 });
        if (calls.length === 4) await send({ ...body, requestId: 'new', samples: [sample(4, 20000)] });
      }
      return new Response('');
    });
    await startSync(r)();
    expect(r.pending()).toHaveLength(2);
    await startSync(r)();
    expect(r.pending()).toHaveLength(2);
    await startSync(r)();
    expect(r.pending()).toHaveLength(0);
    db.deleteBackendData(id);
    await startSync(r)();
    await startSync(r)();
    expect(calls.filter(s => s.startsWith('ALTER TABLE'))).toHaveLength(2);
    expect(r.purge()).toBeUndefined();
  });

  it('never returns zeros for incomplete strict projections, rechecks identity after clears', async () => {
    await send();
    vi.stubEnv('CH_ENABLED', '1'); vi.stubEnv('CH_WRITE_ENABLED', '1'); vi.stubEnv('STATS_QUERY_SOURCE', 'clickhouse');
    const pending = db.repos.telemetry.pending();
    const response = () => new Response(pending.map(r => JSON.stringify({ ...r, latest: r.version })).join('\n'));
    vi.stubGlobal('fetch', async () => new Response(''));
    expect((await telemetrySeries(db, id, iso(0), iso(60000))).source).toBe('fallback');
    vi.stubEnv('CH_STRICT_STATS', '1');
    await expect(telemetrySeries(db, id, iso(0), iso(60000))).rejects.toThrow();
    vi.stubGlobal('fetch', async () => response());
    expect((await telemetrySeries(db, id, iso(0), iso(60000))).source).toBe('clickhouse');
    vi.stubGlobal('fetch', async () => { db.deleteBackendData(id); return response(); });
    expect((await telemetrySeries(db, id, iso(0), iso(60000))).points).toHaveLength(0);
  });
});
