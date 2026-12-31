/**
 * Timeseries Repository
 *
 * Handles time-based traffic queries: hourly stats, today traffic,
 * traffic in range, traffic trend and aggregated trend.
 */
import type Database from 'better-sqlite3';
import type { HourlyStats, HourlyPolicyGroupRow, HourlyPolicyGroupsResponse, TrafficEntityDimension, DailyTrafficTotals, DeviceDailyTrafficTotals, EntityUsageRow, EntityChainDimension, EntityChainStatRow } from '@neko-master/shared';
import { getMinuteRetentionDays, needsHourlyFallback, useHourlyFacts } from '../../shared/utils/fact-table-routing.js';
import { BaseRepository } from './base.repository.js';
import { usageBreakdownSQL } from '../../modules/stats/usage-breakdown.js';
import type { FactResult } from '../../modules/stats/dashboard-facts.js';
import { DAY, HOUR, MINUTE, type DashboardPlan } from '../../modules/stats/dashboard-range.js';
import { egressRows, type FactQuery } from '../../modules/stats/dashboard-facts.js';
import { readDashboard, readDashboardAsync } from '../../modules/stats/dashboard-sqlite.js';

export class TimeseriesRepository extends BaseRepository {
  dashboardMinuteStart(backendId: number, now: number): number {
    const cutoff = Math.ceil((now - getMinuteRetentionDays() * DAY) / MINUTE) * MINUTE;
    // Retention may be disabled, or data imported from an older instance.
    const first = this.db.prepare('SELECT minute FROM minute_dim_stats WHERE backend_id = ? ORDER BY minute LIMIT 1')
      .get(backendId) as { minute: string } | undefined;
    return first ? Math.min(cutoff, Math.floor(Date.parse(first.minute + 'Z') / HOUR) * HOUR) : cutoff;
  }

  dashboardHourStart(backendId: number, cutoff: number): number {
    const first = this.db.prepare('SELECT hour FROM hourly_dim_stats WHERE backend_id = ? ORDER BY hour LIMIT 1')
      .get(backendId) as { hour: string } | undefined;
    const hour = Math.floor(cutoff / HOUR) * HOUR;
    return first ? Math.min(hour, Date.parse(first.hour + 'Z')) : hour;
  }

  private readonly dashboardCache = new Map<string, { expires: number; result: Promise<FactResult> }>();

  dashboardRevision() {
    return [this.db.prepare('SELECT total_changes()').pluck().get(), this.db.pragma('data_version', { simple: true })];
  }

  async dashboardFacts(backendId: number, plan: DashboardPlan, query: FactQuery) {
    const job = { filename: this.db.name, backendId, plan, query };
    const long = plan.effective && Date.parse(plan.effective.end) - Date.parse(plan.effective.start) > HOUR;
    const service = query.kind === 'services' || query.kind === 'details';
    if (!plan.effective || this.db.memory || (!long && !service)) return readDashboard(this.db, job);
    if (!service) return readDashboardAsync(job);

    // Coalesce identical requests. Both own writes and commits from another
    // connection invalidate closed windows, including late arrivals and clears.
    const key = JSON.stringify([backendId, plan.segments, query, this.dashboardRevision()]);
    const now = Date.now();
    const cached = this.dashboardCache.get(key);
    if (cached && cached.expires > now) return structuredClone(await cached.result);
    if (this.dashboardCache.size >= 32) this.dashboardCache.delete(this.dashboardCache.keys().next().value!);
    const result = readDashboardAsync(job);
    this.dashboardCache.set(key, { expires: now + 60_000, result });
    try {
      return structuredClone(await result);
    } catch (error: unknown) {
      this.dashboardCache.delete(key);
      throw error;
    }
  }

