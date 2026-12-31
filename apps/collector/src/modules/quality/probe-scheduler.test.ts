import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProbeObservation } from '@neko-master/shared';
import { createTestBackend, createTestDatabase } from '../../__tests__/helpers.js';
import { AuthService } from '../auth/auth.service.js';
import { allowedTargets, emptySample, httpResult, isPublicAddress } from './probe-runner.js';
import { ProbeScheduler } from './probe-scheduler.js';
import { qualityController } from './quality.controller.js';

let ctx: ReturnType<typeof createTestDatabase>;
let backendId: number;
const entry = (id: number, backend = backendId) =>
  ({ id: 'docs' + id, backendId: backend, label: 'Docs', url: 'https://docs' + id + '.example.org/' });
beforeEach(() => {
  ctx = createTestDatabase();
  backendId = createTestBackend(ctx.db);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); ctx.cleanup(); });

it('fails closed on destinations and separates restrictions from connectivity errors', () => {
  for (const url of ['http://127.0.0.1','https://user:pass@example.com','https://example.com/?token=x',
    'http://foo.example.com:9090','file:///test','https://[::1]/']) {
    expect(allowedTargets(JSON.stringify([{ ...entry(1), url }]))).toHaveLength(0);
  }
  for (const ip of ['127.0.0.1','169.254.169.254','192.168.1.1','::1','0.0.0.0','100.64.0.1']) expect(isPublicAddress(ip)).toBe(false);
  expect(allowedTargets(JSON.stringify([{ ...entry(1), url: 'dns://docs.example.org' }]))[0].defaults.kind).toBe('dns');
  expect(httpResult(403, 403)).toBe('restricted');
  expect(httpResult(301, 200)).toBe('unexpected_http');
  expect(httpResult(204, 204)).toBe('ok');
});

it('limits 20 concurrent attempts to two per backend and six total, drops stale work on pause, clear and shutdown', async () => {
  const ids = [backendId, ...Array.from({ length: 3 }, (_, i) => createTestBackend(ctx.db, 'b' + i))];
  const allow = allowedTargets(JSON.stringify(Array.from({ length: 20 }, (_, i) => entry(i, ids[i % 4]))));
  const signals: AbortSignal[] = [];
  const scheduler = new ProbeScheduler(ctx.db, allow, () => true, (_url, config, id, scheduled, signal) =>
    new Promise<ProbeObservation>(resolve => {
      signals.push(signal);
      signal.addEventListener('abort', () => resolve(emptySample(config, id, scheduled)), { once: true });
    }));
  for (const e of allow) scheduler.configure(e, { ...e.defaults, enabled: true });
  const accepted = allow.filter(e => scheduler.manual(e));
  expect(accepted).toHaveLength(6);
  for (const id of ids) expect(accepted.filter(e => e.defaults.backendId === id).length).toBeLessThanOrEqual(2);
  expect(scheduler.manual(accepted[0])).toBeUndefined();
  ctx.db.setBackendListening(ids[0], false);
  ctx.db.cleanupOldData(ids[1], 0);
  expect(signals.filter(s => s.aborted).length).toBeGreaterThanOrEqual(2);
  const current = scheduler.targets(ids[2])[0];
  scheduler.configure(accepted[2], { ...current, enabled: false });
  expect(signals[2].aborted).toBe(true);
  await scheduler.close();
  expect(signals.every(s => s.aborted)).toBe(true);
  expect(ctx.db.repos.quality.pending(10)).toHaveLength(0);
});

it('stays disabled until configured and records missed checks during backoff', async () => {
  vi.useFakeTimers();
  const allow = allowedTargets(JSON.stringify([entry(0)]));
  const scheduler = new ProbeScheduler(ctx.db, allow, () => true, async (_url, config, id, scheduled) =>
    ({ ...emptySample(config, id, scheduled), result: 'timeout' }));
  scheduler.tick();
  expect(scheduler.manual(allow[0])).toBeUndefined();
  const target = scheduler.configure(allow[0], { ...allow[0].defaults, enabled: true })!;
  for (let i = 0; i < 4; i++) {
    scheduler.tick();
    await vi.advanceTimersByTimeAsync(60_000);
  }
  expect(ctx.db.repos.quality.latest(backendId, target.pathId, target.targetId, target.revision)?.result).toBe('skipped');
  expect(ctx.db.repos.quality.events(backendId, 0, Date.now()).active).toBe(1);
  await scheduler.close();
});

it('requires configured admin auth for changes, keeps history offline, checks ownership and blocks showcase', async () => {
  vi.stubEnv('FLOWLENS_QUALITY_TARGETS', JSON.stringify([entry(1)]));
  const app = Fastify();
  const auth = new AuthService(ctx.db);
  app.decorate('db', ctx.db);
  app.decorate('authService', auth);
  await app.register(cookie);
  await app.register(qualityController, { prefix: '/api/quality', sampleInBackground: false });
  try {
    const url = '/api/quality/targets?backendId=' + backendId;
    expect((await app.inject({ url })).statusCode).toBe(403);
    await auth.enableAuth('example123');
    expect((await app.inject({ url })).statusCode).toBe(401);
    const headers = { authorization: 'Bearer example123' };
    const response = await app.inject({ url, headers });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain('example.org');
    const payload = { targetId: 'docs1', pathId: 'collector.reference', revision: 'disabled', enabled: true,
      expected: 200, intervalSeconds: 60, latencyFloorMs: 500 };
    expect((await app.inject({ method: 'PUT', url, headers, payload: { ...payload, url: 'file:///a' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url, cookies: { 'neko-session': 'example123' }, payload })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url, headers, payload })).statusCode).toBe(409);
    const range = '&start=2026-12-31T00:00:00Z&end=2027-01-01T00:00:00Z';
    expect((await app.inject({ url: url.replace('targets', 'summary') + range, headers })).json().groups).toEqual([]);
    expect((await app.inject({ url: url.replace('targets', 'events'), headers })).statusCode).toBe(400);
    const other = createTestBackend(ctx.db, 'other');
    const event = ctx.db.repos.quality.observe({ backendId, subjectKey: 'web', pathId: 'wan', at: Date.now(),
      ruleId: 'upload', verdict: 'bad' })!.event!;
    const ack = '/api/quality/events/' + event.id + '/ack?backendId=';
    expect((await app.inject({ method: 'POST', url: ack + other, headers, payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: ack + backendId, headers, payload: {} })).json().acknowledgedAt).toBeTruthy();
    vi.stubEnv('SHOWCASE_SITE_MODE', 'true');
    expect((await app.inject({ url, headers })).statusCode).toBe(403);
    expect((await app.inject({ url: url.replace('targets', 'events') + range, headers })).statusCode).toBe(403);
  } finally { await app.close(); }
});
