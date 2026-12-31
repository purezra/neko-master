import { randomUUID } from 'node:crypto';
import type { ConnectionPage, ConnectionLimitReason, Connection, DiagnosticConnection, DiagnosticConnectionsPage, DiagnosticServiceId } from '@neko-master/shared';
import { matchesDiagnosticService } from './service-filter.js';

const RETENTION_MS = 5 * 60_000;
const MAX_CONNECTIONS = 10_000;

type BackendObservations = {
  rows: Map<string, DiagnosticConnection>;
  sampledAt: number;
  observingSince: number;
  truncatedAt: number;
};

type Filters = {
  minutes: number;
  search?: string;
  service?: DiagnosticServiceId;
  outbound?: string;
  device?: string;
  activeOnly?: boolean;
};

type Snapshot = {
  backendId: number;
  scope: string;
  expires: number;
  size: number;
  rows: DiagnosticConnection[];
  summary: Omit<ConnectionPage, 'rows' | 'nextCursor' | 'returned'>;
};

const PAGE_SIZE = 100;
const MAX_SNAPSHOT_BYTES = 32 * 1024 * 1024;

function summarize(rows: DiagnosticConnection[]) {
  type Aggregate = { active: number; bytes: number; count: number };
  const devices = new Map<string, Aggregate>();
  const groups = new Map<string, Aggregate>();
  let active = 0;
  function add(map: Map<string, Aggregate>, key: string | undefined, row: DiagnosticConnection) {
    if (!key) return;
    const entry = map.get(key) ?? { active: 0, bytes: 0, count: 0 };
    entry.active += Number(row.active);
    entry.bytes += row.upload + row.download;
    entry.count++;
    map.set(key, entry);
  }
  for (const row of rows) {
    active += Number(row.active);
    add(devices, row.sourceIP, row);
    add(groups, row.chains.at(-1), row);
  }
  const top = (items: Map<string, Aggregate>) => [...items].sort((a, b) =>
    b[1].bytes - a[1].bytes || b[1].active - a[1].active || a[0].localeCompare(b[0])).slice(0, 50);
  return {
    active,
    devices: top(devices).map(([sourceIP, stats]) => ({ sourceIP, ...stats })),
    groups: top(groups).map(([name, stats]) => ({ name, ...stats })),
  };
}

export class RecentConnections {
  private snapshots = new Map<string, Snapshot>();
  private limits = new Map<number, Map<ConnectionLimitReason, number>>();

  sampledAt(backendId: number): number | null {
    return this.backends.get(backendId)?.sampledAt ?? null;
  }

  failure(backendId: number, reason: ConnectionLimitReason, now = Date.now()): void {
    const issues = this.limits.get(backendId) ?? new Map();
    issues.set(reason, now);
    this.limits.set(backendId, issues);
  }

  private backends = new Map<number, BackendObservations>();

  observe(backendId: number, connections: Connection[], now = Date.now()): void {
    const state = this.backends.get(backendId) ?? {
      rows: new Map<string, DiagnosticConnection>(), sampledAt: now, observingSince: now, truncatedAt: 0,
    };
    state.sampledAt = now;
    this.backends.set(backendId, state);
    const current = new Set(connections.map(row => row?.id));
    for (const [id, row] of state.rows) {
      if (row.lastSeen < now - RETENTION_MS) state.rows.delete(id);
      // Frozen pages share row objects. Never mutate a row already published.
      else if (row.active && !current.has(id)) state.rows.set(id, { ...row, active: false });
    }
    for (const connection of connections) {
      if (!connection || typeof connection.id !== 'string' || !connection.id) continue;
      const metadata = connection.metadata ?? {};
      const previous = state.rows.get(connection.id);
      const sameConnection = previous?.start === (connection.start || '');
      // Delete/reinsert so the oldest observations can be evicted in O(1).
      state.rows.delete(connection.id);
      state.rows.set(connection.id, {
        id: connection.id,
        host: metadata.host || metadata.sniffHost || '',
        destinationIP: metadata.destinationIP || '', destinationPort: String(metadata.destinationPort ?? ''),
        sourceIP: metadata.sourceIP || '', sourcePort: String(metadata.sourcePort ?? ''),
        network: metadata.network || '', process: metadata.process || '',
        chains: Array.isArray(connection.chains) ? [...connection.chains] : [],
        rule: connection.rule || '', rulePayload: connection.rulePayload || '',
        honkRouting: connection.honkRouting,
        upload: connection.upload || 0, download: connection.download || 0, start: connection.start || '',
        firstSeen: sameConnection ? previous.firstSeen : now,
        firstUploadAt: connection.upload > 0 ? (sameConnection ? previous.firstUploadAt ?? now : now) : undefined,
        lastSeen: now, active: true,
      });
      if (state.rows.size > MAX_CONNECTIONS) {
        state.rows.delete(state.rows.keys().next().value!);
        state.truncatedAt = now;
      }
    }
  }