  outboundBreakdown(backendId: number, start: string, end: string) {
    const params = [backendId, start.slice(0, 19), end.slice(0, 19)];
    const rows = this.db.prepare(`SELECT policy_group AS chain, outbound_kind AS kind,
      SUM(upload) AS upload, SUM(download) AS download, SUM(connections) AS connections
      FROM honk_usage_minutes WHERE backend_id = ? AND minute >= ? AND minute < ?
      AND source = 'outbound' AND outbound_kind IN ('group', 'builtin')
      GROUP BY policy_group, outbound_kind`).all(...params) as Array<{
        chain: string; kind: string; upload: number; download: number; connections: number;
      }>;
    const coverage = this.db.prepare(`SELECT COUNT(*) AS observed, MAX(observed_at) AS latest,
      MAX(reset) AS reset, MAX(partial) AS partial FROM honk_usage_coverage
      WHERE backend_id = ? AND minute >= ? AND minute < ? AND status != 'error'`).get(...params) as {
        observed: number; latest: string | null; reset: number; partial: number;
      };
    return { data: egressRows(rows), coverage };
  }
  getEntityUsage(backendId: number, dimension: 'proxy' | 'country', value: string, start: string, end: string, metric: 'traffic' | 'connections'): EntityUsageRow[] {
    const resolved = this.resolveFactTable(backendId, start, end);
    const column = dimension === 'proxy'
      ? "TRIM(CASE WHEN INSTR(m.chain, ' > ') > 0 THEN SUBSTR(m.chain, 1, INSTR(m.chain, ' > ') - 1) ELSE m.chain END)"
      : "COALESCE(NULLIF(g.country, ''), 'UNKNOWN')";
    return this.db.prepare(usageBreakdownSQL(`SELECT m.source_ip, m.domain, m.upload, m.download, m.connections FROM ${resolved.table} m
      ${dimension === 'country' ? 'LEFT JOIN geoip_cache g ON m.ip = g.ip' : ''}
      WHERE m.backend_id = ? AND m.${resolved.timeCol} >= ? AND m.${resolved.timeCol} <= ? AND ${column} = ?`, metric))
      .all(backendId, resolved.startKey, resolved.endKey, value) as EntityUsageRow[];
  }

  getEntityChainStats(
    backendId: number,
    dimension: EntityChainDimension,
    limit: number,
    start: string,
    end: string,
  ): EntityChainStatRow[] {
    const resolved = this.resolveFactTable(backendId, start, end);
    const column = dimension === 'domain' ? 'domain' : dimension === 'ip' ? 'ip' : 'rule';
    const rows = this.db.prepare(`WITH top_entities AS (
      SELECT ${column} AS entity
      FROM ${resolved.table}
      WHERE backend_id = ? AND ${resolved.timeCol} >= ? AND ${resolved.timeCol} <= ?
        AND ${column} != '' AND chain != ''
      GROUP BY ${column}
      ORDER BY SUM(upload + download) DESC, ${column} ASC
      LIMIT ?
    )
    SELECT ${column} AS entity, chain,
      SUM(upload) AS totalUpload, SUM(download) AS totalDownload,
      SUM(connections) AS totalConnections, MAX(${resolved.timeCol}) AS lastSeen
    FROM ${resolved.table}
    WHERE backend_id = ? AND ${resolved.timeCol} >= ? AND ${resolved.timeCol} <= ?
      AND chain != '' AND ${column} IN (SELECT entity FROM top_entities)
    GROUP BY ${column}, chain
    ORDER BY entity ASC, SUM(upload + download) DESC, chain ASC`)
      .all(backendId, resolved.startKey, resolved.endKey, limit, backendId, resolved.startKey, resolved.endKey);
    return rows as EntityChainStatRow[];
  }

  getEntityDeviceDailyTotals(backendId: number, dimension: TrafficEntityDimension, value: string, start: string, end: string, sourceIP?: string): DeviceDailyTrafficTotals[] {
    const column = dimension === 'proxy'
      ? "TRIM(CASE WHEN INSTR(m.chain, ' > ') > 0 THEN SUBSTR(m.chain, 1, INSTR(m.chain, ' > ') - 1) ELSE m.chain END)"
      : dimension === 'country' ? "COALESCE(NULLIF(g.country, ''), 'UNKNOWN')" : 'm.domain';
    return this.db.prepare(`WITH daily AS (
      SELECT CAST((strftime('%s', m.hour) - ?) / 86400 AS INTEGER) AS bucket, m.source_ip AS sourceIP,
        SUM(m.upload) AS upload, SUM(m.download) AS download FROM hourly_dim_stats m
        ${dimension === 'country' ? 'LEFT JOIN geoip_cache g ON m.ip = g.ip' : ''}
        WHERE m.backend_id = ? AND m.hour >= ? AND m.hour < ? AND ${column} = ? ${sourceIP === undefined ? '' : 'AND m.source_ip = ?'}
        GROUP BY bucket, m.source_ip
      ), top_devices AS (SELECT sourceIP FROM daily GROUP BY sourceIP ORDER BY SUM(upload + download) DESC, sourceIP LIMIT 10)
      SELECT bucket, CASE WHEN sourceIP IN (SELECT sourceIP FROM top_devices) THEN sourceIP ELSE NULL END AS sourceIP,
        SUM(upload) AS upload, SUM(download) AS download FROM daily
      GROUP BY bucket, CASE WHEN sourceIP IN (SELECT sourceIP FROM top_devices) THEN sourceIP ELSE NULL END
      ORDER BY bucket, sourceIP`).all(Date.parse(start) / 1000, backendId,
        this.toHourKey(new Date(start)), this.toHourKey(new Date(end)), value, ...(sourceIP === undefined ? [] : [sourceIP])) as DeviceDailyTrafficTotals[];
  }

