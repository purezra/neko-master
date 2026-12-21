import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createTestDatabase, createTestBackend } from '../../__tests__/helpers.js';
import type { StatsDatabase } from '../../modules/db/db.js';

describe('TimeseriesRepository daily trend buckets', () => {
  let db: StatsDatabase;
  let cleanup: () => void;
  let backendId: number;
  const start = '2026-10-07T00:00:00Z';
  const end = '2026-10-10T00:00:00Z';

  beforeEach(() => {
    ({ db, cleanup } = createTestDatabase());
    backendId = createTestBackend(db);
  });

  afterEach(() => {
    cleanup();
  });

  function writeTraffic(hour: string, upload = 10, download = 20, targetBackendId = backendId): void {
    db.batchUpdateTrafficStats(targetBackendId, [{
      domain: 'example.com',
      ip: '1.2.3.4',
      chain: 'DIRECT',
      chains: ['DIRECT'],
      rule: 'Match',
      rulePayload: '',
      upload,
      download,
      timestampMs: Date.parse(`${hour}Z`),
    }]);
  }

  function queryTrend(bucketMinutes = 1440, tzOffsetMinutes?: number) {
    return db.repos.timeseries.getTrafficTrendAggregated(
      backendId, 4320, bucketMinutes, start, end, tzOffsetMinutes,
    );
  }

  it.each([
    [480, '2026-10-08T16:00:00'],
    [330, '2026-10-08T18:30:00'],
    [-300, '2026-10-08T05:00:00'],
    [-210, '2026-10-08T03:30:00'],
  ])('returns the UTC start of the local day for offset %i', (offset, time) => {
    writeTraffic('2026-10-08T20:00:00');

    expect(queryTrend(1440, offset)).toEqual([{ time, upload: 10, download: 20 }]);
  });

  it('preserves the UTC bucket and serialized output when the offset is omitted or zero', () => {
    writeTraffic('2026-10-08T20:00:00');
    const expected = [{ time: '2026-10-08T00:00:00', upload: 10, download: 20 }];

    expect(queryTrend()).toEqual(expected);
    expect(JSON.stringify(queryTrend(1440, 0))).toBe(JSON.stringify(expected));
  });

  it('splits at local midnight, sums each day, and isolates backends', () => {
    writeTraffic('2026-10-08T15:00:00', 1, 2);
    writeTraffic('2026-10-08T16:00:00', 3, 4);
    writeTraffic('2026-10-08T20:00:00', 5, 6);
    const otherBackendId = createTestBackend(db, 'other-backend');
    writeTraffic('2026-10-08T20:00:00', 100, 200, otherBackendId);

    expect(queryTrend(1440, 480)).toEqual([
      { time: '2026-10-07T16:00:00', upload: 1, download: 2 },
      { time: '2026-10-08T16:00:00', upload: 8, download: 10 },
    ]);
  });

  it('uses daily boundaries for buckets larger than one day', () => {
    writeTraffic('2026-10-08T20:00:00');

    expect(queryTrend(2880, 480)).toEqual([
      { time: '2026-10-08T16:00:00', upload: 10, download: 20 },
    ]);
  });

  it.each([1, 5, 60, 120, 1439])('ignores offsets for %i-minute buckets', (bucketMinutes) => {
    writeTraffic('2026-10-08T20:00:00');
    const withoutOffset = queryTrend(bucketMinutes);

    expect(withoutOffset).toHaveLength(1);
    expect(JSON.stringify(queryTrend(bucketMinutes, 480))).toBe(JSON.stringify(withoutOffset));
    expect(JSON.stringify(queryTrend(bucketMinutes, -210))).toBe(JSON.stringify(withoutOffset));
  });

  it('keeps UTC hour bounds consistent across minute and hourly buckets near range end', () => {
    // Near the end of the UTC range: local-timezone parsing of Z-less UTC keys
    // on UTC+8 hosts shifts endHour backward by 8h and drops this traffic.
    writeTraffic('2026-10-07T02:00:00', 10, 20);
    writeTraffic('2026-10-09T20:00:00', 30, 40);
    writeTraffic('2026-10-09T23:00:00', 50, 60);

    for (const bucketMinutes of [5, 60, 360, 1440]) {
      const points = queryTrend(bucketMinutes, 480);
      const totalUpload = points.reduce((sum, p) => sum + p.upload, 0);
      const totalDownload = points.reduce((sum, p) => sum + p.download, 0);
      expect(totalUpload, `upload mismatch for bucket=${bucketMinutes}`).toBe(90);
      expect(totalDownload, `download mismatch for bucket=${bucketMinutes}`).toBe(120);
    }

    const rawTrend = db.repos.timeseries.getTrafficTrend(backendId, 4320, start, end);
    expect(rawTrend.reduce((sum, p) => sum + p.upload, 0)).toBe(90);
    expect(rawTrend.reduce((sum, p) => sum + p.download, 0)).toBe(120);
  });

  // The ClickHouse daily-trend reader buckets minute rows with
  // intDiv(unix(minute) - start, 86400). Hour-aligned bounds must make the
  // hourly SQLite path produce the identical buckets and totals.
  it('keeps domain daily buckets aligned with a minute-grain scan', () => {
    const rangeStart = '2026-10-07T00:00:00Z';
    const rangeEnd = '2026-10-10T00:00:00Z';
    writeTraffic('2026-10-06T23:59:00', 1000, 1000); // before the window
    writeTraffic('2026-10-07T00:00:00', 1, 2);       // first included minute
    writeTraffic('2026-10-09T23:59:00', 3, 4);       // last included minute
    writeTraffic('2026-10-10T00:00:00', 2000, 2000); // exactly at the exclusive end

    const hourly = db.repos.timeseries.getEntityDailyTotals(backendId, 'domain', 'example.com', rangeStart, rangeEnd);
    // Same bucket formula and bounds as clickhouse.reader.getEntityDailyTotals.
    const minuteGrain = (db as unknown as { db: import('better-sqlite3').Database }).db.prepare(`SELECT CAST((strftime('%s', minute) - ?) / 86400 AS INTEGER) AS bucket,
      SUM(upload) AS upload, SUM(download) AS download FROM minute_dim_stats
      WHERE backend_id = ? AND minute >= ? AND minute < ? AND domain = ? GROUP BY bucket ORDER BY bucket`)
      .all(Date.parse(rangeStart) / 1000, backendId, rangeStart.slice(0, 16), rangeEnd.slice(0, 16), 'example.com');

    expect(hourly).toEqual(minuteGrain);
    expect(hourly.reduce((sum, point) => sum + point.upload, 0)).toBe(4);
    expect(hourly.reduce((sum, point) => sum + point.download, 0)).toBe(6);
  });

  it('returns top entity chain breakdowns and country lastSeen', () => {
    const ts = Date.parse('2026-10-09T14:10:00Z');
    db.batchUpdateTrafficStats(backendId, [
      { domain: 'a.test', ip: '1.1.1.1', chain: 'NodeA > Group', chains: ['NodeA', 'Group'], rule: 'Group', rulePayload: '', upload: 10, download: 40, timestampMs: ts },
      { domain: 'a.test', ip: '1.1.1.2', chain: 'NodeB > Group', chains: ['NodeB', 'Group'], rule: 'Group', rulePayload: '', upload: 5, download: 20, timestampMs: ts },
      { domain: 'b.test', ip: '2.2.2.2', chain: 'NodeA > Group', chains: ['NodeA', 'Group'], rule: 'Other', rulePayload: '', upload: 100, download: 300, timestampMs: ts },
    ]);
    const start = '2026-10-09T14:00:00Z';
    const end = '2026-10-09T15:00:00Z';
    const domains = db.repos.timeseries.getEntityChainStats(backendId, 'domain', 1, start, end);
    expect(domains).toEqual([
      { entity: 'b.test', chain: 'NodeA > Group', totalUpload: 100, totalDownload: 300, totalConnections: 1, lastSeen: '2026-10-09T14:10:00' },
    ]);
    const rules = db.repos.timeseries.getEntityChainStats(backendId, 'rule', 5, start, end);
    expect(rules).toHaveLength(2);
    expect(rules.find(row => row.chain === 'NodeB > Group')).toMatchObject({ entity: 'Group', totalUpload: 5, totalDownload: 20 });

    const raw = (db as unknown as { db: import('better-sqlite3').Database }).db;
    raw.prepare(`INSERT INTO minute_country_stats (backend_id, minute, country, country_name, continent, upload, download, connections)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(backendId, '2026-10-09T14:00:00', 'US', 'United States', 'NA', 10, 20, 1);
    const countries = db.repos.country.getCountryStats(backendId, 10, start, end);
    expect(countries).toEqual([
      expect.objectContaining({ country: 'US', lastSeen: '2026-10-09T14:00:00' }),
    ]);
  });

  it('aggregates last 24 hours by top-level policy group from chain tail', () => {
    const nowMs = Date.parse('2026-10-09T15:30:00Z');
    db.batchUpdateTrafficStats(backendId, [
      {
        domain: 'api.openai.com', ip: '1.1.1.1',
        chain: 'JP-01 > jp_a1 > openai', chains: ['JP-01', 'jp_a1', 'openai'],
        rule: 'honk(openai)', rulePayload: '', upload: 100, download: 400,
        timestampMs: Date.parse('2026-10-09T14:10:00Z'),
      },
      {
        domain: 'chat.openai.com', ip: '1.1.1.2',
        chain: 'SG-01 > sg_a1 > openai', chains: ['SG-01', 'sg_a1', 'openai'],
        rule: 'honk(openai)', rulePayload: '', upload: 50, download: 150,
        timestampMs: Date.parse('2026-10-09T14:40:00Z'),
      },
      {
        domain: 'cn.example.com', ip: '2.2.2.2',
        chain: 'DIRECT', chains: ['DIRECT'],
        rule: 'honk(domain(geosite: cn))', rulePayload: '', upload: 30, download: 70,
        timestampMs: Date.parse('2026-10-09T15:05:00Z'),
      },
    ]);

    const result = db.repos.timeseries.getHourlyPolicyGroups(backendId, 24, nowMs);
    expect(result.hours).toHaveLength(24);
    expect(result.hours[0]).toBe('2026-10-08T16:00:00.000Z');
    expect(result.hours[23]).toBe('2026-10-09T15:00:00.000Z');
    expect(result.rows).toEqual([
      { hour: '2026-10-09T14:00:00.000Z', group: 'openai', upload: 150, download: 550 },
      { hour: '2026-10-09T15:00:00.000Z', group: 'DIRECT', upload: 30, download: 70 },
    ]);
  });
});
