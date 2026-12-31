import { createServer, request as localRequest, type RequestOptions, type IncomingMessage } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import Fastify from 'fastify';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createTestBackend, createTestDatabase } from '../../__tests__/helpers.js';
import { AuthService } from '../auth/auth.service.js';
import { qualityController } from './quality.controller.js';
import { allowedTargets, runProbe } from './probe-runner.js';

const fixture = vi.hoisted(() => ({ port: 0, addresses: ['8.8.8.8'], calls: 0 }));
vi.mock('node:dns/promises', () => ({
  Resolver: class {
    async resolve4(host: string) {
      if (host === 'missing.example.org') throw new Error('not found');
      return fixture.addresses;
    }
    cancel() {}
  },
}));
// The test adapter always connects to the loopback fixture, even for a public DNS answer.
vi.mock('node:https', () => ({
  request(url: URL, options: RequestOptions, reply: (response: IncomingMessage) => void) {
    fixture.calls++;
    return localRequest({ ...options, hostname: '127.0.0.1', port: fixture.port, path: url.pathname }, reply);
  },
}));

const server = createServer((req, res) => {
  if (req.url === '/hang') return;
  if (req.url === '/redirect') res.writeHead(302, { location: '/other' });
  else if (req.url === '/restricted') res.writeHead(403);
  else res.writeHead(204);
  res.flushHeaders();
  if (req.url !== '/restricted') res.end();
});
beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  fixture.port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await once(server, 'close');
});

const probe = (url: string, signal = new AbortController().signal) => {
  const [target] = allowedTargets(JSON.stringify([{ id: 'local', backendId: 1, label: 'Fixture', url }]));
  return runProbe(target.url, { ...target.defaults, expected: 204 }, 'test', Date.now(), signal);
};

it('uses no HTTP connection for DNS-only or unsafe answers', async () => {
  const before = fixture.calls;
  expect((await probe('dns://docs.example.org')).result).toBe('ok');
  expect((await probe('https://missing.example.org')).result).toBe('dns_error');
  fixture.addresses.push('127.0.0.1');
  expect((await probe('https://docs.example.org')).result).toBe('dns_error');
  fixture.addresses.pop();
  expect(fixture.calls).toBe(before);
});

it('stops at response headers, does not follow redirects, and cancels stalled requests', async () => {
  const before = fixture.calls;
  expect((await probe('https://docs.example.org/test')).result).toBe('ok');
  expect((await probe('https://docs.example.org/restricted')).result).toBe('restricted');
  expect((await probe('https://docs.example.org/redirect')).result).toBe('unexpected_http');
  expect((await probe('https://docs.example.org/hang', AbortSignal.timeout(50))).result).toBe('timeout');
  expect(fixture.calls - before).toBe(4);
});

it('runs an approved manual check once and exposes its version in summary and series without probing on GET', async () => {
  const before = fixture.calls;
  const { db, cleanup } = createTestDatabase();
  const backendId = createTestBackend(db);
  const app = Fastify();
  try {
    const auth = new AuthService(db);
    await auth.enableAuth('example123');
    vi.stubEnv('FLOWLENS_QUALITY_TARGETS', JSON.stringify([{ id: 'test', backendId, label: 'Test', url: 'https://docs.example.org/test' }]));
    vi.stubEnv('STATS_QUERY_SOURCE', 'sqlite');
    vi.stubEnv('CH_ONLY_MODE', '0');
    app.decorate('db', db);
    app.decorate('authService', auth);
    await app.register(qualityController, { prefix: '/api/quality', sampleInBackground: false });
    const headers = { authorization: 'Bearer example123' };
    const prefix = '/api/quality/';
    const params = '?backendId=' + backendId;
    const payload = { pathId: 'collector.reference', targetId: 'test' };
    const config = await app.inject({ url: prefix + 'targets' + params, headers, method: 'PUT',
      payload: { ...payload, revision: 'disabled', enabled: true, expected: 204, intervalSeconds: 60, latencyFloorMs: 500 } });
    const { revision } = config.json();
    const run = () => app.inject({ url: prefix + 'check' + params, headers, method: 'POST', payload });
    const check = await run();
    expect(check.statusCode).toBe(202);
    expect((await run()).statusCode).toBe(429);
    await vi.waitFor(() => expect(db.repos.quality.latest(backendId, payload.pathId, payload.targetId, revision)?.result).toBe('ok'));
    const range = params + '&start=' + new Date(Date.now() - 7 * 86_400_000).toISOString() + '&end=' + new Date(Date.now() + 1000).toISOString();
    const summary = await app.inject({ url: prefix + 'summary' + range, headers });
    expect(summary.json().groups[0].last).toMatchObject({ revision, runId: check.json().runId, statusCode: 204 });
    const series = await app.inject({ url: prefix + 'series' + range + '&pathId=collector.reference&targetId=test&bucketSeconds=3600', headers });
    expect(series.json().points[0].metrics.availability).toBe(1);
    expect(fixture.calls - before).toBe(1);
  } finally {
    await app.close();
    vi.unstubAllEnvs();
    cleanup();
  }
});