  getEntityDailyTotals(backendId: number, dimension: TrafficEntityDimension, value: string, start: string, end: string): DailyTrafficTotals[] {
    const table = dimension === 'country' ? 'hourly_country_stats' : 'hourly_dim_stats';
    // Match the overview's first-hop proxy aggregation without LIKE wildcards.
    const column = dimension === 'proxy'
      ? "TRIM(CASE WHEN INSTR(chain, ' > ') > 0 THEN SUBSTR(chain, 1, INSTR(chain, ' > ') - 1) ELSE chain END)"
      : dimension === 'country' ? 'country' : 'domain';
    return this.db.prepare(`SELECT CAST((strftime('%s', hour) - ?) / 86400 AS INTEGER) AS bucket,
      SUM(upload) AS upload, SUM(download) AS download
      FROM ${table} WHERE backend_id = ? AND hour >= ? AND hour < ? AND ${column} = ?
      GROUP BY bucket ORDER BY bucket`).all(Date.parse(start) / 1000, backendId,
        this.toHourKey(new Date(start)), this.toHourKey(new Date(end)), value) as DailyTrafficTotals[];
  }

  constructor(db: Database.Database) {
    super(db);
  }

  getHourlyStats(backendId: number, hours = 24, start?: string, end?: string): HourlyStats[] {
    const range = this.parseMinuteRange(start, end);
    if (range) {
      // hourly_stats is maintained in real-time — query it directly
      const startHour = this.toHourKey(new Date(start!));
      const endHour = this.toHourKey(new Date(end!));
      const stmt = this.db.prepare(`
        SELECT hour, upload, download, connections
        FROM hourly_stats
        WHERE backend_id = ? AND hour >= ? AND hour <= ?
        ORDER BY hour DESC
        LIMIT ?
      `);
      return stmt.all(backendId, startHour, endHour, hours) as HourlyStats[];
    }

    const stmt = this.db.prepare(`
      SELECT hour, upload, download, connections
      FROM hourly_stats
      WHERE backend_id = ?
      ORDER BY hour DESC
      LIMIT ?
    `);
    return stmt.all(backendId, hours) as HourlyStats[];
  }

  /**
   * Returns per-hour traffic grouped by top-level policy group (the final hop of
   * `chain`, falling back to `rule`) over the last `hours` complete UTC hours
   * ending at the current UTC hour.
   */
  getHourlyPolicyGroups(backendId: number, hours = 24, nowMs = Date.now()): HourlyPolicyGroupsResponse {
    const count = Math.min(48, Math.max(1, Math.trunc(hours)));
    const endHourMs = Math.floor(nowMs / 3_600_000) * 3_600_000;
    const startHourMs = endHourMs - (count - 1) * 3_600_000;
    const hourKeys: string[] = [];
    const hourIsos: string[] = [];
    for (let i = 0; i < count; i++) {
      const ms = startHourMs + i * 3_600_000;
      const iso = new Date(ms).toISOString();
      hourKeys.push(iso.slice(0, 13) + ':00:00');
      hourIsos.push(iso.slice(0, 13) + ':00:00.000Z');
    }

    const rawRows = this.db.prepare(`
      SELECT hour, chain, rule, SUM(upload) AS upload, SUM(download) AS download
      FROM hourly_dim_stats
      WHERE backend_id = ? AND hour >= ? AND hour <= ?
      GROUP BY hour, chain, rule
    `).all(backendId, hourKeys[0], hourKeys[hourKeys.length - 1]) as Array<{
      hour: string;
      chain: string;
      rule: string;
      upload: number;
      download: number;
    }>;

    const aggregated = new Map<string, HourlyPolicyGroupRow>();
    for (const row of rawRows) {
      const upload = Number(row.upload ?? 0);
      const download = Number(row.download ?? 0);
      if (upload <= 0 && download <= 0) continue;
      const chainParts = (row.chain || '').split(' > ').map(part => part.trim()).filter(Boolean);
      const group = chainParts.length > 0 ? chainParts[chainParts.length - 1] : (row.rule || 'DIRECT').trim() || 'DIRECT';
      const hourIso = row.hour.endsWith('Z') ? row.hour : `${row.hour}.000Z`;
      const key = `${hourIso}\u0000${group}`;
      const existing = aggregated.get(key);
      if (existing) {
        existing.upload += upload;
        existing.download += download;
      } else {
        aggregated.set(key, { hour: hourIso, group, upload, download });
      }
    }

    const rows = [...aggregated.values()].sort(
      (a, b) => a.hour.localeCompare(b.hour) || (b.upload + b.download) - (a.upload + a.download) || a.group.localeCompare(b.group),
    );
    return {
      start: hourIsos[0],
      end: new Date(endHourMs + 3_600_000).toISOString(),
      hours: hourIsos,
      rows,
    };
  }

