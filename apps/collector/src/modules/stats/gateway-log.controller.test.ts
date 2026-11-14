import type { FastifyInstance } from 'fastify';
import type { GatewayLogEntry } from '@neko-master/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestBackend, createTestDatabase } from '../../__tests__/helpers.js';
import type { StatsDatabase } from '../db/db.js';
import { createApp } from '../app/app.js';
import { RealtimeStore } from '../realtime/realtime.store.js';

const start = '2026-11-09T00:00:00.000Z';
const end = '2026-11-13T00:00:00.000Z';

const entry = (over: Partial<GatewayLogEntry>): GatewayLogEntry => ({
  ts: '2026-11-10T00:00:00.000Z',
  level: 'warning',
  groupName: '🧠 OpenAI/Codex',
  matchRule: 'DomainSuffix/chatgpt.com',
  deviceIp: '192.168.1.195',
  target: 'ws.chatgpt.com:443',
  errorKind: 'timeout',
  errorOwner: 'node',
  message: 'dial 🧠 OpenAI/Codex (match DomainSuffix/chatgpt.com) i/o timeout',
  ...over,
});

describe('gateway log API', () => {
  let db: StatsDatabase;
  let cleanup: () => void;
  let app: FastifyInstance;
  let backendId: number;

  const url = (path: string, params: Record<string, string> = {}) =>
    `/api/stats/logs${path}?${new URLSearchParams({ backendId: String(backendId), start, end, ...params })}`;

  beforeEach(async () => {
    ({ db, cleanup } = createTestDatabase());
    backendId = createTestBackend(db);
    db.repos.gatewayLog.insertMany(backendId, [
      entry({}),
      entry({
        ts: '2026-11-11T00:00:00.000Z',
        groupName: 'Node B',
        errorKind: 'refused',
        errorOwner: 'unknown',
        message: "connection refused for 100%' users",
      }),
      entry({
        ts: '2026-11-12T00:00:00.000Z',
        groupName: null,
        errorKind: 'dns',
        errorOwner: 'dns',
        deviceIp: null,
        message: 'lookup example.com: no such host',
      }),
      // Outside the queried window.
      entry({ ts: '2026-12-01T00:00:00.000Z', groupName: 'Later' }),
    ]);
    app = await createApp({ port: 0, db, realtimeStore: new RealtimeStore(), autoListen: false });
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    cleanup();
  });

  it('filters by range, orders desc and aggregates the summary in SQL', async () => {
    const response = await app.inject({ method: 'GET', url: url('') });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.total).toBe(3);
    expect(body.entries.map((row: GatewayLogEntry) => row.ts)).toEqual([
      '2026-11-12T00:00:00.000Z',
      '2026-11-11T00:00:00.000Z',
      '2026-11-10T00:00:00.000Z',
    ]);
    expect(body.summary.byGroup).toEqual([
      { name: 'Node B', count: 1 },
      { name: '🧠 OpenAI/Codex', count: 1 },
    ]);
    expect(body.summary.byKind.map((row: { kind: string; count: number }) => row.kind).sort()).toEqual(['dns', 'refused', 'timeout']);
    expect(body.summary.first).toBe('2026-11-10T00:00:00.000Z');
    expect(body.summary.last).toBe('2026-11-12T00:00:00.000Z');
  });

  it('applies limit/offset and binds q without breaking on % or quotes', async () => {
    const paged = await app.inject({ method: 'GET', url: url('', { limit: '1', offset: '1' }) });
    expect(paged.statusCode).toBe(200);
    expect(paged.json().total).toBe(3);
    expect(paged.json().entries).toHaveLength(1);
    expect(paged.json().entries[0].groupName).toBe('Node B');

    const quoted = await app.inject({ method: 'GET', url: url('', { q: "100%'" }) });
    expect(quoted.statusCode).toBe(200);
    expect(quoted.json().total).toBe(1);
    expect(quoted.json().entries[0].errorKind).toBe('refused');

    const exact = await app.inject({ method: 'GET', url: url('', { group: 'Node B', level: 'warning', kind: 'refused' }) });
    expect(exact.json().total).toBe(1);
  });

  it('rejects invalid ranges and unknown backends', async () => {
    const tooLong = new Date(Date.parse(start) + 32 * 86400000).toISOString();
    const long = await app.inject({ method: 'GET', url: url('', { end: tooLong }) });
    expect(long.statusCode).toBe(400);
    expect(long.json().error).toContain('at most 31 days');

    const reversed = await app.inject({ method: 'GET', url: url('', { start: end, end: start }) });
    expect(reversed.statusCode).toBe(400);

    const missing = await app.inject({ method: 'GET', url: `/api/stats/logs?start=${start}&end=${end}` });
    expect(missing.statusCode).toBe(400);

    const unknown = await app.inject({ method: 'GET', url: url('', { backendId: '999' }) });
    expect(unknown.statusCode).toBe(404);

    // An unbounded offset reaches SQLite as SQLITE_MISMATCH (HTTP 500) instead of a page.
    const hugeOffset = await app.inject({ method: 'GET', url: url('', { offset: '9223372036854775808' }) });
    expect(hugeOffset.statusCode).toBe(400);
    const maxOffset = await app.inject({ method: 'GET', url: url('', { offset: '1000001' }) });
    expect(maxOffset.statusCode).toBe(400);
  });

  it('is forbidden in showcase mode', async () => {
    vi.stubEnv('SHOWCASE_SITE_MODE', 'true');
    const response = await app.inject({ method: 'GET', url: url('') });
    expect(response.statusCode).toBe(403);
  });

  it('exports markdown and json with truncation metadata', async () => {
    const md = await app.inject({ method: 'GET', url: url('/export', { format: 'md' }) });
    expect(md.statusCode).toBe(200);
    expect(md.headers['content-type']).toContain('text/markdown');
    expect(md.headers['content-disposition']).toBe('attachment; filename="openclash-logs-20261109-0000-20261113-0000.md"');
    expect(md.headers['cache-control']).toBe('no-store');
    expect(md.body).toContain('# OpenClash 错误日志报告');
    expect(md.body).toContain('## 按代理组失败次数');
    expect(md.body).toContain('| Node B | 1 |');
    expect(md.body).toContain('## 按责任方（启发式）');
    expect(md.body).toContain('## 口径说明');
    expect(md.body).toContain('```');
    // The raw payload (node host, nested error chain) must survive the export — the
    // parsed columns alone cannot say which node died.
    expect(md.body).toContain('dial 🧠 OpenAI/Codex (match DomainSuffix/chatgpt.com) i/o timeout');

    const json = await app.inject({ method: 'GET', url: url('/export', { format: 'json', limit: '1' }) });
    expect(json.statusCode).toBe(200);
    expect(json.headers['content-type']).toContain('application/json');
    expect(json.headers['content-disposition']).toContain('.json"');
    const report = JSON.parse(json.body);
    expect(report.total).toBe(3);
    expect(report.entries).toHaveLength(1);
    expect(report.truncated).toBe(true);
    expect(report.backend).toEqual({ id: backendId, name: 'test-backend' });
    expect(report.range).toEqual({ start, end });

    const badOffset = await app.inject({ method: 'GET', url: url('/export', { format: 'json', offset: '1' }) });
    expect(badOffset.statusCode).toBe(400);
  });
});
