import type Database from 'better-sqlite3';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestBackend, createTestDatabase } from '../../__tests__/helpers.js';
import { realtimeStore } from '../realtime/realtime.store.js';
import { ClickHouseReader } from '../clickhouse/clickhouse.reader.js';
import { StatsService } from './stats.service.js';
import statsController from './stats.controller.js';
import { DAY, HOUR, MINUTE, parseDashboardRange, planDashboardRange } from './dashboard-range.js';
import { createClassifier } from './service-classifier.js';
import { ServiceJobs } from './service-usage.service.js';
import { dashboardSQL } from './dashboard-sqlite.js';

const at = Date.parse('2026-10-09T15:58:00Z');
const iso = (t: number) => new Date(t).toISOString();
const range = { start: iso(at), end: iso(at + 5 * MINUTE) };
const baseline = { start: iso(at - DAY), end: iso(at - DAY + 5 * MINUTE) };
const row = { domain: 'api.openai.com', ip: '192.0.2.1', chain: 'Node > Group', chains: ['Node', 'Group'],
  rule: 'RuleSet', rulePayload: 'AI', upload: 1440, download: 1, sourceIP: '192.0.2.4', timestampMs: at };

describe('dashboard boundaries and classifier', () => {
  it('normalizes timezone offsets, clips expired edges and never expands a partial minute', () => {
    expect(parseDashboardRange('2026-10-09T23:58:00+08:00', '2026-10-10T00:03:00+08:00')).toEqual(range);
    expect(() => parseDashboardRange('2026-02-30T00:00:00Z', range.end)).toThrow();
    expect(planDashboardRange(range, at + DAY, at + HOUR).effective).toBeNull();
    const long = { ...range, end: iso(at + 8 * HOUR) };
    expect(planDashboardRange(long, at + DAY, at + 10 * HOUR).effective).toEqual({
      start: '2026-10-09T16:00:00.000Z', end: '2026-10-09T23:00:00.000Z',
    });
    expect(planDashboardRange({ ...range, end: iso(at + 6 * HOUR) }).segments.map(x => x.unit)).toEqual(['minute']);
    expect(planDashboardRange(long).segments.map(x => x.unit)).toEqual(['minute', 'hour', 'minute']);
    expect(planDashboardRange(range, at + 59999).effective).toBeNull();
    expect(planDashboardRange({ start: iso(at + 2), end: iso(at + MINUTE) }).effective).toBeNull();
  });

  it('matches only one service with exclusions, longest suffix, IDN, exact overrides and conflicts', () => {
    const { classify, version } = createClassifier([
      { domain: 'api.openai.com', exact: true, service: 'claude' },
      { domain: '冲突.测试', service: 'github' }, { domain: '冲突.测试', service: 'steam' },
      { domain: '例子.测试', service: 'netflix', exclude: ['ads.例子.测试'] },
    ]);
    expect(version).not.toBe(createClassifier().version);
    expect(classify('API.openai.com.')).toMatchObject({ service: 'claude', confidence: 'exact' });
    expect(classify('other.api.openai.com').service).toBe('chatgpt');
    expect(classify('grok.x.com').service).toBe('grok');
    expect(classify('release-assets.githubusercontent.com').service).toBe('downloads');
    expect(classify('冲突.测试').reason).toBe('ambiguous');
    expect(classify('xn--fsqu00a.xn--0zwm56d').service).toBe('netflix');
    for (const domain of ['ads.例子.测试', 'someopenai.com', 'openai.com.fake', 'a.cloudfront.net', '::1', '127.0.0.1', '']) {
      expect(classify(domain).service).toBe('unknown');
    }
  });
});

