import { randomUUID } from 'node:crypto';
import type { QualityTarget } from '@neko-master/shared';
import type { StatsDatabase } from '../db/db.js';
import { emptySample, runProbe, type AllowedTarget } from './probe-runner.js';
import { verdict } from './metrics.js';

type Slot = { due: number; failures: number; retryAt: number; last: number; revision: string };
type Job = { backendId: number; controller: AbortController; done: Promise<void> };

export class ProbeScheduler {
  private readonly slots = new Map<string, Slot>();
  private readonly jobs = new Map<string, Job>();
  private readonly lastAttempt = new Map<string, number>();
  private closed = false;

  constructor(private db: StatsDatabase, readonly allow: AllowedTarget[], private authorized: () => boolean,
    private run = runProbe) {
    db.repos.quality.onInvalidate(id => {
      for (const entry of allow) {
        if (id === null || entry.defaults.backendId === id) this.cancel(entry.defaults.targetId);
      }
    });
  }

  private cancel(id: string) {
    this.jobs.get(id)?.controller.abort();
    this.slots.delete(id);
  }

  private current(entry: AllowedTarget) {
    const { backendId, pathId, targetId } = entry.defaults;
    const row = this.db.repos.quality.target(backendId, pathId, targetId);
    return row?.fingerprint === entry.fingerprint
      ? { ...row.config, label: entry.defaults.label } : entry.defaults;
  }

  targets(backendId: number) {
    return this.allow.filter(e => e.defaults.backendId === backendId).map(e => this.current(e));
  }

  configure(entry: AllowedTarget, request: QualityTarget) {
    const current = this.current(entry);
    if (current.revision !== request.revision) return;
    const { enabled, intervalSeconds, expected, latencyFloorMs } = request;
    const config = { ...current, enabled, intervalSeconds, expected, latencyFloorMs, revision: randomUUID() };
    this.cancel(config.targetId);
    this.db.repos.quality.configure(config, entry.fingerprint);
    return config;
  }

  private slot(config: QualityTarget, now: number, offset: number) {
    let slot = this.slots.get(config.targetId);
    if (!slot || slot.revision !== config.revision) {
      const latest = this.db.repos.quality.latest(config.backendId, config.pathId, config.targetId, config.revision);
      const last = Math.max(latest ? Date.parse(latest.observedAt) : -Infinity,
        this.lastAttempt.get(config.targetId) ?? -Infinity);
      slot = { due: Math.max(now + offset, last + config.intervalSeconds * 1000), last, failures: 0,
        retryAt: 0, revision: config.revision };
      this.slots.set(config.targetId, slot);
    }
    return slot;
  }

  tick(now = Date.now()) {
    if (this.closed || !this.allow.length) return;
    if (!this.authorized()) {
      for (const job of this.jobs.values()) job.controller.abort();
      return;
    }
    const listening = new Set(this.db.getListeningBackends().map(b => b.id));
    for (const [index, entry] of this.allow.entries()) {
      const config = this.current(entry);
      if (!config.enabled || !listening.has(config.backendId)) {
        this.cancel(config.targetId);
        continue;
      }
      const slot = this.slot(config, now, (index * 2700) % 60000);
      if (slot.due > now) continue;
      const scheduled = slot.due;
      slot.due = now + config.intervalSeconds * 1000;
      if (!this.start(entry, config, slot, now, scheduled)) {
        this.db.repos.quality.record(emptySample(config, randomUUID(), scheduled));
      }
    }
  }

  manual(entry: AllowedTarget, now = Date.now()) {
    if (this.closed || !this.authorized()) return;
    const config = this.current(entry);
    const backend = this.db.getBackend(config.backendId);
    if (!config.enabled || !backend?.enabled || !backend.listening) return;
    const slot = this.slot(config, now, 0);
    const id = this.start(entry, config, slot, now, now);
    if (id) slot.due = now + config.intervalSeconds * 1000;
    return id;
  }

  private start(entry: AllowedTarget, config: QualityTarget, slot: Slot, now: number, scheduled: number) {
    const { backendId, targetId } = config;
    if (this.jobs.has(targetId) || now < slot.retryAt || now - slot.last < 30_000 || this.jobs.size >= 6
      || [...this.jobs.values()].filter(job => job.backendId === backendId).length >= 2) return;
    const generation = this.db.repos.quality.target(backendId, config.pathId, targetId)?.generation;
    slot.last = now;
    this.lastAttempt.set(targetId, now);
    const id = randomUUID();
    const controller = new AbortController();
    const done = this.run(entry.url, config, id, scheduled, controller.signal).then(sample => {
      if (this.closed || controller.signal.aborted || !this.authorized()) return;
      const backend = this.db.getBackend(backendId);
      if (!backend?.enabled || !backend.listening || this.current(entry).revision !== config.revision
        || this.db.repos.quality.target(backendId, config.pathId, targetId)?.generation !== generation) return;
      if (verdict(sample.result) === 'bad') slot.failures++;
      else if (sample.result === 'ok') slot.failures = 0;
      slot.retryAt = slot.failures < 3 ? 0 : now + config.intervalSeconds * 1000 * 2 ** Math.min(4, slot.failures - 2);
      this.db.repos.quality.record(sample, config.latencyFloorMs);
    }).catch(() => {
      if (!controller.signal.aborted) console.warn('[Quality] Reference check failed to complete');
    }).finally(() => { this.jobs.delete(targetId); });
    this.jobs.set(targetId, { backendId, controller, done });
    return id;
  }

  async close() {
    this.closed = true;
    this.db.repos.quality.onInvalidate();
    for (const job of this.jobs.values()) job.controller.abort();
    await Promise.allSettled([...this.jobs.values()].map(j => j.done));
  }
}
