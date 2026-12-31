import { describe, expect, it } from 'vitest';
import { LiveObservationStore, rankDevices } from './live-observation.store.js';
import { RealtimeStore } from './realtime.store.js';

function row(upload: number, id = '1', ip = '192.0.2.1') {
  return { id, start: 'start', upload, download: upload * 2, chains: ['DIRECT'],
    metadata: { sourceIP: ip, host: 'example.test', sourcePort: '100', network: 'tcp', destinationPort: '443' } };
}

describe('LiveObservationStore', () => {
  it('separates missing, empty, paused, stale, failed and unsupported snapshots', () => {
    const store = new LiveObservationStore();
    expect(store.read(1, 0)).toMatchObject({ state: 'unknown', uploadBps: null });
    store.observe(1, [], 1000);
    expect(store.read(1, 1000)).toMatchObject({ state: 'ok', uploadBps: 0, activeConnections: 0 });
    expect(store.read(1, 1000, 'agent').state).toBe('unsupported');
    expect(store.read(1, 1000, 'connection', true).state).toBe('paused');
    expect(store.read(1, 7000)).toMatchObject({ state: 'stale', uploadBps: null });
    store.fail(1);
    expect(store.read(1, 7000)).toMatchObject({ state: 'error', sampledAt: 1000 });
  });

  it('rejects reset, mismatched, missing and delayed baselines without touching history', () => {
    const rt = new RealtimeStore();
    const store = rt.live;
    store.observe(1, [row(1)], 1000);
    expect(store.read(1, 1000).uploadBps).toBeNull();
    rt.clearTraffic(1);
    store.observe(1, [row(21)], 3000);
    expect(store.read(1, 3000)).toMatchObject({ uploadBps: 10, downloadBps: 20, activeDevices: 1 });
    store.observe(1, [row(6)], 4000);
    expect(store.read(1, 4000).uploadBps).toBeNull();
    store.observe(1, [row(50)], 5000, { instanceId: 'new' });
    expect(store.read(1, 5000).uploadBps).toBeNull();
    store.observe(1, [row(100)], 6000, { instanceId: 'new', truncated: true });
    expect(store.read(1, 6000)).toMatchObject({ state: 'error', sampledAt: 5000 });
    store.observe(1, [row(200)], 7000, { instanceId: 'new' });
    expect(store.read(1, 7000).uploadBps).toBeNull();
    store.observe(1, [row(300)], 12000, { instanceId: 'new' });
    expect(store.read(1, 12000).uploadBps).toBeNull();
    store.observe(1, [{ ...row(400), start: 'another' }], 13000, { instanceId: 'new' });
    expect(store.read(1, 13000).uploadBps).toBeNull();
    rt.clearBackend(1);
    expect(store.read(1, 14000).state).toBe('unknown');
  });

  it('discards uncertain instance identity and tuple changes, and excludes unknown devices', () => {
    const store = new LiveObservationStore();
    store.observe(1, [row(5)], 1000, { requireInstance: true });
    store.observe(1, [row(50)], 2000, { requireInstance: true });
    expect(store.read(1, 2000)).toMatchObject({ uploadBps: null, state: 'partial', reasons: ['instance_missing'] });
    store.observe(2, [{ ...row(1), start: '' }, row(10, 'other', '')], 1000);
    store.observe(2, [{ ...row(50, '1', '192.0.2.3'), start: '' }, row(15, 'other', '')], 2000);
    expect(store.read(2, 2000)).toMatchObject({ uploadBps: 5, activeDevices: 2, activeConnections: 2 });
  });

  it('uses adjacent five-minute buckets, tracks recent devices and ranks the full snapshot', () => {
    const store = new LiveObservationStore();
    for (let i = 0; i <= 600; i++) {
      store.observe(1, [row(i <= 300 ? i : 300 + 2 * (i - 300)), row(i, 'b', '192.0.2.2')], i * 1000,
        { visibility: 'partial' });
      if (i === 599) expect(store.read(1, i * 1000).devices[0].growth5m).toBeNull();
    }
    const devices = store.read(1, 600000).devices;
    for (const sort of ['upload', 'download', 'growth'] as const) {
      expect(rankDevices(devices, sort, 1)).toMatchObject([{
        sourceIP: '192.0.2.1', uploadBps: 2, downloadBps: 4, bytes5m: 1800, growth5m: 900,
      }]);
    }
    store.observe(1, [], 601000, { visibility: 'partial' });
    expect(store.read(1, 601000)).toMatchObject({ activeDevices: 2, activeConnections: 0, uploadBps: 0 });
    expect(store.read(2, 601000).activeDevices).toBeNull();
  });
});
