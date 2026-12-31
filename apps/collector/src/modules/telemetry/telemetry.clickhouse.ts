import type { BucketRow, TelemetryRepository } from '../../database/repositories/telemetry.repository.js';
import { buildBaseUrl, loadClickHouseConfig, runClickHouseQuery, runClickHouseTextQuery } from '../clickhouse/clickhouse.config.js';

export function syncEnabled(): boolean {
  return loadClickHouseConfig().enabled && process.env.CH_WRITE_ENABLED === '1';
}

// Each SQLite bucket is its own durable outbox slot. Only mark the uploaded
// version complete. Updating it mid-flight leaves the new version queued.
export function startSync(repo: TelemetryRepository): () => Promise<void> {
  let busy: Promise<void> | undefined;
  let ready = false;
  const config = loadClickHouseConfig();
  async function flush() {
    if (!ready) {
      await runClickHouseQuery(config, `CREATE TABLE IF NOT EXISTS telemetry_buckets (
        backend_id UInt64, seconds UInt32, at String, revision UInt64, version UInt64, payload String
      ) ENGINE=ReplacingMergeTree(version)
      ORDER BY (backend_id,seconds,at,revision)`);
      ready = true;
    }
    const purge = repo.purge();
    if (purge) {
      await runClickHouseQuery(config, `ALTER TABLE telemetry_buckets DELETE WHERE backend_id=${purge.backend_id}
        AND seconds=${purge.seconds} AND revision=${purge.revision} AND at<'${purge.before_key}' SETTINGS mutations_sync=1`);
      repo.purged(purge);
    }
    const rows = repo.pending();
    if (!rows.length) return;
    const url = new URL(buildBaseUrl(config));
    url.searchParams.set('database', config.database);
    url.searchParams.set('query', 'INSERT INTO telemetry_buckets FORMAT JSONEachRow');
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(config.timeoutMs),
      headers: { Authorization: 'Basic ' + Buffer.from(config.user + ':' + config.password).toString('base64') },
      body: rows.map(({ backend_id, seconds, at, revision, version, payload }) =>
        JSON.stringify({ backend_id, seconds, at, revision, version, payload })).join('\n'),
    });
    const body = await response.text();
    if (!response.ok || body.trim()) throw new Error('ClickHouse insert failed');
    repo.synced(rows);
  }
  function tick() {
    if (busy) return;
    busy = flush().catch(() => {
      ready = false;
      console.warn('[Telemetry] ClickHouse sync failed, retaining pending versions');
    }).finally(() => { busy = undefined; });
  }
  const timer = setInterval(tick, 10000);
  timer.unref();
  tick();
  return async () => { clearInterval(timer); await busy; };
}

export type Span = { seconds: number; start: number; end: number };
const key = (ms: number) => new Date(ms).toISOString().slice(0, 19);
const identity = (r: BucketRow) => [r.backend_id, r.seconds, r.at, r.revision, r.version].join('/');

export async function readBuckets(repo: TelemetryRepository, id: number, spans: Span[]) {
  const local = () => spans.flatMap(s => repo.range(id, s.seconds, s.start, s.end));
  const strict = process.env.CH_STRICT_STATS === '1';
  const requested = process.env.CH_ONLY_MODE === '1' ||
    ['auto', 'clickhouse', 'clickhous'].includes((process.env.STATS_QUERY_SOURCE ?? '').trim().toLowerCase());
  if (!spans.length || !requested) {
    return { rows: local(), source: 'sqlite' as const };
  }
  try {
    if (!syncEnabled()) throw new Error('Telemetry projection disabled');
    const conditions = spans.map(s => `(seconds=${s.seconds} AND at>='${key(s.start)}' AND at<'${key(s.end)}')`);
    const text = await runClickHouseTextQuery(loadClickHouseConfig(), `SELECT backend_id, seconds, at, revision,
      max(version) AS latest, argMax(payload, version) AS payload FROM telemetry_buckets
      WHERE backend_id=${id} AND (${conditions.join(' OR ')}) GROUP BY backend_id,seconds,at,revision
      LIMIT 5001 FORMAT JSONEachRow`);
    const projected = new Map<string, string>();
    for (const line of text.trim().split('\n').filter(Boolean)) {
      const row = JSON.parse(line);
      projected.set(identity({ ...row, version: row.latest }), row.payload);
    }
    // Re-check the authoritative key set *after* the await. A clear, retention
    // change or pending replacement can never resurrect an older CH result.
    const rows = local().map(r => {
      const payload = projected.get(identity(r));
      if (payload !== r.payload) throw new Error('Telemetry projection incomplete');
      return { ...r, payload };
    });
    return { rows, source: 'clickhouse' as const };
  } catch (error) {
    if (strict) throw error;
    return { rows: local(), source: 'fallback' as const };
  }
}