describe('dashboard stats', () => {
  let fixture: ReturnType<typeof createTestDatabase>;
  let id: number;
  let service: StatsService;
  beforeEach(() => {
    fixture = createTestDatabase();
    id = createTestBackend(fixture.db);
    service = new StatsService(fixture.db, realtimeStore);
    fixture.db.batchUpdateTrafficStats(id, [
      row,
      { ...row, sourceIP: '192.0.2.5', timestampMs: at + MINUTE, chains: ['DIRECT'], domain: 'unknown.test', upload: 200 },
      { ...row, sourceIP: '192.0.2.5', timestampMs: at - DAY, chains: ['Group'], upload: 180 },
      { ...row, timestampMs: at + 5 * MINUTE, upload: 5000 },
    ]);
    fixture.db.batchUpdateTrafficStats(createTestBackend(fixture.db, 'other'), [row]);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); fixture.cleanup(); });

  it('isolates backend and upper bound, preserves raw rule and does not invent growth for missing devices', async () => {
    const result = await service.getPeakAttributionWithRouting(id, range, 'upload', 1, baseline);
    expect(result.data).toMatchObject({ totals: { upload: 1640 }, residual: { upload: 200 }, growth: 1460,
      leaders: [{ sourceIP: row.sourceIP, growth: null }], growthLeaders: [{ growth: 20 }], residualGrowth: 1440,
      byPath: [{ group: 'Group', leaf: 'Node', matchedRule: 'RuleSet', rulePayload: 'AI', provider: null }] });
    expect(result.data?.leaders[0].share).toBeCloseTo(0.878);
    expect((await service.getPeakAttributionWithRouting(id, baseline, 'upload', 5)).data?.byPath[0].leaf).toBeNull();
    expect(result.persistedThrough).toBeNull();
  });

  it('attributes only a single continuously observed inventory across the entire path interval', async () => {
    const repo = fixture.db.repos.honkUsage;
    const end = Date.parse(range.end);
    const entry: [string, string, string, string] = ['node', 'Node', 'id-1', 'Provider'];
    const path = async () => (await service.getPeakAttributionWithRouting(id, range, 'upload', 1)).data?.byPath[0];
    repo.observeInventory(id, at, [entry], HOUR);
    expect((await path())?.provider).toBeNull();
    repo.observeInventory(id, end, [entry], HOUR);
    expect(await path()).toMatchObject({ provider: 'Provider', providerId: 'id-1', attribution: 'mapped' });
    const next = { start: range.start, end: iso(end + MINUTE) };
    repo.observeInventory(id, end + MINUTE, [['node', 'Node', 'id-2', 'Provider']], HOUR);
    const changed = await service.getPeakAttributionWithRouting(id, next, 'upload', 1);
    expect(changed.data?.byPath[0].provider).toBeNull();
    fixture.db.deleteBackendData(id);
    const [sample] = changed.data!.byPath;
    repo.attachInventory(id, range, [sample]);
    expect(sample.provider).toBeNull();
  });

  it('does not bridge a pause, duplicate name or missing poll in provider history', async () => {
    const repo = fixture.db.repos.honkUsage;
    const entry: [string, string, string, string] = ['node', 'Node', 'id', 'Provider'];
    const path = (await service.getPeakAttributionWithRouting(id, range, 'upload', 1)).data!.byPath[0];
    repo.observeInventory(id, at, [entry], HOUR);
    repo.clearOutboundBaseline(id);
    repo.observeInventory(id, at + MINUTE, [entry], HOUR);
    repo.observeInventory(id, at + 5 * MINUTE, [entry], MINUTE);
    repo.attachInventory(id, range, [path]);
    expect(path.provider).toBeNull();
    repo.observeInventory(id, at + 6 * MINUTE, [['node', 'Node', '', '']], HOUR);
    repo.observeInventory(id, at + 7 * MINUTE, [['node', 'Node', '', '']], HOUR);
    repo.attachInventory(id, { start: iso(at + 6 * MINUTE), end: iso(at + 7 * MINUTE) }, [path]);
    expect(path.attribution).toBe('ambiguous');
  });

  it('classifies the full range in a read-only worker and delays details', async () => {
    const summary = await service.getServiceUsageWithRouting(id, range);
    expect(summary.data).toMatchObject({ totals: { upload: 1640 }, unknown: { upload: 200 } });
    expect(summary.data?.services.reduce((sum, item) => sum + item.upload, 0)).toBe(1640);
    expect(summary.data?.categories.reduce((sum, item) => sum + item.upload, 0)).toBe(1640);
    const detail = await service.getServiceDetailsWithRouting(id, range, 'chatgpt', 5);
    const scoped = await service.getServiceDetailsWithRouting(id, range, 'chatgpt', 5, '192.0.2.5');
    expect(scoped.data).toBeNull();
    expect(detail.data).toMatchObject({ devices: [{ sourceIP: row.sourceIP, upload: 1440 }],
      byPath: [{ group: 'Group', leaf: 'Node', confidence: 'suffix', reason: 'domain' }] });
  });

  it('discloses pending service results and resumes a single aggregation', async () => {
    const jobs = new ServiceJobs();
    const load = vi.fn(() => service.getServiceUsageWithRouting(id, range));
    expect(await jobs.read('one', id, range, load, false, 1)).toMatchObject({ state: 'building', backendId: id });
    const complete = await jobs.read('one', id, range, load, true);
    expect(complete).toMatchObject({ data: { totals: { upload: 1640 } } });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('uses bounded indexes and avoids double counting at hour transitions', async () => {
    const long = { start: iso(at), end: iso(at + 7 * HOUR) };
    const plan = planDashboardRange(long);
    const { sql, params } = dashboardSQL({ filename: '', backendId: id, plan, query: { kind: 'egress' } });
    const db = (fixture.db as unknown as { db: Database.Database }).db;
    const explanation = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...params) as { detail: string }[];
    expect(explanation.filter(x => /SEARCH (hourly|minute)_dim_stats/.test(x.detail))).toHaveLength(3);
    const policy = await service.getPolicySeriesWithRouting(id, long, 3600);
    expect(policy.data?.rows.reduce((sum, item) => sum + item.upload, 0)).toBe(6640);
    expect(policy.data?.buckets.at(-1)?.state).toBe('unknown');
    expect((await service.getEgressBreakdownWithRouting(id, range, 'connection')).data)
      .toMatchObject({ direct: { upload: 200 }, proxy: { upload: 1440 } });
    expect((await service.getEgressBreakdownWithRouting(id, range, 'outbound')).coverage[0].state).toBe('unsupported');
  });

  it('reads only top-level outbound counters, tracks resets and preserves blocked attempts', async () => {
    const honk = fixture.db.createBackend({ type: 'honk', name: 'honk', token: '', url: 'http://127.0.0.1:8080' });
    const repo = fixture.db.repos.honkUsage;
    const minute = range.start.slice(0, 19);
    const base = { provider: '', policyGroup: 'A', outboundKind: 'group', attribution: 'unknown',
      source: 'outbound' as const, upload: 1024, download: 0, connections: 2, resets: 0 };
    repo.addUsage(honk, minute, [base, { ...base, outboundKind: 'node' }, { ...base, source: 'connection' },
      { ...base, outboundKind: 'builtin', policyGroup: 'DIRECT', upload: 7 },
      { ...base, outboundKind: 'builtin', policyGroup: 'REJECT', upload: 0 },
      { ...base, outboundKind: 'builtin', policyGroup: 'DNS', upload: 4 }]);
    repo.recordCoverage(honk, { minute, observedAt: range.start, status: 'partial', reset: true, partial: true, reason: 'counter-reset' });
    const result = await service.getEgressBreakdownWithRouting(honk, range, 'outbound');
    expect(result.data).toMatchObject({ proxy: { upload: 1024 }, direct: { upload: 7 }, blockedCount: 2, other: { upload: 4 } });
    expect(result.coverage[0]).toMatchObject({ state: 'partial', observed: 1, expected: 5, unit: 'minute' });
    expect(result.coverage[0].reasons).toContain('counter_reset');
  });

  it('matches legacy hour ordering, trims purged minute edges, and retains the intervening hour', async () => {
    const repo = fixture.db.repos.timeseries;
    const legacy = repo.getHourlyPolicyGroups(id, 24, at);
    expect(await service.getHourlyPolicyGroupsWithRouting(id, 24, at)).toEqual(legacy);
    const db = (fixture.db as unknown as { db: Database.Database }).db;
    db.prepare('DELETE FROM minute_dim_stats WHERE backend_id = ?').run(id);
    const five = await service.getPolicySeriesWithRouting(id, range, 60);
    expect(five.effective).toBeNull();
    expect(five.coverage[0].reasons).toContain('minutes_expired');
    const long = { ...range, end: iso(at + 2 * HOUR) };
    const policy = await service.getPolicySeriesWithRouting(id, long, 3600);
    expect(policy.effective).toEqual({ start: iso(at + 2 * MINUTE), end: iso(at + 62 * MINUTE) });
    expect(policy.data?.rows.map(r => r.upload)).toEqual([5000]);
    const fallback = await service.getPolicySeriesWithRouting(id, long, 300);
    expect(fallback.bucketSeconds).toBe(3600);
    expect(fallback.data).toEqual(policy.data);
    expect(fallback.coverage[0].reasons).toContain('hourly_fallback');
  });

  it('invalidates the closed service cache after late writes and counts all domains before ranking', async () => {
    const first = await service.getServiceUsageWithRouting(id, range);
    expect(first.data?.totals.upload).toBe(1640);
    const more = Array.from({ length: 50 }, (_, i) => ({ ...row, domain: i + '.github.com', upload: 100 }));
    fixture.db.batchUpdateTrafficStats(id, more);
    const fresh = await service.getServiceUsageWithRouting(id, range);
    expect(fresh.data?.services[0]).toMatchObject({ service: 'github', upload: 5000 });
    const cached = await service.getServiceUsageWithRouting(id, range);
    expect(cached).toEqual(fresh);
    vi.stubEnv('FLOWLENS_SERVICE_RULES', JSON.stringify([{ service: 'claude', domain: 'api.openai.com', exact: true }]));
    const reclassified = await service.getServiceUsageWithRouting(id, range);
    expect(reclassified.data?.classificationVersion).not.toBe(fresh.data?.classificationVersion);
    expect(reclassified.data?.services.some(s => s.service === 'claude')).toBe(true);
  });

  it('matches aggregate and path projections from CH-only mode including string counters', async () => {
    const expected = await service.getPeakAttributionWithRouting(id, range, 'download', 5);
    vi.stubEnv('CH_ENABLED', '1');
    vi.stubEnv('CH_WRITE_ENABLED', '1');
    vi.stubEnv('CH_ONLY_MODE', '1');
    vi.stubEnv('STATS_QUERY_SOURCE', 'sqlite');
    const facts = [
      { bucket: 0, chain: row.chain, rule: 'Group', upload: '1440', download: '1', source_ip: row.sourceIP,
        domain: row.domain, ip: row.ip, matched_rule: row.rule, rule_payload: row.rulePayload, connections: '1' },
      { bucket: 0, chain: 'DIRECT', rule: 'RuleSet(AI)', upload: '200', download: '1', source_ip: '192.0.2.5',
        domain: 'unknown.test', ip: row.ip, matched_rule: row.rule, rule_payload: row.rulePayload, connections: '1' },
    ];
    const mock = vi.fn().mockImplementation(() => Promise.resolve(Response.json({ data: facts })));
    vi.stubGlobal('fetch', mock);
    const ch = new StatsService(fixture.db, realtimeStore);
    expect((await ch.getPeakAttributionWithRouting(id, range, 'download', 5)).data).toEqual(expected.data);
    expect((await ch.getServiceUsageWithRouting(id, range)).data?.totals.upload).toBe(1640);
    expect((await ch.getServiceDetailsWithRouting(id, range, 'chatgpt', 5)).data?.byPath[0].leaf).toBe('Node');
    expect((await ch.getEgressBreakdownWithRouting(id, range, 'connection')).data?.direct.upload).toBe(200);
    expect(mock).toHaveBeenCalledTimes(4);
  });

  it('validates routes, permissions and bucket counts', async () => {
    const app = Fastify();
    let showcase = false;
    Object.assign(app, { statsService: service, authService: { isShowcaseMode: () => showcase } });
    await app.register(statsController);
    const request = (path: string, options = '') => app.inject({ url: '/' + path + '?backendId=' + id + '&' + new URLSearchParams(range) + options });
    try {
      expect((await request('policy-series', '&bucketSeconds=60')).json().data.buckets).toHaveLength(5);
      expect((await request('policy-series', '&bucketSeconds=10')).statusCode).toBe(400);
      expect((await request('peak-attribution', '&direction=x')).statusCode).toBe(400);
      expect((await request('peak-attribution', '&direction=upload&baselineStart=' + range.start + '&baselineEnd=' + range.end)).statusCode).toBe(400);
      expect((await request('egress-breakdown', '&source=all')).statusCode).toBe(400);
      expect((await request('services/details', '&service=__proto__')).statusCode).toBe(400);
      showcase = true;
      expect((await request('peak-attribution', '&direction=upload')).statusCode).toBe(403);
      expect((await request('services/details', '&service=github')).statusCode).toBe(403);
      expect((await request('services')).statusCode).toBe(403);
    } finally { await app.close(); }
  });

  it('matches CH UTC policy projections and distinguishes empty CH, strict failure and reduced writes', async () => {
    const sqlite = await service.getPolicySeriesWithRouting(id, range, 60);
    vi.stubEnv('CH_ENABLED', '1');
    vi.stubEnv('STATS_QUERY_SOURCE', 'auto');
    const ch = new StatsService(fixture.db, realtimeStore);
    const mock = vi.fn().mockResolvedValueOnce(Response.json({ data: [
      { bucket: at / 1000, chain: row.chain, rule: 'Group', upload: '1440', download: '1' },
      { bucket: at / 1000 + 60, chain: 'DIRECT', rule: 'Match', upload: '200', download: '1' },
    ] })).mockResolvedValueOnce(Response.json({ data: [] })).mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', mock);
    expect((await ch.getPolicySeriesWithRouting(id, range, 60)).data).toEqual(sqlite.data);
    expect(mock.mock.calls[0][1].body).toContain("minute < toDateTime('2026-10-09 16:03:00')");
    expect(mock.mock.calls[0][1].body).toContain('traffic_detail_buffer');
    expect((await ch.getEgressBreakdownWithRouting(id, range, 'connection')).data).toBeNull();
    expect((await ch.getPolicySeriesWithRouting(id, range, 60)).data).toEqual(sqlite.data);
    vi.stubEnv('CH_WRITE_ENABLED', '1');
    await expect(ch.getPolicySeriesWithRouting(id, range, 60)).rejects.toThrow('unavailable');
    vi.stubEnv('CH_STRICT_STATS', '1');
    vi.spyOn(ClickHouseReader.prototype, 'dashboardFacts').mockResolvedValue(null);
    await expect(new StatsService(fixture.db, realtimeStore).getHourlyPolicyGroupsWithRouting(id, 24)).rejects.toThrow('CH_STRICT_STATS');
  });
});
