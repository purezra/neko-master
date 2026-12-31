import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '../../__tests__/helpers.js';
import { createApp } from '../app/app.js';
import { RealtimeStore } from '../realtime/realtime.store.js';
import type { StatsDatabase, BackendConfig } from '../db/db.js';
import { HonkUsageService } from './honk-usage.service.js';

type MockState = {
  observedAt: string;
  counterSince: string;
  instanceId: string;
  visibility: string;
  truncated: boolean;
  providers: unknown[];
  nodes: unknown[];
  groups: unknown[];
  outbounds: unknown[];
  connections: unknown[];
};

function outbound(name: string, kind: string, upload: string, download: string, total: string) {
  return { name, kind, active_connections: 0, total_connections: total, upload_bytes: upload, download_bytes: download, errors: '0' };
}

function connection(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id, outbound: 'gemini', chain: ['g3', 'n1'], chain_source: 'evaluation', started_at: '2026-12-20T09:59:00Z',
    upload_bytes: '100', download_bytes: '200', ...overrides,
  };
}

function createState(): MockState {
  return {
    observedAt: '2026-12-20T10:00:10Z',
    counterSince: '2026-12-20T10:00:00Z',
    instanceId: 'inst-1',
    visibility: 'full',
    truncated: false,
    providers: [
      { id: 'p1', name: 'Airport1', kind: 'subscription', status: 'ok', node_count: 2, updated_at: '2026-12-20T10:00:00Z',
        expires_at: '2027-02-24T00:00:00Z', traffic: { upload_bytes: '1000', download_bytes: '2000', total_bytes: '100000' } },
      { id: 'p2', name: 'Airport2', kind: 'subscription', status: 'ok', node_count: 1, updated_at: '2026-12-20T10:00:00Z',
        expires_at: '2027-01-07T00:00:00Z', traffic: { upload_bytes: '300', download_bytes: '400', total_bytes: '50000' } },
    ],
    nodes: [
      { id: 'n1', name: 'HK 01', protocol: 'vless', subscription_tag: 'Airport1', provider_id: 'p1', group_ids: ['g1', 'g3'] },
      { id: 'n2', name: 'JP 01', protocol: 'vless', subscription_tag: 'Airport2', provider_id: 'p2', group_ids: ['g2', 'g3'] },
      { id: 'n4', name: 'Dup', protocol: 'vless', subscription_tag: 'Airport1', provider_id: 'p1', group_ids: [] },
      { id: 'n5', name: 'Dup', protocol: 'vless', subscription_tag: 'Airport2', provider_id: 'p2', group_ids: [] },
    ],
    groups: [
      { id: 'g1', name: 'hk_a1', policy: { kind: 'selector' }, member_count: 1, selection: { tcp_member_id: 'n1', udp_member_id: null } },
      { id: 'g2', name: 'jp_a2', policy: { kind: 'selector' }, member_count: 1, selection: { tcp_member_id: 'n2', udp_member_id: null } },
      { id: 'g3', name: 'gemini', policy: { kind: 'selector' }, member_count: 2, selection: { tcp_member_id: 'g1', udp_member_id: null } },
    ],
    outbounds: [
      outbound('HK 01', 'node', '100', '200', '5'),
      outbound('JP 01', 'node', '10', '20', '1'),
      outbound('Dup', 'node', '5', '5', '1'),
      outbound('hk_a1', 'group', '40', '80', '2'),
      outbound('gemini', 'group', '80', '160', '3'),
      outbound('ghost', 'group', '3', '4', '1'),
      outbound('direct', 'builtin', '1', '2', '1'),
    ],
    connections: [
      connection('c1'),
      connection('c3', { chain_source: 'unknown', upload_bytes: '10', download_bytes: '10' }),
      connection('c4', { outbound: 'ghost', chain: ['g3', 'missing'], upload_bytes: '5', download_bytes: '5' }),
    ],
  };
}

