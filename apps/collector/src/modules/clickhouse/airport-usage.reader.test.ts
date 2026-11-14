import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClickHouseReader } from './clickhouse.reader.js';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe('ClickHouse airport attribution', () => {
  it('uses escaped exact exit nodes and half-open hours and normalizes numeric results', async () => {
    vi.stubEnv('CH_ENABLED', '1'); vi.stubEnv('CH_DATABASE', 'neko_master'); vi.stubEnv('STATS_QUERY_SOURCE', 'clickhouse');
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ data: [{ domain: 'x.test', sourceIP: '192.168.1.2', bytes: '12' }] }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await new ClickHouseReader().getAirportUsage(7, ["A'_%"], '2026-11-10T15:00:00.000Z', '2026-11-11T15:00:00.000Z'))
      .toEqual([{ domain: 'x.test', sourceIP: '192.168.1.2', bytes: 12, totalBytes: 12 }]);
    const sql = String(fetchMock.mock.calls[0][1].body);
    expect(sql).toContain('backend_id = 7');
    expect(sql).toContain("minute >= toDateTime('2026-11-10 15:00:00')");
    expect(sql).toContain("minute < toDateTime('2026-11-11 15:00:00')");
    expect(sql).toContain("IN ('A''_%')"); expect(sql).not.toContain('LIKE');
    // Positional grouping: `AS domain` must not be referenced by name (cyclic alias).
    expect(sql).toContain('GROUP BY 1, source_ip'); expect(sql).not.toContain('GROUP BY if(domain');
  });

  it('chunks long node lists instead of building one oversized IN clause', async () => {
    vi.stubEnv('CH_ENABLED', '1'); vi.stubEnv('CH_DATABASE', 'neko_master'); vi.stubEnv('STATS_QUERY_SOURCE', 'clickhouse');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ data: [{ domain: 'a.test', sourceIP: '10.0.0.1', bytes: '10' }] }))
      .mockResolvedValueOnce(Response.json({ data: [{ domain: 'a.test', sourceIP: '10.0.0.1', bytes: '5' }, { domain: 'b.test', sourceIP: '10.0.0.1', bytes: '7' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const nodes = Array.from({ length: 501 }, (_, index) => `node-${index}`);
    const rows = await new ClickHouseReader().getAirportUsage(7, nodes, '2026-11-10T15:00:00.000Z', '2026-11-11T15:00:00.000Z');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Rows are merged across chunks and the full total is preserved.
    expect(rows).toEqual([{ domain: 'a.test', sourceIP: '10.0.0.1', bytes: 15, totalBytes: 22 }, { domain: 'b.test', sourceIP: '10.0.0.1', bytes: 7, totalBytes: 22 }]);
  });
});
