import type { ObservationScope, ScopeChange } from '@neko-master/shared';
import { BaseRepository } from './base.repository.js';

export class ScopeConflict extends Error {}

interface StoredScope extends Omit<ObservationScope, 'bindings'> { bindings: string }

export class ObservationRepository extends BaseRepository {
  scopes(at = Date.now()): ObservationScope[] {
    const rows = this.db.prepare(`SELECT b.id AS backendId, COALESCE(s.revision, 0) AS revision,
        COALESCE(s.effective_from, 0) AS effectiveFrom, COALESCE(s.role, 'unknown') AS role,
        s.parent_id AS parentId, COALESCE(s.bindings, '[]') AS bindings
      FROM backend_configs b LEFT JOIN observation_scopes s ON b.id = s.backend_id AND
        s.revision = (SELECT MAX(revision) FROM observation_scopes
          WHERE backend_id = b.id AND effective_from <= ?)
      ORDER BY b.id`).all(at) as StoredScope[];
    return rows.map(row => ({ ...row, bindings: JSON.parse(row.bindings) as ObservationScope['bindings'] }));
  }

  /** Only topology changes affect the historical boundary, not renames of a subscription. */
  topology(startMs: number, endMs: number): Omit<ObservationScope, 'bindings'>[] {
    const rows = this.db.prepare(`SELECT s.backend_id AS backendId, s.role, s.parent_id AS parentId,
        s.effective_from AS effectiveFrom, s.revision
      FROM observation_scopes s LEFT JOIN observation_scopes prev
        ON prev.backend_id = s.backend_id AND prev.revision = s.revision - 1
      WHERE s.effective_from > ? AND s.effective_from < ?
        AND (s.role != COALESCE(prev.role, 'unknown') OR s.parent_id IS NOT prev.parent_id)
      ORDER BY s.effective_from, s.revision`).all(startMs, endMs) as Omit<ObservationScope, 'bindings'>[];
    return [...this.scopes(startMs).map(({ bindings: _bindings, ...scope }) => scope), ...rows];
  }

  save(changes: ScopeChange[], now = Date.now()): ObservationScope[] {
    return this.db.transaction(() => {
      const current = new Map(this.scopes(now).map(scope => [scope.backendId, scope]));
      const changed = new Set<number>();
      for (const change of changes) {
        const prior = current.get(change.backendId);
        if (!prior || changed.has(change.backendId)) throw new RangeError('Invalid or repeated backend');
        if (prior.revision !== change.revision) throw new ScopeConflict('Configuration was changed');
        const keys = new Set<string>();
        const bindings = change.bindings.map(binding => {
          const key = JSON.stringify([binding.kind, binding.localId]);
          if (keys.has(key) || !binding.localId.trim()) throw new RangeError('Invalid or repeated subscription');
          keys.add(key);
          new Intl.DateTimeFormat('en', { timeZone: binding.timeZone });
          return { ...binding, account: binding.account.trim() };
        });
        current.set(change.backendId, { ...change, effectiveFrom: now, revision: change.revision + 1, bindings });
        changed.add(change.backendId);
      }
      const accounts = new Map<string, string>();
      for (const scope of current.values()) {
        if (scope.role === 'reference' ? (scope.parentId === null || current.get(scope.parentId)?.role !== 'independent')
          : scope.parentId !== null) throw new RangeError('A reference must point to an independent boundary');
        for (const b of scope.bindings) {
          if (!b.account) continue;
          const cycle = JSON.stringify([b.resetDay, b.timeZone]);
          if (accounts.has(b.account) && accounts.get(b.account) !== cycle)
            throw new RangeError('Conflicting cycles for one subscription');
          accounts.set(b.account, cycle);
        }
      }
      const save = this.db.prepare(`INSERT INTO observation_scopes
        (backend_id, revision, effective_from, role, parent_id, bindings)
        VALUES (@backendId, @revision, @effectiveFrom, @role, @parentId, @bindings)`);
      for (const scope of current.values()) {
        if (changed.has(scope.backendId)) save.run({ ...scope, bindings: JSON.stringify(scope.bindings) });
      }
      return [...current.values()];
    }).immediate();
  }
}
