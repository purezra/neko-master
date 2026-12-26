import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createTestBackend, createTestDatabase } from '../../__tests__/helpers.js';
import type { StatsService } from '../stats/stats.service.js';
import { StatsWebSocketServer } from './websocket.server.js';

interface BroadcastServer {
  clients: Map<unknown, unknown>;
  broadcastStatsInternal(backendId?: number, force?: boolean): Promise<void>;
}

function subscribe(server: BroadcastServer, backendId: number, minPushIntervalMs = 0) {
  const received: number[] = [];
  const ws = {
    readyState: WebSocket.OPEN,
    bufferedAmount: 0,
    send: (payload: string) => received.push(JSON.parse(payload).backendId),
  };
  server.clients.set(ws, {
    backendId, range: {}, includeSummary: false, minPushIntervalMs, lastSentAt: 0,
  });
  return received;
}

describe('WebSocket broadcast throttling', () => {
  let cleanup: () => void;
  let server: BroadcastServer;
  let first: number, second: number;

  beforeEach(() => {
    const test = createTestDatabase();
    cleanup = test.cleanup;
    first = createTestBackend(test.db, 'first');
    second = createTestBackend(test.db, 'second');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T00:00:00Z'));
    server = new StatsWebSocketServer(0, test.db, {} as StatsService) as unknown as BroadcastServer;
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('delivers both gateways every round when they report 100 ms apart', async () => {
    const a = subscribe(server, first);
    const b = subscribe(server, second);
    for (let round = 0; round < 36; round++) {
      await server.broadcastStatsInternal(first);
      vi.advanceTimersByTime(100);
      await server.broadcastStatsInternal(second);
      await server.broadcastStatsInternal(first);
      vi.advanceTimersByTime(900);
    }
    expect(a).toEqual(Array(36).fill(first));
    expect(b).toEqual(Array(36).fill(second));
  });

  it('preserves client intervals and forced refreshes independently of other gateways', async () => {
    const fast = subscribe(server, first);
    const slow = subscribe(server, first, 5000);
    const b = subscribe(server, second);
    await server.broadcastStatsInternal(first);
    vi.advanceTimersByTime(1000);
    await server.broadcastStatsInternal(first);
    expect(fast).toEqual([first, first]);
    expect(slow).toEqual([first]);
    await server.broadcastStatsInternal(first, true);
    await server.broadcastStatsInternal(second);
    expect(slow).toEqual([first, first]);
    expect(b).toEqual([second]);
  });
});