  getTodayTraffic(backendId: number): { upload: number; download: number } {
    const today = new Date().toISOString().split('T')[0];
    const stmt = this.db.prepare(`
      SELECT COALESCE(SUM(upload), 0) as upload, COALESCE(SUM(download), 0) as download
      FROM hourly_stats
      WHERE backend_id = ? AND hour >= ?
    `);
    return stmt.get(backendId, today) as { upload: number; download: number };
  }

  getTrafficInRange(backendId: number, start?: string, end?: string): { upload: number; download: number } {
    const range = this.parseMinuteRange(start, end);
    if (!range) {
      return this.getTodayTraffic(backendId);
    }

    const startDate = new Date(start!);
    const endDate = new Date(end!);

    if (useHourlyFacts(this.db, backendId, startDate.getTime(), endDate.getTime())) {
      const stmt = this.db.prepare(`
        SELECT
          COALESCE(SUM(upload), 0) as upload,
          COALESCE(SUM(download), 0) as download
        FROM hourly_stats
        WHERE backend_id = ? AND hour >= ? AND hour <= ?
      `);
      return stmt.get(backendId, this.toHourKey(startDate), this.toHourKey(endDate)) as { upload: number; download: number };
    }

    const stmt = this.db.prepare(`
      SELECT
        COALESCE(SUM(upload), 0) as upload,
        COALESCE(SUM(download), 0) as download
      FROM minute_stats
      WHERE backend_id = ? AND minute >= ? AND minute <= ?
    `);
    return stmt.get(backendId, range.startMinute, range.endMinute) as { upload: number; download: number };
  }

  private toHourKeyFromMinuteKey(minuteKey: string): string {
    return `${minuteKey.slice(0, 13)}:00:00`;
  }

  getTrafficTrend(
    backendId: number,
    minutes = 30,
    start?: string,
    end?: string,
  ): Array<{ time: string; upload: number; download: number }> {
    const range = this.parseMinuteRange(start, end);
    const cutoff = new Date(Date.now() - minutes * 60 * 1000);
    const cutoffStr = cutoff.toISOString().slice(0, 16) + ':00';
    const startStr = range?.startMinute || cutoffStr;
    const endStr = range?.endMinute || this.toMinuteKey(new Date());

    if (useHourlyFacts(this.db, backendId, this.minuteKeyToDate(startStr).getTime(), this.minuteKeyToDate(endStr).getTime())) {
      const stmt = this.db.prepare(`
        SELECT hour as time, upload, download
        FROM hourly_stats
        WHERE backend_id = ? AND hour >= ? AND hour <= ?
        ORDER BY hour ASC
      `);
      return stmt.all(
        backendId,
        this.toHourKeyFromMinuteKey(startStr),
        this.toHourKeyFromMinuteKey(endStr),
      ) as Array<{ time: string; upload: number; download: number }>;
    }

    const stmt = this.db.prepare(`
      SELECT minute as time, upload, download
      FROM minute_stats
      WHERE backend_id = ? AND minute >= ? AND minute <= ?
      ORDER BY minute ASC
    `);
    return stmt.all(backendId, startStr, endStr) as Array<{ time: string; upload: number; download: number }>;
  }

  private resolveTrendStartMinute(minutes: number, start?: string, end?: string): string {
    const range = this.parseMinuteRange(start, end);
    const cutoff = new Date(Date.now() - minutes * 60 * 1000);
    return range?.startMinute || cutoff.toISOString().slice(0, 16) + ':00';
  }

  /**
   * Bucket size the aggregated trend will actually use. Minute rows older than
   * the retention window are gone, so a sub-hour bucket whose start is past the
   * minute retention is read from hourly rows. Long ranges with small buckets
   * that start inside the retention still read minute_stats on purpose.
   */
  resolveTrendBucketMinutes(backendId: number, minutes: number, bucketMinutes: number, start?: string, end?: string): number {
    const startMinute = this.resolveTrendStartMinute(minutes, start, end);
    if (bucketMinutes < 60 && needsHourlyFallback(this.db, backendId, this.minuteKeyToDate(startMinute).getTime())) {
      return 60;
    }
    return bucketMinutes;
  }

