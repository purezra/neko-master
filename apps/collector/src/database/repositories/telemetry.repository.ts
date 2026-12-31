import { randomInt } from 'node:crypto';
import type { TelemetryBinding, TelemetryConfig, TelemetryPoint, TelemetrySample } from '@neko-master/shared';
import { BaseRepository } from './base.repository.js';

export interface TelemetryState {
  sample: TelemetrySample;
  received: number;
  session: string;
  boot: string;
  request: string;
  dropped: number;
  point: TelemetryPoint;
}

export interface BucketRow {
  backend_id: number;
  at: string;
  seconds: number;
  revision: number;
  version: number;
  payload: string;
}

export interface Purge {
  backend_id: number;
  seconds: number;
  revision: number;
  before_key: string;
}

export class TelemetryRepository extends BaseRepository {
  atomic<T>(fn: () => T): T {
    return this.db.transaction(fn).immediate();
  }

  binding(id: number) {
    const row = this.db.prepare('SELECT * FROM telemetry_bindings WHERE backend_id=?').get(id) as
      { config: string; revision: number; token_hash: string; valid_from: number } | undefined;
    if (!row) return null;
    const binding: TelemetryBinding = { ...JSON.parse(row.config), bindingRevision: row.revision };
    return { binding, digest: row.token_hash, validFrom: row.valid_from };
  }

  bind(config: TelemetryConfig, digest: string): TelemetryBinding {
    const revision = randomInt(1, 2 ** 47);
    this.db.prepare('INSERT INTO telemetry_bindings VALUES (?, ?, ?, ?, ?)')
      .run(config.backendId, revision, JSON.stringify(config), digest, Date.now());
    return { ...config, bindingRevision: revision };
  }

  invalidate(id: number): void {
    this.db.prepare('UPDATE telemetry_bindings SET valid_from=? WHERE backend_id=?').run(Date.now(), id);
    this.db.prepare('DELETE FROM telemetry_state WHERE backend_id=?').run(id);
    this.db.prepare('DELETE FROM telemetry_sessions WHERE backend_id=?').run(id);
  }

  revoke(id: number): void {
    this.atomic(() => {
      this.invalidate(id);
      this.db.prepare('DELETE FROM telemetry_bindings WHERE backend_id=?').run(id);
    });
  }

