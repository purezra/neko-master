import { describe, expect, it } from 'vitest';
import type { Connection } from '@neko-master/shared';
import { normalizeDaeConnections, parseHonkConnectionsSnapshot, TruncatedSnapshotError } from '../../shared/utils/dae-api.js';
import { RecentConnections } from './recent-connections.js';

function connection(id = 'one', overrides: Partial<Connection> = {}): Connection {
  return { id, start: '2026-11-09T00:00:00Z', upload: 0, download: 0,
    metadata: { host: 'x.com', destinationIP: '1.2.3.4', sourceIP: '192.168.1.2' } as Connection['metadata'],
    chains: ['HK / 01', 'Twitter', 'Proxy'], providerChains: [], rule: 'RuleSet', rulePayload: 'twitter', ...overrides };
}

describe('RecentConnections', () => {
  it('retains zero-byte and ended connections, including old connections observed inside the window', () => {
    const store = new RecentConnections();
    store.observe(1, [connection()], 1_000_000);
    store.observe(1, [], 1_000_001);
    expect(store.query(1, 1, '', 0, 1_000_002).connections).toMatchObject([{ host: 'x.com', active: false, upload: 0, download: 0 }]);
    expect(store.query(1, 1, '', 0, 1_060_001).total).toBe(0);
    expect(store.query(1, 5, '', 0, 1_060_001).total).toBe(1);
    expect(store.query(1, 5, '', 0, 1_300_001).total).toBe(0);
  });

  it('updates counters, reactivation and last observation without mutating raw routing chains', () => {
    const store = new RecentConnections();
    const original = connection();
    store.observe(1, [original], 1_000_000);
    store.observe(1, [], 1_000_001);
    store.observe(1, [connection('one', { download: 100 })], 1_000_002);
    const result = store.query(1, 1, 'twitter', 0, 1_000_003);
    expect(result.connections[0]).toMatchObject({ firstSeen: 1_000_000, lastSeen: 1_000_002, download: 100, active: true });
    expect(result.connections[0].chains).toEqual(original.chains);
    expect(result.connections[0].chains).not.toBe(original.chains);
    expect(store.query(1, 1, '192.168.1.2', 0, 1_000_003).total).toBe(1);
  });

  it('isolates backend ids and clears observations on deletion or data reset', () => {
    const store = new RecentConnections();
    store.observe(1, [connection()], 1_000_000);
    store.observe(2, [connection('two')], 1_000_000);
    expect(store.query(1, 1, '', 0, 1_000_000).connections[0].id).toBe('one');
    store.clear(1);
    expect(store.query(1, 1, '', 0, 1_000_000).sampledAt).toBeNull();
    expect(store.query(2, 1, '', 0, 1_000_000).total).toBe(1);
  });

  it('matches an outbound only at the routed root, even when the same name occurs in an inner hop', () => {
    const store = new RecentConnections();
    store.observe(1, [
      connection('routed', { chains: ['leaf', 'Nested', 'Proxy'] }),
      connection('nested', { chains: ['leaf', 'Proxy', 'Other'] }),
      connection('direct', { chains: ['DIRECT'] }),
    ], 1_000_000);
    expect(store.query(1, 1, '', 0, 1_000_001, undefined, 'Proxy').connections.map(row => row.id)).toEqual(['routed']);
    expect(store.query(1, 1, '', 0, 1_000_001, undefined, 'DIRECT').connections.map(row => row.id)).toEqual(['direct']);
  });

  it('starts the response wait when upload is first observed, not when an idle connection was seen', () => {
    const store = new RecentConnections();
    store.observe(1, [connection()], 1_000_000);
    store.observe(1, [connection('one', { upload: 100 })], 1_060_000);
    expect(store.query(1, 1, '', 0, 1_060_001).connections[0]).toMatchObject({ firstSeen: 1_000_000, firstUploadAt: 1_060_000 });
  });

  it('ranks all 135 rows per backend, freezes pages and expires cursors', () => {
    const store = new RecentConnections();
    const rows = Array.from({ length: 135 }, (_, i) => connection(String(i).padStart(3, '0'), {
      upload: i === 134 ? 2 ** 30 : 0, metadata: { sourceIP: '10.0.0.' + i } as Connection['metadata'],
    }));
    for (const id of [1, 2]) {
      store.observe(id, rows, 1_000_000);
      const first = store.page(id, { minutes: 5 }, 'owner', undefined, 1_000_000)!;
      expect(first).toMatchObject({ matched: 135, active: 135, returned: 100, truncatedReasons: ['page_pending'] });
      expect(first.devices[0]).toMatchObject({ sourceIP: '10.0.0.134', bytes: 2 ** 30 });
      store.observe(id, [connection()], 1_000_001);
      const cursor = first.nextCursor!;
      expect(store.page(id, { minutes: 5 }, 'owner', cursor, 1_000_002)).toMatchObject({
        matched: 135, returned: 35, nextCursor: null, rows: expect.arrayContaining([expect.objectContaining({ id: '134', active: true })]),
      });
      expect(store.page(id, { minutes: 5 }, 'other', cursor, 1_000_002)).toBeNull();
      expect(store.page(id, { minutes: 4 }, 'owner', cursor, 1_000_002)).toBeNull();
      expect(store.page(id, { minutes: 5 }, 'owner', cursor, 1_030_001)).toBeNull();
    }
  });

  it('propagates gateway visibility and instance, detects incomplete totals without a flag', () => {
    const snapshot = { instance_id: 'instance', visibility: 'partial', tcp: [], udp: [] };
    expect(normalizeDaeConnections(snapshot, new Map())).toMatchObject({ instanceId: 'instance', visibility: 'partial' });
    expect(() => normalizeDaeConnections({ ...snapshot, total_tcp: 4 }, new Map())).toThrow(TruncatedSnapshotError);
    expect(parseHonkConnectionsSnapshot({ ...snapshot, total_udp: 1 }).truncated).toBe(true);
  });

  it('preserves active connections on upstream truncation', () => {
    const store = new RecentConnections();
    store.observe(1, [connection()], 1_000_000);
    store.failure(1, 'upstream_truncated', 1_000_001);
    expect(store.page(1, { minutes: 1 }, 'owner', undefined, 1_000_002)).toMatchObject({
      active: 1, sampledAt: 1_000_000, truncatedReasons: ['upstream_truncated'],
    });
  });

  it('bounds memory, exposes eviction and paginates after searching', () => {
    const store = new RecentConnections();
    store.observe(1, Array.from({ length: 10_050 }, (_, index) => connection(`id-${index}`)), 1_000_000);
    const result = store.query(1, 5, '', 0, 1_000_001);
    expect(result).toMatchObject({ total: 10_000, truncated: true });
    expect(result.connections).toHaveLength(100);
    expect(store.query(1, 5, '', 100, 1_000_001).connections.map(row => row.id))
      .not.toEqual(result.connections.map(row => row.id));
  });
});
