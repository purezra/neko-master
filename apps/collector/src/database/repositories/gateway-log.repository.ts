import type {
  GatewayLogEntry,
  GatewayLogQueryResult,
  GatewayLogSummary,
} from '@neko-master/shared';
import { BaseRepository } from './base.repository.js';

/** Filters shared by the list API and the export API. All values are bound, never interpolated. */
export interface GatewayLogFilters {
  backendId: number;
  start: string;
  end: string;
  level?: string;
  group?: string;
  kind?: string;
  q?: string;
}

export interface GatewayLogPage {
  entries: GatewayLogEntry[];
  offset: number;
  limit: number;
}

/** Aggregates are capped: the UI only ranks a handful of groups/devices, and a hostile
 *  rule set could otherwise return thousands of singleton buckets. */
const SUMMARY_LIMIT = 100;

/**
 * Gateway failure logs (mihomo warning stream).
 *
 * The table is keyed by (backend_id, ts, message), so a replay after a reconnect is
 * silently ignored by INSERT OR IGNORE instead of duplicating rows.
 */
export class GatewayLogRepository extends BaseRepository {
  insertMany(backendId: number, entries: GatewayLogEntry[]): number {
    if (entries.length === 0) return 0;
    const statement = this.db.prepare(`INSERT OR IGNORE INTO gateway_logs
      (backend_id, ts, level, group_name, match_rule, device_ip, target, error_kind, error_owner, message)
      VALUES (@backendId, @ts, @level, @groupName, @matchRule, @deviceIp, @target, @errorKind, @errorOwner, @message)`);
    return this.withTransaction(() => {
      let inserted = 0;
      for (const entry of entries) {
        inserted += statement.run({ backendId, ...entry }).changes;
      }
      return inserted;
    });
  }

  count(filters: GatewayLogFilters): number {
    const { sql, params } = this.buildWhere(filters);
    return (this.db.prepare(`SELECT COUNT(*) AS count FROM gateway_logs WHERE ${sql}`).get(params) as { count: number }).count;
  }

  page(filters: GatewayLogFilters, limit: number, offset: number): GatewayLogPage {
    const { sql, params } = this.buildWhere(filters);
    const entries = this.db.prepare(`SELECT ts, level, group_name AS groupName, match_rule AS matchRule,
      device_ip AS deviceIp, target, error_kind AS errorKind, error_owner AS errorOwner, message
      FROM gateway_logs WHERE ${sql}
      ORDER BY ts DESC, message ASC LIMIT @limit OFFSET @offset`)
      .all({ ...params, limit, offset }) as GatewayLogEntry[];
    return { entries, offset, limit };
  }

  /** Aggregations run in SQL so a 31-day window never materializes rows in JS. */
  summary(filters: GatewayLogFilters): GatewayLogSummary {
    const { sql, params } = this.buildWhere(filters);
    const buckets = (column: string, alias: string) => this.db.prepare(`SELECT ${column} AS ${alias},
      COUNT(*) AS count FROM gateway_logs WHERE ${sql} AND ${column} IS NOT NULL
      GROUP BY ${column} ORDER BY count DESC, ${alias} ASC LIMIT ${SUMMARY_LIMIT}`).all(params) as Array<{ count: number }>;
    const bounds = this.db.prepare(`SELECT MIN(ts) AS first, MAX(ts) AS last FROM gateway_logs WHERE ${sql}`)
      .get(params) as { first: string | null; last: string | null };
    return {
      byGroup: buckets('group_name', 'name') as GatewayLogSummary['byGroup'],
      byKind: buckets('error_kind', 'kind') as GatewayLogSummary['byKind'],
      byOwner: buckets('error_owner', 'owner') as GatewayLogSummary['byOwner'],
      byDevice: buckets('device_ip', 'ip') as GatewayLogSummary['byDevice'],
      first: bounds.first,
      last: bounds.last,
    };
  }

  query(filters: GatewayLogFilters, limit: number, offset: number): GatewayLogQueryResult {
    return {
      total: this.count(filters),
      entries: this.page(filters, limit, offset).entries,
      summary: this.summary(filters),
    };
  }

  /** Retention: ts is an ISO-8601 UTC string, so plain string comparison is chronological. */
  deleteBefore(cutoffISO: string): number {
    return this.db.prepare(`DELETE FROM gateway_logs WHERE ts < ?`).run(cutoffISO).changes;
  }

  deleteForBackend(backendId: number): number {
    return this.db.prepare(`DELETE FROM gateway_logs WHERE backend_id = ?`).run(backendId).changes;
  }

  private buildWhere(filters: GatewayLogFilters): { sql: string; params: Record<string, string | number> } {
    const conditions = ['backend_id = @backendId', 'ts >= @start', 'ts <= @end'];
    const params: Record<string, string | number> = {
      backendId: filters.backendId,
      start: filters.start,
      end: filters.end,
    };
    if (filters.level !== undefined) {
      conditions.push('level = @level');
      params.level = filters.level;
    }
    if (filters.group !== undefined) {
      conditions.push('group_name = @group');
      params.group = filters.group;
    }
    if (filters.kind !== undefined) {
      conditions.push('error_kind = @kind');
      params.kind = filters.kind;
    }
    if (filters.q !== undefined) {
      // Bound parameter; the % wildcards are part of the SQL literal only.
      conditions.push(`message LIKE '%'||@q||'%'`);
      params.q = filters.q;
    }
    return { sql: conditions.join(' AND '), params };
  }
}
