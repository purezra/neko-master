import type { QualityRepository } from '../../database/repositories/quality.repository.js';
import { buildBaseUrl, loadClickHouseConfig, runClickHouseQuery, runClickHouseTextQuery } from '../clickhouse/clickhouse.config.js';
import { HOUR, type HourRow } from './metrics.js';

// SQLite owns the manifest and the deletion queue even in CH-only traffic mode.
// Read a single committed version per identity. Never combine two full projections.
export class QualityProjection {
  private config = loadClickHouseConfig();
  private table = this.config.database + '.quality_hourly';
  readonly enabled = this.config.enabled && process.env.CH_WRITE_ENABLED === '1';
  private pending?: Promise<void>;

  constructor(private repo: QualityRepository) {}

  sync() {
    if (!this.enabled) return;
    this.pending ??= this.flush().catch(() => {
      console.warn('[Quality] ClickHouse sync delayed; retrying queued hours');
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async flush() {
    const ids = this.repo.purges();
    if (ids.length) {
      const keys = ids.map(id => `'${id}'`).join(',');
      await runClickHouseQuery(this.config, `ALTER TABLE ${this.table} DELETE WHERE batch_id IN (${keys}) SETTINGS mutations_sync=1`);
      this.repo.purged(ids);
    }
    const rows = this.repo.pending(100);
    if (!rows.length) return;
    const { password, user, timeoutMs } = this.config;
    const query = encodeURIComponent(`INSERT INTO ${this.table} FORMAT JSONEachRow`);
    const response = await fetch(`${buildBaseUrl(this.config)}/?query=${query}`, {
      method: 'POST', signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
      headers: { Authorization: 'Basic ' + Buffer.from(user + ':' + password).toString('base64') },
      body: rows.map(({ batch_id, backend_id, hour_ms, version, payload }) =>
        JSON.stringify({ batch_id, backend_id, hour_ms, version, payload })).join('\n'),
    });
    if (!response.ok || (await response.text()).trim()) throw new Error('projection not acknowledged');
    this.repo.markSynced(rows, Date.now());
  }

  async close() { await this.pending; }

  async readWithRouting(backendId: number, start: number, end: number, path?: string, target?: string, revision?: string) {
    const local = () => this.repo.hours(backendId, start, end, path, target, revision);
    const requested = process.env.CH_ONLY_MODE === '1' ||
      ['auto', 'clickhouse', 'clickhous'].includes((process.env.STATS_QUERY_SOURCE || '').toLowerCase());
    if (!requested) return { rows: local(), source: 'sqlite' as const };
    try {
      if (!this.enabled) throw new Error('projection disabled');
      const from = Math.floor(start / HOUR) * HOUR;
      const data = await runClickHouseTextQuery(this.config, `SELECT batch_id,max(version) AS v,argMax(payload,version) AS body
        FROM ${this.table} WHERE backend_id=${backendId} AND hour_ms>=${from} AND hour_ms<${end}
        GROUP BY batch_id LIMIT 32001 FORMAT JSONEachRow`);
      const remote = new Map<string, { v: number; body: string }>();
      for (const line of data.trim().split('\n')) {
        if (!line) continue;
        const row = JSON.parse(line);
        remote.set(row.batch_id, row);
      }
      const rows: HourRow[] = [];
      for (const row of local()) {
        const version = remote.get(row.batch_id);
        if (!version || Number(version.v) !== row.version || version.body !== row.payload) throw new Error('projection stale');
        rows.push({ ...row, payload: version.body });
      }
      return { rows, source: 'clickhouse' as const };
    } catch {
      if (process.env.CH_STRICT_STATS === '1') throw new Error('quality data unavailable');
      return { rows: local(), source: 'fallback' as const };
    }
  }
}