  state(id: number): TelemetryState | null {
    const row = this.db.prepare('SELECT payload FROM telemetry_state WHERE backend_id=?').get(id) as
      { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : null;
  }

  save(id: number, state: TelemetryState): void {
    this.db.prepare('INSERT OR REPLACE INTO telemetry_state VALUES (?, ?)').run(id, JSON.stringify(state));
  }

  retired(id: number, session: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM telemetry_sessions WHERE backend_id=? AND session=?').get(id, session);
  }

  retire(id: number, session: string, now: number): void {
    this.db.prepare('INSERT OR REPLACE INTO telemetry_sessions VALUES (?, ?, ?)').run(id, session, now);
  }

  accumulate(id: number, point: TelemetryPoint, merge: (a: TelemetryPoint, b: TelemetryPoint) => TelemetryPoint): void {
    const date = new Date(point.observedAt);
    const load = this.db.prepare('SELECT payload FROM telemetry_buckets WHERE backend_id=? AND seconds=? AND at=? AND revision=?');
    const save = this.db.prepare(`INSERT INTO telemetry_buckets VALUES (?, ?, ?, ?, 1, ?, NULL)
      ON CONFLICT(backend_id,seconds,at,revision) DO UPDATE SET
      payload=excluded.payload, version=version+1, synced_at=NULL`);
    for (const seconds of [60, 3600]) {
      const at = seconds === 60 ? this.toMinuteKey(date) : this.toHourKey(date);
      const keys = [id, seconds, at, point.bindingRevision];
      const row = load.get(...keys) as { payload: string } | undefined;
      const bucket = row ? merge(JSON.parse(row.payload), point) : point;
      save.run(...keys, JSON.stringify({ ...bucket, at: at + 'Z', seconds }));
    }
  }

  range(id: number, seconds: number, start: number, end: number): BucketRow[] {
    if (start >= end) return [];
    const rows = this.db.prepare(`SELECT backend_id, seconds, at, revision, version, payload FROM telemetry_buckets
      WHERE backend_id=? AND seconds=? AND at>=? AND at<? ORDER BY at, revision LIMIT 5001`)
      .all(id, seconds, this.toMinuteKey(new Date(start)), this.toMinuteKey(new Date(end))) as BucketRow[];
    if (rows.length > 5000) throw new Error('Too many telemetry buckets');
    return rows;
  }

  clear(id: number | null, remove = false): void {
    this.atomic(() => {
      for (const seconds of [60, 3600]) this.expire(id, seconds, '9999-12-31T23:59:59');
      const where = id === null ? '' : ' WHERE backend_id=?';
      const params = id === null ? [] : [id];
      for (const table of ['telemetry_sessions', 'telemetry_state']) {
        this.db.prepare(`DELETE FROM ${table}${where}`).run(...params);
      }
      if (remove) this.db.prepare(`DELETE FROM telemetry_bindings${where}`).run(...params);
      else this.db.prepare(`UPDATE telemetry_bindings SET revision=revision+1,valid_from=?${where}`).run(Date.now(), ...params);
    });
  }

  expire(id: number | null, seconds: number, before: string): void {
    this.atomic(() => {
      if (seconds === 3600) {
        // Never retain raw agent counters beyond the host-history policy.
        const scope = id === null ? '' : ' AND backend_id=?';
        const params = id === null ? [] : [id];
        this.db.prepare(`DELETE FROM telemetry_state WHERE
          substr(json_extract(payload, '$.sample.observedAt'),1,19) < ?${scope}`).run(before, ...params);
        this.db.prepare(`DELETE FROM telemetry_sessions WHERE retired_at < ?${scope}`)
          .run(Date.parse(before + 'Z'), ...params);
      }
      const where = 'seconds=? AND at<?' + (id === null ? '' : ' AND backend_id=?');
      const args = id === null ? [seconds, before] : [seconds, before, id];
      // Save the exact revision before removing a bucket, including any in-flight CH batch.
      this.db.prepare(`INSERT INTO telemetry_purges
        SELECT DISTINCT backend_id, seconds, revision, ? FROM telemetry_buckets WHERE ${where}
        ON CONFLICT(backend_id,seconds,revision) DO UPDATE SET before_key=MAX(before_key, excluded.before_key)`)
        .run(before, ...args);
      this.db.prepare(`DELETE FROM telemetry_buckets WHERE ${where}`).run(...args);
    });
  }

  pending(): BucketRow[] {
    return this.db.prepare('SELECT * FROM telemetry_buckets WHERE synced_at IS NULL ORDER BY at LIMIT 128').all() as BucketRow[];
  }

  synced(rows: BucketRow[]): void {
    const stmt = this.db.prepare(`UPDATE telemetry_buckets SET synced_at=? WHERE
      backend_id=? AND seconds=? AND at=? AND revision=? AND version=?`);
    this.atomic(() => {
      for (const r of rows) stmt.run(Date.now(), r.backend_id, r.seconds, r.at, r.revision, r.version);
    });
  }

  purge(): Purge | undefined {
    return this.db.prepare('SELECT * FROM telemetry_purges LIMIT 1').get() as Purge | undefined;
  }

  purged(row: Purge): void {
    this.db.prepare(`DELETE FROM telemetry_purges WHERE backend_id=@backend_id AND seconds=@seconds
      AND revision=@revision AND before_key=@before_key`).run(row);
  }

  syncStatus(id: number, enabled: boolean) {
    if (!enabled) return { pending: 0, syncedAt: null, enabled };
    const row = this.db.prepare(`SELECT COUNT(*) FILTER(WHERE synced_at IS NULL) AS pending,
      MAX(synced_at) AS stamp FROM telemetry_buckets WHERE backend_id=?`).get(id) as { pending: number; stamp: number | null };
    return { pending: row.pending, syncedAt: row.stamp ? new Date(row.stamp).toISOString() : null, enabled };
  }
}