  getTrafficTrendAggregated(
    backendId: number,
    minutes = 30,
    bucketMinutes = 1,
    start?: string,
    end?: string,
    tzOffsetMinutes = 0,
  ): Array<{ time: string; upload: number; download: number }> {
    const range = this.parseMinuteRange(start, end);
    const startMinute = this.resolveTrendStartMinute(minutes, start, end);
    bucketMinutes = this.resolveTrendBucketMinutes(backendId, minutes, bucketMinutes, start, end);
    const endMinute = range?.endMinute || this.toMinuteKey(new Date());

    // For bucketMinutes >= 60, use hourly_stats (60x fewer rows for 7-day queries)
    if (bucketMinutes >= 60) {
      const startHour = this.toHourKeyFromMinuteKey(startMinute);
      const endHour = this.toHourKeyFromMinuteKey(endMinute);

      if (bucketMinutes >= 1440) {
        if (tzOffsetMinutes !== 0) {
          // Shift to the caller's local day, truncate, then return its UTC start.
          const bucketExpr = `strftime('%Y-%m-%dT%H:%M:00', hour, @offset, 'start of day', @reverseOffset)`;
          const stmt = this.db.prepare(`
            SELECT
              ${bucketExpr} as time,
              SUM(upload) as upload,
              SUM(download) as download
            FROM hourly_stats
            WHERE backend_id = @backendId AND hour >= @startHour AND hour <= @endHour
            GROUP BY ${bucketExpr}
            ORDER BY time ASC
          `);
          return stmt.all({
            backendId,
            startHour,
            endHour,
            offset: `${tzOffsetMinutes} minutes`,
            reverseOffset: `${-tzOffsetMinutes} minutes`,
          }) as Array<{ time: string; upload: number; download: number }>;
        }

        // Daily bucket: group by date
        const stmt = this.db.prepare(`
          SELECT
            substr(hour, 1, 10) || 'T00:00:00' as time,
            SUM(upload) as upload,
            SUM(download) as download
          FROM hourly_stats
          WHERE backend_id = ? AND hour >= ? AND hour <= ?
          GROUP BY substr(hour, 1, 10)
          ORDER BY time ASC
        `);
        return stmt.all(backendId, startHour, endHour) as Array<{ time: string; upload: number; download: number }>;
      }

      if (bucketMinutes === 60) {
        // Hourly bucket: hourly_stats rows are already hourly
        const stmt = this.db.prepare(`
          SELECT hour as time, upload, download
          FROM hourly_stats
          WHERE backend_id = ? AND hour >= ? AND hour <= ?
          ORDER BY time ASC
        `);
        return stmt.all(backendId, startHour, endHour) as Array<{ time: string; upload: number; download: number }>;
      }

      // Other multiples of 60 (120, 180, etc.): bucket from hourly_stats
      const bucketSeconds = bucketMinutes * 60;
      const bucketExpr = `strftime('%Y-%m-%dT%H:%M:00', datetime((strftime('%s', datetime(hour)) / ${bucketSeconds}) * ${bucketSeconds}, 'unixepoch'))`;
      const stmt = this.db.prepare(`
        SELECT
          ${bucketExpr} as time,
          SUM(upload) as upload,
          SUM(download) as download
        FROM hourly_stats
        WHERE backend_id = ? AND hour >= ? AND hour <= ?
        GROUP BY ${bucketExpr}
        ORDER BY time ASC
      `);
      return stmt.all(backendId, startHour, endHour) as Array<{ time: string; upload: number; download: number }>;
    }

    // bucketMinutes < 60: use minute_stats
    if (bucketMinutes <= 1) {
      const stmt = this.db.prepare(`
        SELECT minute as time, upload, download
        FROM minute_stats
        WHERE backend_id = ? AND minute >= ? AND minute <= ?
        ORDER BY minute ASC
      `);
      return stmt.all(backendId, startMinute, endMinute) as Array<{ time: string; upload: number; download: number }>;
    }

    const bucketExpr = `strftime('%Y-%m-%dT%H:%M:00', datetime((strftime('%s', datetime(minute)) / ${bucketMinutes * 60}) * ${bucketMinutes * 60}, 'unixepoch'))`;
    const stmt = this.db.prepare(`
      SELECT
        ${bucketExpr} as time,
        SUM(upload) as upload,
        SUM(download) as download
      FROM minute_stats
      WHERE backend_id = ? AND minute >= ? AND minute <= ?
      GROUP BY ${bucketExpr}
      ORDER BY time ASC
    `);
    return stmt.all(backendId, startMinute, endMinute) as Array<{ time: string; upload: number; download: number }>;
  }
}