function incrementState(state: MockState, reset = false): void {
  if (reset) {
    state.observedAt = '2026-12-20T11:02:10Z';
    state.counterSince = '2026-12-20T11:02:00Z';
    state.instanceId = 'inst-2';
    state.outbounds = [outbound('HK 01', 'node', '10', '20', '1'), outbound('JP 01', 'node', '0', '0', '0')];
    state.connections = [connection('c1', { upload_bytes: '5', download_bytes: '5' })];
    return;
  }
  state.observedAt = '2026-12-20T10:01:10Z';
  state.outbounds = [
    outbound('HK 01', 'node', '150', '260', '7'),
    outbound('JP 01', 'node', '10', '20', '1'),
    outbound('Dup', 'node', '6', '7', '2'),
    outbound('hk_a1', 'group', '50', '100', '3'),
    outbound('gemini', 'group', '90', '200', '4'),
    outbound('ghost', 'group', '5', '7', '2'),
    outbound('direct', 'builtin', '1', '2', '1'),
  ];
  state.connections = [
    connection('c1', { upload_bytes: '160', download_bytes: '300' }),
    connection('c3', { chain_source: 'unknown', upload_bytes: '20', download_bytes: '30' }),
    connection('c4', { outbound: 'ghost', chain: ['g3', 'missing'], upload_bytes: '15', download_bytes: '25' }),
    connection('c2', { outbound: 'direct', chain: [], upload_bytes: '50', download_bytes: '50' }),
  ];
}

function mockHonkFetch(getState: () => MockState, runtimeUsage: unknown = null) {
  return vi.fn(async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw);
    const state = getState();
    if (url.pathname.endsWith('/api/v1/providers')) return Response.json({ providers: state.providers, next_cursor: null });
    if (url.pathname.endsWith('/api/v1/nodes')) return Response.json({ nodes: state.nodes, next_cursor: null });
    if (url.pathname.endsWith('/api/v1/groups')) return Response.json(state.groups);
    if (url.pathname.endsWith('/api/v1/runtime/outbounds')) {
      return Response.json({ counter_since: state.counterSince, observed_at: state.observedAt, outbounds: state.outbounds });
    }
    if (url.pathname.endsWith('/api/v1/connections')) {
      return Response.json({
        observed_at: state.observedAt, instance_id: state.instanceId, visibility: state.visibility,
        truncated: state.truncated, tcp: state.connections, udp: [], total_tcp: state.connections.length, total_udp: 0,
      });
    }
    if (url.pathname.endsWith('/api/v1/runtime/traffic/history')) {
      return Response.json({
        observed_at: '2026-12-20T10:00:00Z', window_seconds: Number(url.searchParams.get('window_seconds') ?? 60),
        sampled_every_seconds: 1, peak_upload_bytes_per_second: '5', peak_download_bytes_per_second: null,
        samples: [{ sampled_at: '2026-12-20T09:59:59Z', upload_bytes_per_second: '5', download_bytes_per_second: null, connections: 2 }],
      });
    }
    if (url.pathname.endsWith('/api/v1/x-honk/runtime/usage')) {
      return Response.json(runtimeUsage ?? {
        observed_at: '2026-12-20T10:00:00Z', granularity: url.searchParams.get('granularity') ?? 'day',
        tz_offset_minutes: Number(url.searchParams.get('tz_offset_minutes') ?? 0), retention_days: 90,
        buckets: [{ bucket_start: '2026-12-20T00:00:00Z', date: '2026-12-20', upload_bytes: '100', download_bytes: '900' }],
      });
    }
    throw new Error(`Unexpected Honk API request: ${url.pathname}`);
  });
}