  query(
    backendId: number, minutes: number, search = '', offset = 0, now = Date.now(),
    service?: DiagnosticServiceId, outbound?: string,
  ): DiagnosticConnectionsPage {
    const state = this.backends.get(backendId);
    if (!state) return { connections: [], total: 0, sampledAt: null, observingSince: null, truncated: false };
    const matches = this.matchRows(state, { minutes, search, service, outbound }, now);
    return {
      connections: matches.slice(offset, offset + PAGE_SIZE), total: matches.length,
      sampledAt: state.sampledAt, observingSince: state.observingSince,
      truncated: this.reasons(backendId, minutes, now).length > 0,
    };
  }

  private reasons(id: number, minutes: number, now: number): ConnectionLimitReason[] {
    const cutoff = now - minutes * 60_000;
    const reasons: ConnectionLimitReason[] = [];
    const truncatedAt = this.backends.get(id)?.truncatedAt;
    if (truncatedAt && truncatedAt > cutoff) reasons.push('memory_evicted');
    for (const [reason, at] of this.limits.get(id) ?? []) if (at > cutoff) reasons.push(reason);
    return reasons;
  }

  private matchRows(state: BackendObservations, filters: Filters, now: number): DiagnosticConnection[] {
    const { minutes, search = '', outbound, service, device, activeOnly } = filters;
    const term = search.trim().toLowerCase();
    const matches: DiagnosticConnection[] = [];
    for (const [id, row] of state.rows) {
      if (row.lastSeen < now - RETENTION_MS) { state.rows.delete(id); continue; }
      if (row.lastSeen < now - minutes * 60_000) continue;
      if (activeOnly && !row.active) continue;
      if (device && row.sourceIP !== device) continue;
      if (service && !matchesDiagnosticService(row, service)) continue;
      if (outbound && row.chains.at(-1) !== outbound) continue;
      if (term && ![row.host, row.destinationIP, row.sourceIP, row.process, row.rule, row.rulePayload, ...row.chains]
        .some(value => value.toLowerCase().includes(term))) continue;
      matches.push(row);
    }
    matches.sort((a, b) => b.lastSeen - a.lastSeen || b.firstSeen - a.firstSeen || a.id.localeCompare(b.id));
    return matches;
  }

  page(backendId: number, filters: Filters, owner: string, cursor?: string, now = Date.now()): ConnectionPage | null {
    const scope = JSON.stringify([backendId, owner, filters.minutes, filters.search, filters.service,
      filters.outbound, filters.device, !!filters.activeOnly]);
    for (const [id, item] of this.snapshots) if (item.expires <= now) this.snapshots.delete(id);
    let snapshot: Snapshot;
    let offset = 0;
    if (cursor) {
      const [id, position, extra] = cursor.split('.');
      const found = this.snapshots.get(id);
      offset = Number(position);
      if (!found || found.scope !== scope || extra !== undefined || !position || !Number.isSafeInteger(offset) ||
          offset < 0 || offset >= found.rows.length || offset % PAGE_SIZE !== 0) return null;
      snapshot = found;
    } else {
      const state = this.backends.get(backendId);
      const rows = state ? this.matchRows(state, filters, now) : [];
      const snapshotId = randomUUID();
      const summary = {
        backendId, snapshotId, sampledAt: this.sampledAt(backendId), matched: rows.length,
        truncatedReasons: this.reasons(backendId, filters.minutes, now), ...summarize(rows),
      };
      snapshot = { backendId, scope, expires: now + 30_000, size: 0, rows, summary };
      if (rows.length > PAGE_SIZE) {
        // Conservative estimate for retained objects and UTF-16 strings.
        snapshot.size = rows.reduce((size, row) => size + 512 + 2 * (row.id.length + row.host.length +
          row.sourceIP.length + row.destinationIP.length + row.process.length + row.rule.length + row.rulePayload.length +
          row.start.length + row.network.length + row.sourcePort.length + row.destinationPort.length +
          row.chains.reduce((n, name) => n + name.length + 16, 0)), 0);
        const local = [...this.snapshots].filter(([, item]) => item.backendId === backendId);
        if (local.length >= 4) this.snapshots.delete(local[0][0]);
        let size = [...this.snapshots.values()].reduce((sum, item) => sum + item.size, snapshot.size);
        for (const [id, item] of this.snapshots) {
          if (size <= MAX_SNAPSHOT_BYTES) break;
          this.snapshots.delete(id);
          size -= item.size;
        }
        if (size <= MAX_SNAPSHOT_BYTES) this.snapshots.set(snapshotId, snapshot);
        else summary.truncatedReasons.push('memory_evicted');
      }
    }
    const rows = snapshot.rows.slice(offset, offset + PAGE_SIZE);
    const next = offset + rows.length;
    const { snapshotId, truncatedReasons } = snapshot.summary;
    const nextCursor = next < snapshot.rows.length && this.snapshots.has(snapshotId) ? `${snapshotId}.${next}` : null;
    return {
      ...snapshot.summary, rows, returned: rows.length, nextCursor,
      truncatedReasons: nextCursor ? [...truncatedReasons, 'page_pending'] : truncatedReasons,
    };
  }

  clear(backendId: number): void {
    this.backends.delete(backendId);
    this.limits.delete(backendId);
    for (const [id, item] of this.snapshots) if (item.backendId === backendId) this.snapshots.delete(id);
  }
}
