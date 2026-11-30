import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';
import { createTestBackend, createTestDatabase } from '../../__tests__/helpers.js';
import type { StatsDatabase } from '../db/db.js';
import {
  GATEWAY_LOG_MAX_MESSAGE_LENGTH,
  GatewayLogCollector,
  parseGatewayLogLine,
} from './gateway-log.collector.js';

const TOKEN = 'secret-' + 'token';
const REAL_LINE =
  'time="2026-11-14T09:56:46Z" level=warning msg="[TCP] dial 🧠 OpenAI/Codex (match DomainSuffix/chatgpt.com) 192.168.1.195:51430 --> ws.chatgpt.com:443 error: cs2b.yiyonex.com:34591 connect error: dial tcp 183.61.173.114:34591: i/o timeout"';

describe('parseGatewayLogLine', () => {
  it('extracts every field from a real OpenClash warning line', () => {
    expect(parseGatewayLogLine(REAL_LINE)).toEqual({
      ts: '2026-11-14T09:56:46.000Z',
      level: 'warning',
      groupName: '🧠 OpenAI/Codex',
      matchRule: 'DomainSuffix/chatgpt.com',
      deviceIp: '192.168.1.195',
      target: 'ws.chatgpt.com:443',
      errorKind: 'timeout',
      errorOwner: 'node',
      message: REAL_LINE,
    });
  });

  it('falls back to the supplied timestamp and keeps unparsable lines', () => {
    const line = 'level=info msg="start test"';
    const parsed = parseGatewayLogLine(line, '2026-01-02T03:04:05.000Z');
    expect(parsed.ts).toBe('2026-01-02T03:04:05.000Z');
    expect(parsed).toMatchObject({
      level: 'info',
      groupName: null,
      matchRule: null,
      deviceIp: null,
      target: null,
      errorKind: null,
      errorOwner: null,
      message: line,
    });
  });

  it('attributes a bracketed IPv6 source address to its device', () => {
    const parsed = parseGatewayLogLine(
      'time="2026-11-14T09:58:00Z" level=warning msg="[TCP] dial Node B (match DomainSuffix/x.com) [2001:db8::195]:51430 --> x.com:443 error: i/o timeout"',
    );
    expect(parsed.deviceIp).toBe('2001:db8::195');
    expect(parsed.errorKind).toBe('timeout');
  });

  it('uses the frame level when the payload carries none', () => {
    const parsed = parseGatewayLogLine('[TCP] dial A (match Rule/x) 10.0.0.5:1 --> a.com:443 error: connection refused', new Date(), 'error');
    expect(parsed.level).toBe('error');
    expect(parsed.errorKind).toBe('refused');
  });

  it('classifies certificate pollution as a dns hint', () => {
    const parsed = parseGatewayLogLine(
      'time="2026-11-14T10:00:00Z" level=warning msg="dial G (match RuleSet/x) 10.0.0.2:5000 --> a.com:443 error: tls: failed to verify certificate: x509: certificate signed by unknown authority"',
    );
    expect(parsed.errorKind).toBe('x509');
    expect(parsed.errorOwner).toBe('dns');
  });

  it('truncates oversized payloads without dropping the line', () => {
    const parsed = parseGatewayLogLine('x'.repeat(GATEWAY_LOG_MAX_MESSAGE_LENGTH + 100));
    expect(parsed.message).toHaveLength(GATEWAY_LOG_MAX_MESSAGE_LENGTH);
    expect(parsed.errorKind).toBeNull();
  });
});