describe('Honk usage sampler, persistence and queries', () => {
  let db: StatsDatabase;
  let cleanup: () => void;
  let backend: BackendConfig;
  let state: MockState;

  beforeEach(() => {
    ({ db, cleanup } = createTestDatabase());
    const id = db.createBackend({ name: 'ress1', url: 'http://192.168.1.1:9527', token: '', type: 'honk' });
    backend = db.getBackend(id)!;
    state = createState();
    vi.stubGlobal('fetch', mockHonkFetch(() => state));
    vi.stubEnv('HONK_USAGE_MIN_INTERVAL_MS', '0');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    cleanup();
  });

  it('invalidates late samples and resumes from a new baseline after a pause', async () => {
    const service = new HonkUsageService(db);
    await service.sample(backend);
    incrementState(state);
    const pending = service.sample(backend);
    db.setBackendListening(backend.id, false);
    await pending;
    const calls = vi.mocked(fetch).mock.calls.length;
    await service.sample(backend, { force: true });
    await service.history(backend, '2026-12-20T10:00:00Z', '2026-12-20T10:02:00Z');
    expect(fetch).toHaveBeenCalledTimes(calls);
    db.setBackendListening(backend.id, true);
    await service.sample(backend);
    expect(db.repos.honkUsage.queryUsage(backend.id, '2026', '2027')).toEqual([]);
  });

  it('does not repopulate cleared state or write after a URL change', async () => {
    const service = new HonkUsageService(db);
    const pending = service.sample(backend);
    service.invalidate(backend.id);
    await pending;
    expect(db.repos.honkUsage.getSamplerState(backend.id)).toBeNull();
    const changed = service.sample(backend);
    db.updateBackend(backend.id, { url: 'http://localhost:9988' });
    await changed;
    expect(db.repos.honkUsage.getSamplerState(backend.id)).toBeNull();
  });

  it('keeps persisted counters over a normal restart and discards them on a paused start', async () => {
    const before = new HonkUsageService(db);
    await before.sample(backend);
    await before.stop();
    const after = new HonkUsageService(db);
    incrementState(state);
    await after.sample(backend);
    expect((await after.history(backend, '2026-12-20T10:00:00Z', '2026-12-20T10:02:00Z')).totalBytes).toBe(85);
    await after.stop();
    db.setBackendListening(backend.id, false);
    const paused = new HonkUsageService(db);
    vi.mocked(fetch).mockClear();
    paused.start();
    await paused.stop();
    expect(fetch).not.toHaveBeenCalled();
    expect(db.repos.honkUsage.getOutboundStates(backend.id)).toEqual([]);
  });

  it('rolls back outbound and memory baselines when minute persistence fails', async () => {
    const service = new HonkUsageService(db);
    await service.sample(backend);
    incrementState(state);
    vi.spyOn(db.repos.honkUsage, 'addUsage').mockImplementationOnce(() => { throw new Error('disk full'); });
    await expect(service.sample(backend)).rejects.toThrow('disk full');
    await service.sample(backend, { force: true });
    const data = await service.history(backend, '2026-12-20T10:00:00Z', '2026-12-20T10:02:00Z');
    expect(data.totalsBySource).toEqual({ outbound: 30 + 50 + 5, connection: 220 });
    expect(data.daily[0].totalBytes).toBe(data.totalsBySource?.outbound);
  });

  it('baselines counters, persists airport × group deltas, flags resets and filters history', async () => {
    const service = new HonkUsageService(db);
    await service.sample(backend, { force: true });
    expect(db.repos.honkUsage.queryUsage(backend.id, '2026-12-20T10:00:00', '2026-12-20T10:02:00')).toEqual([]);
    expect(db.repos.honkUsage.getNodes(backend.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'n1', provider: 'Airport1', subscriptionTag: 'Airport1', providerId: 'p1' }),
    ]));
    expect(db.repos.honkUsage.getGroups(backend.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'g3', name: 'gemini', selection: expect.objectContaining({ tcp_member_id: 'g1' }) }),
    ]));
    expect(db.repos.honkUsage.getLatestProviderSnapshots(backend.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: 'Airport1', providerId: 'p1', uploadBytes: 1000, downloadBytes: 2000, totalBytes: 100000 }),
    ]));
    expect(db.repos.honkUsage.getOutboundStates(backend.id)).toHaveLength(7);

    incrementState(state);
    await service.sample(backend, { force: true });
    const history = await service.history(backend, '2026-12-20T10:00:00Z', '2026-12-20T10:02:00Z');
    expect(history).toMatchObject({ supported: true, refreshFailed: false, reset: false, partial: true });
    expect(history.partialReasons).toEqual(expect.arrayContaining([
      'baseline', 'connection-sampling', 'partial-attribution', 'unknown-provider', 'ambiguous-provider',
    ]));
    expect(history.coverage).toMatchObject({ expectedMinutes: 2, coveredMinutes: 2, complete: true });
    const findRow = (source: string, provider: string, group: string, attribution?: string) => history.rows.find(row =>
      row.source === source && row.provider === provider && row.group === group && (attribution === undefined || row.attribution === attribution));
    expect(findRow('connection', 'Airport1', 'gemini', 'mapped')).toMatchObject({
      upload: 60, download: 100, totalBytes: 160, connections: 1, resets: 0,
    });
    expect(findRow('connection', 'Airport1', 'gemini', 'partial')).toMatchObject({ upload: 10, download: 20 });
    expect(findRow('connection', '', 'ghost', 'unknown')).toMatchObject({ upload: 10, download: 20 });
    expect(findRow('connection', '', 'direct', 'unknown')).toBeUndefined();
    expect(findRow('outbound', 'Airport1', 'HK 01', 'mapped')).toMatchObject({ upload: 50, download: 60, connections: 2 });
    expect(findRow('outbound', 'Airport1', 'hk_a1', 'mapped')).toMatchObject({ upload: 10, download: 20 });
    expect(findRow('outbound', 'Airport1', 'gemini', 'partial')).toMatchObject({ upload: 10, download: 40 });
    expect(findRow('outbound', '', 'ghost', 'unknown')).toMatchObject({ upload: 2, download: 3 });
    expect(findRow('outbound', '', 'Dup', 'ambiguous')).toMatchObject({ upload: 1, download: 2 });
    expect(history.unknown).toMatchObject({ upload: 12, download: 23 });
    expect(history.ambiguous).toMatchObject({ upload: 1, download: 2 });
    expect(history.providers).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: 'Airport1', providerId: 'p1', latest: expect.objectContaining({ uploadBytes: 1000 }) }),
    ]));
    expect(history.groups).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'g3', name: 'gemini' }),
    ]));
    expect(history.groupDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        group: 'hk_a1', provider: 'Airport1', attribution: 'mapped', reason: 'direct-members',
        nodes: [expect.objectContaining({ id: 'n1', provider: 'Airport1', member: true, selected: false })],
      }),
      expect.objectContaining({
        group: 'gemini', provider: 'Airport1', attribution: 'partial', reason: 'nested-selection',
        path: ['gemini', 'hk_a1'],
        nodes: expect.arrayContaining([
          expect.objectContaining({ id: 'n1', provider: 'Airport1', member: true, selected: true }),
          expect.objectContaining({ id: 'n2', provider: 'Airport2', member: true, selected: false }),
        ]),
      }),
      expect.objectContaining({
        group: 'ghost', groupId: null, attribution: 'unknown', reason: 'group-missing',
      }),
    ]));

    const filtered = await service.history(backend, '2026-12-20T10:00:00Z', '2026-12-20T10:02:00Z',
      { provider: 'Airport1', group: 'gemini', source: 'connection' });
    expect(filtered.rows).toHaveLength(2);
    expect(filtered.rows.every(row => row.provider === 'Airport1' && row.group === 'gemini' && row.source === 'connection')).toBe(true);
    expect(filtered.rows.reduce((sum, row) => sum + row.totalBytes, 0)).toBe(190);

    incrementState(state, true);
    await service.sample(backend, { force: true });
    const resetHistory = await service.history(backend, '2026-12-20T10:00:00Z', '2026-12-20T12:00:00Z');
    expect(resetHistory.reset).toBe(true);
    expect(resetHistory.partialReasons).toEqual(expect.arrayContaining(['counter-reset', 'missing-coverage', 'connection-instance-reset']));
    expect(resetHistory.coverage).toMatchObject({ expectedMinutes: 120, coveredMinutes: 3, complete: false });
    expect(resetHistory.rows.find(row => row.source === 'outbound' && row.group === 'HK 01')).toMatchObject({
      upload: 60, download: 80, resets: 1, provider: 'Airport1',
    });
    expect(resetHistory.providers.find(entry => entry.provider === 'Airport1')?.snapshots.map(snapshot => snapshot.hour))
      .toEqual(['2026-12-20T10:00:00', '2026-12-20T11:00:00']);
  });

  it('maps partial-visibility evaluated connections and follows selection chains for group counters', async () => {
    state.groups.push({ id: 'g4', name: 'proxy', policy: { kind: 'selector' }, member_count: 2, selection: { tcp_member_id: 'g3', udp_member_id: null } });
    state.outbounds.push(outbound('proxy', 'group', '0', '0', '0'));
    const service = new HonkUsageService(db);
    await service.sample(backend, { force: true });
    incrementState(state);
    state.visibility = 'partial';
    state.outbounds.push(outbound('proxy', 'group', '30', '40', '2'));
    await service.sample(backend, { force: true });
    const history = await service.history(backend, '2026-12-20T10:00:00Z', '2026-12-20T10:02:00Z');
    expect(history.partialReasons).toEqual(expect.arrayContaining(['connections-visibility-partial', 'partial-attribution']));
    expect(history.rows.find(row => row.source === 'connection' && row.provider === 'Airport1' && row.group === 'gemini' && row.attribution === 'mapped'))
      .toMatchObject({ upload: 60, download: 100 });
    // proxy has no direct nodes; it follows selection proxy -> gemini -> hk_a1 -> n1 (Airport1).
    expect(history.rows.find(row => row.source === 'outbound' && row.group === 'proxy'))
      .toMatchObject({ provider: 'Airport1', attribution: 'partial', upload: 30, download: 40 });
    // Daily totals sum top-level policy groups and built-ins only, never nested node counters.
    expect(history.daily).toEqual([{ day: '2026-12-20', upload: 52, download: 103, totalBytes: 155 }]);
  });

  it('prefers the TCP selection when a score group picks different airports per transport', async () => {
    state.groups.push({ id: 'g4', name: 'proxy', policy: { kind: 'score' }, member_count: 2, selection: { tcp_member_id: 'g1', udp_member_id: 'g2' } });
    state.outbounds.push(outbound('proxy', 'group', '0', '0', '0'));
    const service = new HonkUsageService(db);
    await service.sample(backend, { force: true });
    incrementState(state);
    state.outbounds.push(outbound('proxy', 'group', '30', '40', '2'));
    await service.sample(backend, { force: true });
    const history = await service.history(backend, '2026-12-20T10:00:00Z', '2026-12-20T10:02:00Z');
    // TCP selects hk_a1 (Airport1), UDP selects jp_a2 (Airport2): the group counter goes to the TCP airport.
    expect(history.rows.find(row => row.source === 'outbound' && row.group === 'proxy'))
      .toMatchObject({ provider: 'Airport1', attribution: 'partial', upload: 30, download: 40 });
    expect(history.ambiguous).toMatchObject({ upload: 1, download: 2 });
  });

  it('explains mixed-provider and missing-provider groups in group diagnostics', async () => {
    state.nodes = ([
      ...state.nodes,
      { id: 'n6', name: 'inline node', protocol: 'vless', subscription_tag: null, provider_id: null, group_ids: ['g6'] },
    ] as Array<Record<string, unknown>>).map(node => node.id === 'n1' || node.id === 'n2'
      ? { ...node, group_ids: [...(node.group_ids as string[]), 'g5'] }
      : node);
    state.groups.push(
      { id: 'g5', name: 'mixed', policy: { kind: 'selector' }, member_count: 2, selection: null },
      { id: 'g6', name: 'inline-only', policy: { kind: 'selector' }, member_count: 1, selection: { tcp_member_id: 'n6', udp_member_id: null } },
    );
    state.outbounds.push(outbound('mixed', 'group', '0', '0', '0'), outbound('inline-only', 'group', '0', '0', '0'));
    const service = new HonkUsageService(db);
    await service.sample(backend, { force: true });
    db.repos.honkUsage.addUsage(backend.id, '2026-12-20T10:00:00', [
      { source: 'outbound', provider: '', policyGroup: 'mixed', outboundKind: 'group', attribution: 'ambiguous', upload: 1, download: 2, connections: 1, resets: 0 },
      { source: 'outbound', provider: '', policyGroup: 'inline-only', outboundKind: 'group', attribution: 'unknown', upload: 1, download: 2, connections: 1, resets: 0 },
      { source: 'outbound', provider: '', policyGroup: 'direct', outboundKind: 'builtin', attribution: 'builtin', upload: 1, download: 2, connections: 1, resets: 0 },
    ]);
    const history = await service.history(backend, '2026-12-20T10:00:00Z', '2026-12-20T10:02:00Z');
    expect(history.groupDiagnostics.find(item => item.group === 'mixed')).toMatchObject({
      attribution: 'ambiguous', reason: 'mixed-providers', provider: '',
      nodes: expect.arrayContaining([
        expect.objectContaining({ id: 'n1', provider: 'Airport1' }),
        expect.objectContaining({ id: 'n2', provider: 'Airport2' }),
      ]),
    });
    expect(history.groupDiagnostics.find(item => item.group === 'inline-only')).toMatchObject({
      attribution: 'unknown', reason: 'no-provider-id', provider: '',
      nodes: [expect.objectContaining({ id: 'n6', name: 'inline node', provider: '', member: true, selected: false })],
    });
    expect(history.groupDiagnostics.find(item => item.group === 'direct')).toMatchObject({
      attribution: 'builtin', reason: 'builtin-outbound', provider: '', nodes: [],
    });
  });

  it('keeps sampler state backend-isolated and deletes Honk rows on backend removal', async () => {
    const service = new HonkUsageService(db);
    await service.sample(backend, { force: true });
    incrementState(state);
    await service.sample(backend, { force: true });
    const otherId = db.createBackend({ name: 'mt3600be', url: 'http://192.168.8.1:9527', token: '', type: 'honk' });
    const other = db.getBackend(otherId)!;
    db.repos.honkUsage.saveProviderSnapshots(other.id, [{
      providerId: 'p9', provider: 'Airport3', hour: '2026-12-20T10:00:00', observedAt: '2026-12-20T10:00:10Z',
      nodeCount: 1, uploadBytes: 1, downloadBytes: 2, totalBytes: 3, expiresAt: null, status: 'ok',
    }]);
    db.repos.honkUsage.addUsage(other.id, '2026-12-20T10:01:00', [{
      source: 'outbound', provider: 'Airport3', policyGroup: 'proxy', outboundKind: 'group', attribution: 'mapped',
      upload: 5, download: 6, connections: 1, resets: 0,
    }]);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const otherHistory = await service.history(other, '2026-12-20T10:00:00Z', '2026-12-20T10:02:00Z');
    expect(otherHistory.providers.map(entry => entry.provider)).toEqual(['Airport3']);
    expect(otherHistory.rows).toMatchObject([{ provider: 'Airport3', group: 'proxy', upload: 5, download: 6 }]);

    db.deleteBackend(other.id);
    expect(db.repos.honkUsage.queryUsage(other.id, '2026-12-20T10:00:00', '2026-12-20T10:02:00')).toEqual([]);
    expect(db.repos.honkUsage.getNodes(other.id)).toEqual([]);
    expect(db.repos.honkUsage.getOutboundStates(other.id)).toEqual([]);
    expect(db.repos.honkUsage.getSamplerState(other.id)).toBeNull();
    expect(db.repos.honkUsage.getLatestProviderSnapshots(other.id)).toEqual([]);
    const isolated = db.repos.honkUsage.queryUsage(backend.id, '2026-12-20T10:00:00', '2026-12-20T10:02:00');
    expect(isolated).toHaveLength(8);
    expect(isolated.some(row => row.provider === 'Airport3')).toBe(false);
  });

  it('cleans old Honk buckets and hourly provider metadata through the shared retention path', () => {
    db.repos.honkUsage.saveProviderSnapshots(backend.id, [{
      providerId: 'p1', provider: 'Airport1', hour: '2026-12-19T10:00:00', observedAt: '2026-12-19T10:00:10Z',
      nodeCount: 1, uploadBytes: 1, downloadBytes: 2, totalBytes: 3, expiresAt: null, status: 'ok',
    }, {
      providerId: 'p1', provider: 'Airport1', hour: '2026-12-20T10:00:00', observedAt: '2026-12-20T10:00:10Z',
      nodeCount: 1, uploadBytes: 4, downloadBytes: 5, totalBytes: 6, expiresAt: null, status: 'ok',
    }]);
    db.repos.honkUsage.addUsage(backend.id, '2026-12-19T10:00:00', [{
      source: 'outbound', provider: 'Airport1', policyGroup: 'proxy', outboundKind: 'group', attribution: 'mapped',
      upload: 1, download: 2, connections: 1, resets: 0,
    }]);
    db.repos.honkUsage.addUsage(backend.id, '2026-12-20T10:00:00', [{
      source: 'outbound', provider: 'Airport1', policyGroup: 'proxy', outboundKind: 'group', attribution: 'mapped',
      upload: 3, download: 4, connections: 1, resets: 0,
    }]);
    db.repos.honkUsage.recordCoverage(backend.id, { minute: '2026-12-19T10:00:00', observedAt: '2026-12-19T10:00:10Z', status: 'ok', reset: false, partial: false, reason: null });
    db.repos.honkUsage.recordCoverage(backend.id, { minute: '2026-12-20T10:00:00', observedAt: '2026-12-20T10:00:10Z', status: 'ok', reset: false, partial: false, reason: null });
    db.repos.config.deleteOldHourlyStats('2026-12-20T00:00:00');
    expect(db.repos.honkUsage.queryUsage(backend.id, '2026-12-19T00:00:00', '2026-12-21T00:00:00')).toMatchObject([
      { provider: 'Airport1', upload: 3, download: 4 },
    ]);
    expect(db.repos.honkUsage.queryCoverage(backend.id, '2026-12-19T00:00:00', '2026-12-21T00:00:00')).toHaveLength(1);
    expect(db.repos.honkUsage.queryProviderSnapshots(backend.id, '2026-12-19T00:00:00', '2026-12-21T00:00:00')).toHaveLength(1);
    db.repos.honkUsage.saveSamplerState(backend.id, {
      observedAt: '2026-12-20T10:00:10Z', counterSince: '2026-12-20T09:00:00Z', instanceId: 'inst-1', lastError: null,
    });
    db.repos.honkUsage.recordCoverage(backend.id, { minute: '2026-12-20T10:00:00', observedAt: '2026-12-20T10:00:10Z', status: 'partial', reset: false, partial: true, reason: 'fetch-partial,baseline' });
    db.repos.honkUsage.recordCoverage(backend.id, { minute: '2026-12-20T10:00:00', observedAt: '2026-12-20T10:00:20Z', status: 'ok', reset: false, partial: true, reason: 'partial,fetch-partial' });
    expect(db.repos.honkUsage.queryCoverage(backend.id, '2026-12-20T10:00:00', '2026-12-20T10:01:00')[0].reason)
      .toBe('fetch-partial,baseline,partial');
    db.repos.config.cleanupOldData(null, 7);
    expect(db.repos.honkUsage.getSamplerState(backend.id)?.instanceId).toBe('inst-1');
    db.repos.config.cleanupOldData(backend.id, 0);
    expect(db.repos.honkUsage.queryUsage(backend.id, '2026-12-19T00:00:00', '2026-12-21T00:00:00')).toEqual([]);
    expect(db.repos.honkUsage.queryProviderSnapshots(backend.id, '2026-12-19T00:00:00', '2026-12-21T00:00:00')).toEqual([]);
    expect(db.repos.honkUsage.getSamplerState(backend.id)).toBeNull();
  });
});

