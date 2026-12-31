import { setImmediate } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import type { QualitySeries, QualitySummary } from '@neko-master/shared';
import { PassiveMonitor } from './event-rules.js';
import { HOUR, QualityBuckets } from './metrics.js';
import { allowedTargets } from './probe-runner.js';
import { ProbeScheduler } from './probe-scheduler.js';
import { QualityProjection } from './quality-projection.js';

export class QualityService {
  readonly scheduler: ProbeScheduler;
  private projection: QualityProjection;
  private monitor: PassiveMonitor;
  private timer?: NodeJS.Timeout;
  private lastPassive = 0;
  private lastSync = 0;
  private activeReads = 0;

  constructor(private app: FastifyInstance) {
    this.scheduler = new ProbeScheduler(app.db, allowedTargets(), () => this.canManage());
    this.projection = new QualityProjection(app.db.repos.quality);
    this.monitor = new PassiveMonitor(app);
  }

  canManage() {
    return !this.app.authService.isShowcaseMode() && this.app.authService.isAuthRequired();
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      try {
        const now = Date.now();
        this.scheduler.tick(now);
        if (now - this.lastSync >= 15_000) {
          this.lastSync = now;
          void this.projection.sync();
        }
        if (now - this.lastPassive >= 5000 && !this.app.authService.isShowcaseMode()) {
          this.lastPassive = now;
          this.monitor.tick(now);
        }
      } catch {
        this.app.log.warn('[Quality] Sampling interrupted; will retry');
      }
    }, 1000);
    this.timer.unref();
  }

  async close() {
    clearInterval(this.timer);
    await Promise.all([this.scheduler.close(), this.projection.close()]);
  }

  private async history(backendId: number, start: number, end: number, path?: string, target?: string, revision?: string, bucketMs?: number) {
    // Bound memory on small collectors and release SQLite iterators before
    // yielding so traffic writes can proceed between chunks.
    if (this.activeReads >= 6) throw new Error('quality queries busy');
    this.activeReads++;
    try {
      const repo = this.app.db.repos.quality;
      const generation = repo.historyGeneration();
      const buckets = new QualityBuckets();
      let source: QualitySummary['source'] = 'sqlite';
      const step = this.projection.enabled ? 24 * HOUR : 6 * HOUR;
      for (let at = start; at < end;) {
        const stop = Math.min(end, Math.floor(at / HOUR) * HOUR + step);
        if (!repo.hasHours(backendId, at, stop)) {
          at = stop;
          continue;
        }
        const result: Awaited<ReturnType<QualityProjection['readWithRouting']>> = source === 'fallback'
          ? { rows: repo.hours(backendId, at, stop, path, target, revision), source: 'fallback' }
          : await this.projection.readWithRouting(backendId, at, stop, path, target, revision);
        if (repo.historyGeneration() !== generation) throw new Error('quality history changed');
        if (source !== 'fallback') source = result.source;
        for (const row of result.rows) buckets.add(row, at, stop, bucketMs);
        at = stop;
        if (at < end) await setImmediate();
      }
      if (repo.historyGeneration() !== generation) throw new Error('quality history changed');
      return { points: buckets.finish(), source };
    } finally {
      this.activeReads--;
    }
  }

  async summary(backendId: number, start: number, end: number): Promise<QualitySummary> {
    const repo = this.app.db.repos.quality;
    const backend = this.app.db.getBackend(backendId);
    const { points, source } = await this.history(backendId, start, end);
    const groups = points.map(g => g.metrics)
      .sort((a, b) => b.last.observedAt.localeCompare(a.last.observedAt));
    return { groups, source, listening: !!(backend?.listening && backend.enabled), canManage: this.canManage(),
      ...(this.projection.enabled ? repo.syncState(backendId) : { pending: 0, lastSyncedAt: null }),
      passive: repo.passive(backendId, start, end) };
  }

  async series(backendId: number, start: number, end: number, path: string, target: string, revision: string | undefined,
    bucket: number): Promise<QualitySeries> {
    const { points } = await this.history(backendId, start, end, path, target, revision, bucket * 1000);
    const repo = this.app.db.repos.quality;
    return { points, markers: repo.markers(backendId, start, end), errors: repo.errorMarkers(backendId, start, end) };
  }
}