describe('GatewayLogCollector', () => {
  let db: StatsDatabase;
  let cleanup: () => void;
  let backendId: number;
  let wss: WebSocketServer | null = null;
  let collector: GatewayLogCollector | null = null;

  beforeEach(() => {
    ({ db, cleanup } = createTestDatabase());
    backendId = createTestBackend(db);
  });

  afterEach(async () => {
    collector?.stop();
    collector = null;
    if (wss) {
      for (const client of wss.clients as Set<WebSocket>) client.terminate();
      await new Promise<void>((resolve) => wss!.close(() => resolve()));
      wss = null;
    }
    cleanup();
  });

  const total = () =>
    db.repos.gatewayLog.count({ backendId, start: '2000-01-01T00:00:00.000Z', end: '2100-01-01T00:00:00.000Z' });

  it('records authenticated dae log events across chunks', async () => {
    const received: string[] = [];
    const server = createServer((request, response) => {
      received.push(request.url || '', request.headers.authorization || '');
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write('event: stream.ready\r\ndata: {}\r\n\r\nid: test:1\r\nevent: log\r\ndata: ');
      const log = { ts: '2026-11-30T12:30:00Z', level: 'warn', message: 'dial: i/o timeout', fields: { group: 'Web' } };
      response.end(`${JSON.stringify(log)}\r\n\r\n`);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      collector = new GatewayLogCollector(db, backendId, {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        type: 'dae',
        token: TOKEN,
      });
      collector.connect();
      await vi.waitFor(() => expect(total()).toBe(1));
      const { entries } = db.repos.gatewayLog.page(
        { backendId, start: '2000-01-01T00:00:00.000Z', end: '2100-01-01T00:00:00.000Z' }, 1, 0,
      );
      expect(entries[0]).toMatchObject({ groupName: 'Web', level: 'warning', errorKind: 'timeout' });
      expect(received).toEqual(['/api/v1/logs?level=warn', `Bearer ${TOKEN}`]);
    } finally {
      collector?.stop();
      collector = null;
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('persists log frames, ignores other frame types and dedupes replays', async () => {
    const headers: Array<Record<string, unknown>> = [];
    wss = new WebSocketServer({ port: 0 });
    wss.on('connection', (socket, request) => {
      headers.push(request.headers);
      // mihomo sends the level as `type`; the legacy `type: 'log'` shape must still work,
      // while non-log frames (traffic/config payloads) are ignored.
      socket.send(JSON.stringify({ type: 'log', payload: REAL_LINE }));
      socket.send(JSON.stringify({ type: 'log', payload: REAL_LINE }));
      socket.send(JSON.stringify({ type: 'traffic', payload: 'not a log' }));
      socket.send(JSON.stringify({ type: 'configs', payload: 'not a log' }));
      socket.send(JSON.stringify({ type: 'warning', payload: 'time="2026-11-14T09:57:00Z" level=warning msg="[TCP] dial Node B (match GEOIP,CN) 192.168.1.7:1234 --> example.com:443 error: connection refused"' }));
      // No `level=` in this payload: the frame type has to supply it.
      socket.send(JSON.stringify({ type: 'error', payload: '[TCP] dial Node C (match GEOIP,CN) 192.168.1.8:4321 --> y.com:443 error: i/o timeout' }));
    });
    await new Promise<void>((resolve) => wss!.on('listening', () => resolve()));
    const port = (wss.address() as AddressInfo).port;

    collector = new GatewayLogCollector(db, backendId, {
      url: `http://127.0.0.1:${port}`,
      token: TOKEN,
      flushIntervalMs: 10,
    });
    collector.connect();

    await vi.waitFor(() => expect(total()).toBe(3));
    const entries = db.repos.gatewayLog.page(
      { backendId, start: '2000-01-01T00:00:00.000Z', end: '2100-01-01T00:00:00.000Z' },
      10,
      0,
    ).entries;
    expect(entries.map((entry) => entry.groupName)).toEqual(['Node C', 'Node B', '🧠 OpenAI/Codex']);
    expect(entries[0].level).toBe('error');
    expect(entries[0].errorKind).toBe('timeout');
    expect(entries[1].errorKind).toBe('refused');
    expect(headers[0].authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers[0].origin).toBe(`http://127.0.0.1:${port}`);
  });
});
