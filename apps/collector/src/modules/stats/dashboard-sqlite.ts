import type Database from 'better-sqlite3';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { dimensions, pathOrder, summarizeFacts, type FactQuery, type FactResult } from './dashboard-facts.js';
import type { DashboardPlan } from './dashboard-range.js';
import type { Fact } from './peak-attribution.js';

export interface DashboardJob {
  filename: string;
  backendId: number;
  plan: DashboardPlan;
  query: FactQuery;
}

export function dashboardSQL({ backendId, plan, query }: DashboardJob) {
  const fields = dimensions(query);
  const params: Array<string | number> = [];
  const selections = plan.segments.map(({ unit, start, end }) => {
    params.push(backendId, start.slice(0, 19), end.slice(0, 19));
    const bucket = query.kind === 'policy' ? `(unixepoch(${unit}) / ${query.bucketSeconds}) * ${query.bucketSeconds} AS bucket, ` : '';
    const sourceIP = query.kind === 'details' ? query.sourceIP : undefined;
    if (sourceIP !== undefined) params.push(sourceIP);
    return `SELECT ${bucket}${fields}, upload, download, connections
      FROM ${unit === 'hour' ? 'hourly_dim_stats' : 'minute_dim_stats'}
      WHERE backend_id = ? AND ${unit} >= ? AND ${unit} < ?${sourceIP !== undefined ? ' AND source_ip = ?' : ''}`;
  });
  const keys = (query.kind === 'policy' ? 'bucket, ' : '') + fields;
  const sql = `SELECT * FROM (SELECT ${keys}, SUM(upload) AS upload, SUM(download) AS download, SUM(connections) AS connections
    FROM (${selections.join(' UNION ALL ')}) GROUP BY ${keys})${pathOrder(query)}`;
  return { sql, params };
}

export function readDashboard(db: Database.Database, job: DashboardJob): FactResult {
  if (!job.plan.segments.length) return summarizeFacts([], job.plan, job.query);
  const { sql, params } = dashboardSQL(job);
  return summarizeFacts(db.prepare<unknown[], Fact>(sql).iterate(...params), job.plan, job.query);
}

// Limit concurrent SQLite readers. Workers iterate grouped rows without
// serializing the raw result set back onto the collector event loop.
let running = 0;
const queue: Array<() => void> = [];
export async function readDashboardAsync(job: DashboardJob): Promise<FactResult> {
  if (running >= 2) {
    if (queue.length >= 12) throw new Error('Dashboard query queue full');
    await new Promise<void>(resolve => queue.push(resolve));
  }
  running++;
  try {
    const entry = new URL('./dashboard-worker.js', import.meta.url);
    if (import.meta.url.endsWith('.ts')) {
      // tsx dev / Vitest runs without compiled JS files.
      const ts = new URL('./dashboard-worker.ts', import.meta.url);
      // tsx running a CommonJS entry supplies import.meta.url but not import.meta.resolve.
      const loader = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href;
      entry.href = 'data:text/javascript,' + encodeURIComponent(
        `import { tsImport } from ${JSON.stringify(loader)}; await tsImport(${JSON.stringify(ts.href)}, ${JSON.stringify(ts.href)});`);
    }
    return await new Promise<FactResult>((resolve, reject) => {
      const worker = new Worker(entry, { workerData: job });
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', code => { if (code) reject(new Error('Dashboard worker stopped')); });
    });
  } finally {
    running--;
    queue.shift()?.();
  }
}
