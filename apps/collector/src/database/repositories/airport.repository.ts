import type { AirportUsageSnapshot } from '@neko-master/shared';
import { BaseRepository } from './base.repository.js';

export class AirportRepository extends BaseRepository {
  save(backendId: number, providers: Array<{ name: string; snapshot: AirportUsageSnapshot }>): void {
    const statement = this.db.prepare(`INSERT INTO airport_usage_snapshots
      (backend_id, provider, hour, observed_at, used, total, expire, nodes, ambiguous_nodes)
      VALUES (@backendId, @name, @hour, @observedAt, @used, @total, @expire, @nodes, @ambiguousNodes)
      ON CONFLICT(backend_id, provider, hour) DO UPDATE SET observed_at = excluded.observed_at,
        used = excluded.used, total = excluded.total, expire = excluded.expire,
        nodes = excluded.nodes, ambiguous_nodes = excluded.ambiguous_nodes`);
    this.db.transaction(() => {
      for (const { name, snapshot } of providers) statement.run({ backendId, name, ...snapshot,
        hour: snapshot.observedAt.slice(0, 13) + ':00:00', nodes: JSON.stringify(snapshot.nodes) });
    })();
  }

  history(backendId: number, start: string, end: string, provider?: string, includeNodes = true): Array<AirportUsageSnapshot & { name: string }> {
    const rows = this.db.prepare(`SELECT provider AS name, observed_at AS observedAt, used, total, expire,
      ${includeNodes ? 'nodes' : "'[]' AS nodes"}, ambiguous_nodes AS ambiguousNodes FROM airport_usage_snapshots
      WHERE backend_id = @backendId AND observed_at >= @start AND observed_at <= @end
      ${provider === undefined ? '' : 'AND provider = @provider'} ORDER BY observed_at, provider`)
      .all({ backendId, start, end, ...(provider === undefined ? {} : { provider }) }) as Array<Omit<AirportUsageSnapshot, 'nodes'> & { name: string; nodes: string }>;
    return rows.map(row => ({ ...row, nodes: JSON.parse(row.nodes) as string[] }));
  }

  /** Hour-keyed window (inclusive bounds): the drilldown contract, since a snapshot's hour never changes once written. */
  historyByHour(backendId: number, startHour: string, endHour: string, provider: string): Array<AirportUsageSnapshot & { name: string; hour: string }> {
    const rows = this.db.prepare(`SELECT provider AS name, hour, observed_at AS observedAt, used, total, expire,
      nodes, ambiguous_nodes AS ambiguousNodes FROM airport_usage_snapshots
      WHERE backend_id = @backendId AND provider = @provider AND hour >= @startHour AND hour <= @endHour
      ORDER BY hour, observed_at`)
      .all({ backendId, startHour, endHour, provider }) as Array<Omit<AirportUsageSnapshot, 'nodes'> & { name: string; hour: string; nodes: string }>;
    return rows.map(row => ({ ...row, nodes: JSON.parse(row.nodes) as string[] }));
  }

  usage(backendId: number, nodes: string[], start: string, end: string): Array<{ domain: string; sourceIP: string; bytes: number; totalBytes: number }> {
    if (!nodes.length) return [];
    const params: Record<string, string | number> = { backendId, start: start.slice(0, 19), end: end.slice(0, 19) };
    const placeholders = nodes.map((node, index) => { params[`node${index}`] = node; return `@node${index}`; });
    // Complete, half-open UTC hours: adjacent drilldowns never count the boundary twice.
    return this.db.prepare(`SELECT CASE WHEN domain != '' THEN domain ELSE ip END AS domain,
      source_ip AS sourceIP, SUM(upload + download) AS bytes, SUM(SUM(upload + download)) OVER () AS totalBytes
      FROM hourly_dim_stats WHERE backend_id = @backendId AND hour >= @start AND hour < @end
      AND TRIM(CASE WHEN INSTR(chain, ' > ') > 0 THEN SUBSTR(chain, 1, INSTR(chain, ' > ') - 1) ELSE chain END)
        IN (${placeholders.join(',')})
      GROUP BY CASE WHEN domain != '' THEN domain ELSE ip END, source_ip
      HAVING SUM(upload + download) > 0 ORDER BY bytes DESC, domain, sourceIP LIMIT 50`)
      .all(params) as Array<{ domain: string; sourceIP: string; bytes: number; totalBytes: number }>;
  }
}