describe('Honk usage diagnostics API', () => {
  let app: FastifyInstance;
  let db: StatsDatabase;
  let cleanup: () => void;
  let backendId: number;
  let state: MockState;
  let fetchMock: ReturnType<typeof vi.fn>;
  const route = (path: string) => `/api/gateway/diagnostics/${path}`;
  const usageUrl = (extra = '') => route(`honk-usage?backendId=${backendId}&start=2026-12-20T10:00:00Z&end=2026-12-20T10:02:00Z${extra}`);

  beforeEach(async () => {
    ({ db, cleanup } = createTestDatabase());
    backendId = db.createBackend({ name: 'ress1', url: 'http://192.168.1.1:9527', token: '', type: 'honk' });
    state = createState();
    fetchMock = mockHonkFetch(() => state);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('HONK_USAGE_MIN_INTERVAL_MS', '0');
    app = await createApp({ port: 0, db, realtimeStore: new RealtimeStore(), autoListen: false });
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    cleanup();
  });

  it('validates parameters, backend type and range before sampling', async () => {
    expect((await app.inject(route('honk-usage'))).statusCode).toBe(400);
    expect((await app.inject(route('honk-usage?backendId=9999&start=2026-12-20T10:00:00Z&end=2026-12-20T11:00:00Z'))).statusCode).toBe(404);
    expect((await app.inject(route('honk-usage?backendId=' + backendId + '&start=2026-12-20T10:00:00Z&end=2027-02-01T00:00:00Z'))).statusCode).toBe(400);
    expect((await app.inject(route('honk-usage?backendId=' + backendId + '&start=bad&end=2026-12-20T11:00:00Z'))).statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    const clash = db.createBackend({ name: 'clash', url: 'http://127.0.0.1:9090', token: '', type: 'clash' });
    expect((await app.inject(route(`honk-usage?backendId=${clash}&start=2026-12-20T10:00:00Z&end=2026-12-20T11:00:00Z`))).statusCode).toBe(409);
    expect((await app.inject(route(`honk-usage/runtime?backendId=${clash}`))).statusCode).toBe(409);
  });

  it('reads paused history without refreshing upstream counters or runtime data', async () => {
    db.setBackendListening(backendId, false);
    expect((await app.inject(usageUrl())).json().partialReasons).toContain('paused');
    for (const path of ['honk-outbounds', 'honk-usage/runtime', 'honk-usage/traffic-history']) {
      expect((await app.inject(route(path + '?backendId=' + backendId))).statusCode).toBe(409);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('serves persisted airport × group breakdown, provider snapshots and runtime usage', async () => {
    const service = new HonkUsageService(db);
    await service.sample(db.getBackend(backendId)!);
    fetchMock.mockClear();
    const first = await app.inject(usageUrl());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      backendId,
      start: '2026-12-20T10:00:00.000Z',
      end: '2026-12-20T10:02:00.000Z',
      supported: true,
      rows: [],
      coverage: { start: '2026-12-20T10:00:00.000Z', end: '2026-12-20T10:02:00.000Z', expectedMinutes: 2, coveredMinutes: 1, complete: false },
    });
    incrementState(state);
    await service.sample(db.getBackend(backendId)!);
    const second = await app.inject(usageUrl('&provider=Airport1&group=gemini&source=connection'));
    expect(second.statusCode).toBe(200);
    expect(second.headers['cache-control']).toBe('no-store');
    expect(second.json()).toMatchObject({
      backendId, reset: false, partial: true,
      rows: expect.arrayContaining([
        expect.objectContaining({ provider: 'Airport1', group: 'gemini', source: 'connection', upload: 60, download: 100 }),
        expect.objectContaining({ provider: 'Airport1', group: 'gemini', source: 'connection', upload: 10, download: 20, attribution: 'partial' }),
      ]),
    });
    const all = await app.inject(usageUrl());
    expect(all.statusCode).toBe(200);
    expect(all.json()).toMatchObject({
      coverage: { expectedMinutes: 2, coveredMinutes: 2, complete: true },
      unknown: { upload: 12, download: 23 },
      ambiguous: { upload: 1, download: 2 },
      providers: expect.arrayContaining([expect.objectContaining({ provider: 'Airport1', providerId: 'p1' })]),
      nodes: expect.arrayContaining([expect.objectContaining({ id: 'n1', provider: 'Airport1' })]),
    });
    const runtime = await app.inject(route(`honk-usage/runtime?backendId=${backendId}&granularity=day&tzOffsetMinutes=480`));
    expect(runtime.statusCode).toBe(200);
    expect(runtime.json()).toMatchObject({
      granularity: 'day', tz_offset_minutes: 480, retention_days: 90,
      buckets: [{ bucket_start: '2026-12-20T00:00:00Z', date: '2026-12-20', upload_bytes: '100', download_bytes: '900' }],
    });
    const traffic = await app.inject(route(`honk-usage/traffic-history?backendId=${backendId}&windowSeconds=60&maxPoints=10`));
    expect(traffic.statusCode).toBe(200);
    expect(traffic.json()).toMatchObject({
      window_seconds: 60, sampled_every_seconds: 1, peak_upload_bytes_per_second: '5',
      samples: [{ sampled_at: '2026-12-20T09:59:59Z', upload_bytes_per_second: '5', connections: 2 }],
    });
  });
});
