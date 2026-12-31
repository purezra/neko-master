import type Database from 'better-sqlite3';
import type {
  TrafficPath,
  HonkProviderSnapshot,
  HonkProviderHistory,
  HonkNodeMapping,
  HonkGroup,
  HonkUsageDailyBucket,
  HonkUsageRow,
  HonkUsageSource,
} from '@neko-master/shared';

export interface HonkProviderSnapshotInput {
  providerId: string;
  provider: string;
  hour: string;
  observedAt: string;
  nodeCount: number;
  uploadBytes: number | null;
  downloadBytes: number | null;
  totalBytes: number | null;
  expiresAt: string | null;
  status: string;
}

export interface HonkOutboundStateRow {
  kind: string;
  name: string;
  counterSince: string | null;
  instanceId: string | null;
  uploadBytes: number;
  downloadBytes: number;
  totalConnections: number;
  activeConnections: number;
  observedAt: string;
}

export interface HonkUsageDeltaRow {
  source: HonkUsageSource;
  provider: string;
  policyGroup: string;
  outboundKind: string;
  attribution: string;
  upload: number;
  download: number;
  connections: number;
  resets: number;
}

export interface HonkCoverageRow {
  minute: string;
  observedAt: string;
  status: string;
  reset: boolean;
  partial: boolean;
  reason: string | null;
}

export interface HonkUsageQueryFilters {
  provider?: string;
  group?: string;
  source?: HonkUsageSource;
}

export interface HonkSamplerStateRow {
  observedAt: string | null;
  counterSince: string | null;
  instanceId: string | null;
  lastError: string | null;
  updatedAt: string;
}

function parseGroupIds(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw ?? '[]')) as unknown;
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : [];
  } catch {
    return [];
  }
}

function toProviderSnapshot(row: Record<string, unknown>): HonkProviderSnapshot {
  return {
    provider: String(row.provider ?? ''),
    providerId: String(row.provider_id ?? ''),
    observedAt: String(row.observed_at ?? ''),
    hour: String(row.hour ?? ''),
    nodeCount: Number(row.node_count ?? 0),
    uploadBytes: row.upload_bytes === null || row.upload_bytes === undefined ? null : Number(row.upload_bytes),
    downloadBytes: row.download_bytes === null || row.download_bytes === undefined ? null : Number(row.download_bytes),
    totalBytes: row.total_bytes === null || row.total_bytes === undefined ? null : Number(row.total_bytes),
    expiresAt: row.expires_at === null || row.expires_at === undefined ? null : String(row.expires_at),
    status: String(row.status ?? 'ok'),
  };
}

export class HonkUsageRepository {
  constructor(private db: Database.Database) {}

  commitSample<T>(persist: () => T): T {
    return this.db.transaction(persist)();
  }

  sealInventory(backendId: number): void {
    this.db.prepare(`UPDATE provider_evidence SET sealed = 1 WHERE backend_id = ? AND sealed = 0`).run(backendId);
  }

  /** Store one compact identity map for consecutive complete snapshots. Never extend across a pause. */
  observeInventory(backendId: number, at: number, entries: Array<[string, string, string, string]>, maxGap: number): void {
    const previous = this.db.prepare(`SELECT since_ms, through_ms, sealed, identities FROM provider_evidence
      WHERE backend_id = ? ORDER BY since_ms DESC LIMIT 1`).get(backendId) as
      { since_ms: number; through_ms: number; sealed: number; identities: string } | undefined;
    const identities = JSON.stringify(entries);
    if (previous) {
      if (at <= previous.through_ms) {
        if (at < previous.through_ms || previous.identities !== identities) this.sealInventory(backendId);
        return;
      }
      if (!previous.sealed && at - previous.through_ms <= maxGap && previous.identities === identities) {
        this.db.prepare('UPDATE provider_evidence SET through_ms = ? WHERE backend_id = ? AND since_ms = ?')
          .run(at, backendId, previous.since_ms);
        return;
      }
      if (!previous.sealed) this.sealInventory(backendId);
    }
    this.db.prepare('INSERT INTO provider_evidence(backend_id, since_ms, through_ms, identities) VALUES (?, ?, ?, ?)')
      .run(backendId, at, at, identities);
  }

  attachInventory(backendId: number, range: { start: string; end: string } | null, paths: TrafficPath[]): void {
    if (!range || !paths.length) return;
    // A switch or sampling gap inside the aggregate leaves the whole path unresolved.
    const row = this.db.prepare(`SELECT identities FROM provider_evidence WHERE backend_id = ?
      AND since_ms <= ? AND through_ms >= ? ORDER BY since_ms DESC LIMIT 1`)
      .get(backendId, Date.parse(range.start), Date.parse(range.end)) as { identities: string } | undefined;
    if (!row) return;
    const entries = JSON.parse(row.identities) as Array<[string, string, string, string]>;
    const index = new Map(entries.map(([kind, key, id, name]) => [JSON.stringify([kind, key]), { id, name }]));
    for (const path of paths) {
      if (path.attribution === 'builtin') continue;
      const item = index.get(JSON.stringify(path.leaf ? ['node', path.leaf] : ['group', path.group]));
      if (!item) continue;
      if (!item.id) { path.attribution = 'ambiguous'; continue; }
      path.providerId = item.id;
      path.provider = item.name;
      path.attribution = 'mapped';
    }
  }

  clearOutboundBaseline(backendId: number): void {
    this.sealInventory(backendId);
    this.db.prepare('DELETE FROM honk_outbound_state WHERE backend_id = ?').run(backendId);
  }

  saveProviderSnapshots(backendId: number, rows: HonkProviderSnapshotInput[]): void {
    if (!rows.length) return;
    const statement = this.db.prepare(`INSERT INTO honk_provider_snapshots
      (backend_id, provider_id, provider, hour, observed_at, node_count, upload_bytes, download_bytes, total_bytes, expires_at, status)
      VALUES (@backendId, @providerId, @provider, @hour, @observedAt, @nodeCount, @uploadBytes, @downloadBytes, @totalBytes, @expiresAt, @status)
      ON CONFLICT(backend_id, provider_id, hour) DO UPDATE SET
        provider = excluded.provider, observed_at = excluded.observed_at, node_count = excluded.node_count,
        upload_bytes = excluded.upload_bytes, download_bytes = excluded.download_bytes,
        total_bytes = excluded.total_bytes, expires_at = excluded.expires_at, status = excluded.status`);
    this.db.transaction(() => {
      for (const row of rows) statement.run({ backendId, ...row });
    })();
  }

  saveNodes(backendId: number, observedAt: string, rows: HonkNodeMapping[]): void {
    const insert = this.db.prepare(`INSERT INTO honk_nodes
      (backend_id, node_id, name, protocol, subscription_tag, provider_id, provider, group_ids, observed_at)
      VALUES (@backendId, @id, @name, @protocol, @subscriptionTag, @providerId, @provider, @groupIds, @observedAt)`);
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM honk_nodes WHERE backend_id = ?').run(backendId);
      for (const row of rows) {
        insert.run({
          backendId,
          id: row.id,
          name: row.name,
          protocol: row.protocol,
          subscriptionTag: row.subscriptionTag,
          providerId: row.providerId,
          provider: row.provider,
          groupIds: JSON.stringify(row.groupIds),
          observedAt,
        });
      }
    })();
  }

  getNodes(backendId: number): HonkNodeMapping[] {
    const rows = this.db.prepare(`SELECT node_id, name, protocol, subscription_tag, provider_id, provider, group_ids
      FROM honk_nodes WHERE backend_id = ? ORDER BY name, node_id`).all(backendId) as Array<Record<string, unknown>>;
    return rows.map(row => ({
      id: String(row.node_id),
      name: String(row.name),
      protocol: row.protocol === null ? null : String(row.protocol),
      subscriptionTag: row.subscription_tag === null ? null : String(row.subscription_tag),
      providerId: row.provider_id === null ? null : String(row.provider_id),
      provider: String(row.provider ?? ''),
      groupIds: parseGroupIds(row.group_ids),
    }));
  }

  saveGroups(backendId: number, observedAt: string, groups: HonkGroup[]): void {
    const insert = this.db.prepare(`INSERT INTO honk_groups
      (backend_id, group_id, name, exit, tcp_member_id, udp_member_id, observed_at)
      VALUES (@backendId, @id, @name, @exit, @tcpMemberId, @udpMemberId, @observedAt)`);
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM honk_groups WHERE backend_id = ?').run(backendId);
      for (const group of groups) {
        insert.run({
          backendId,
          id: group.id,
          name: group.name,
          exit: group.exit,
          tcpMemberId: group.selection?.tcp_member_id ?? null,
          udpMemberId: group.selection?.udp_member_id ?? null,
          observedAt,
        });
      }
    })();
  }

  getGroups(backendId: number): HonkGroup[] {
    const rows = this.db.prepare(`SELECT group_id, name, exit, tcp_member_id, udp_member_id
      FROM honk_groups WHERE backend_id = ? ORDER BY name, group_id`).all(backendId) as Array<Record<string, unknown>>;
    return rows.map(row => {
      const tcp = row.tcp_member_id === null ? null : String(row.tcp_member_id);
      const udp = row.udp_member_id === null ? null : String(row.udp_member_id);
      return {
        id: String(row.group_id),
        name: String(row.name),
        exit: row.exit === null ? null : String(row.exit),
        selection: tcp === null && udp === null ? null : { tcp_member_id: tcp, udp_member_id: udp },
      };
    });
  }

  getOutboundStates(backendId: number): HonkOutboundStateRow[] {
    const rows = this.db.prepare(`SELECT kind, name, counter_since, instance_id, upload_bytes, download_bytes,
      total_connections, active_connections, observed_at FROM honk_outbound_state WHERE backend_id = ?`)
      .all(backendId) as Array<Record<string, unknown>>;
    return rows.map(row => ({
      kind: String(row.kind),
      name: String(row.name),
      counterSince: row.counter_since === null ? null : String(row.counter_since),
      instanceId: row.instance_id === null ? null : String(row.instance_id),
      uploadBytes: Number(row.upload_bytes ?? 0),
      downloadBytes: Number(row.download_bytes ?? 0),
      totalConnections: Number(row.total_connections ?? 0),
      activeConnections: Number(row.active_connections ?? 0),
      observedAt: String(row.observed_at ?? ''),
    }));
  }

  replaceOutboundStates(backendId: number, rows: HonkOutboundStateRow[]): void {
    const insert = this.db.prepare(`INSERT INTO honk_outbound_state
      (backend_id, kind, name, counter_since, instance_id, upload_bytes, download_bytes, total_connections, active_connections, observed_at)
      VALUES (@backendId, @kind, @name, @counterSince, @instanceId, @uploadBytes, @downloadBytes, @totalConnections, @activeConnections, @observedAt)`);
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM honk_outbound_state WHERE backend_id = ?').run(backendId);
      for (const row of rows) insert.run({ backendId, ...row });
    })();
  }

  addUsage(backendId: number, minute: string, rows: HonkUsageDeltaRow[]): void {
    if (!rows.length) return;
    const statement = this.db.prepare(`INSERT INTO honk_usage_minutes
      (backend_id, minute, source, provider, policy_group, outbound_kind, attribution, upload, download, connections, resets)
      VALUES (@backendId, @minute, @source, @provider, @policyGroup, @outboundKind, @attribution, @upload, @download, @connections, @resets)
      ON CONFLICT(backend_id, minute, source, provider, policy_group, outbound_kind, attribution) DO UPDATE SET
        upload = upload + excluded.upload, download = download + excluded.download,
        connections = connections + excluded.connections, resets = resets + excluded.resets`);
    this.db.transaction(() => {
      for (const row of rows) statement.run({ backendId, minute, ...row });
    })();
  }

  recordCoverage(backendId: number, coverage: HonkCoverageRow): void {
    const select = this.db.prepare(`SELECT status, reset, partial, reason
      FROM honk_usage_coverage WHERE backend_id = ? AND minute = ?`);
    const upsert = this.db.prepare(`INSERT INTO honk_usage_coverage
      (backend_id, minute, observed_at, status, reset, partial, reason)
      VALUES (@backendId, @minute, @observedAt, @status, @reset, @partial, @reason)
      ON CONFLICT(backend_id, minute) DO UPDATE SET
        observed_at = excluded.observed_at,
        status = excluded.status,
        reset = excluded.reset,
        partial = excluded.partial,
        reason = excluded.reason`);
    this.db.transaction(() => {
      const existing = select.get(backendId, coverage.minute) as Record<string, unknown> | undefined;
      const existingStatus = existing ? String(existing.status ?? '') : '';
      const status = !existing
        ? coverage.status
        : existingStatus === coverage.status
          ? coverage.status
          : existingStatus === 'error'
            ? coverage.status
            : 'partial';
      const reset = (existing && Number(existing.reset) === 1) || coverage.reset ? 1 : 0;
      const partial = (existing && Number(existing.partial) === 1) || coverage.partial ? 1 : 0;
      const reasons = new Set<string>();
      for (const raw of [existing?.reason, coverage.reason]) {
        if (typeof raw !== 'string' || !raw) continue;
        for (const token of raw.split(',')) {
          const trimmed = token.trim();
          if (trimmed) reasons.add(trimmed);
        }
      }
      upsert.run({
        backendId,
        minute: coverage.minute,
        observedAt: coverage.observedAt,
        status,
        reset,
        partial,
        reason: reasons.size > 0 ? [...reasons].join(',') : null,
      });
    })();
  }

  saveSamplerState(backendId: number, state: Omit<HonkSamplerStateRow, 'updatedAt'>): void {
    this.db.prepare(`INSERT INTO honk_sampler_state
      (backend_id, observed_at, counter_since, instance_id, last_error, updated_at)
      VALUES (@backendId, @observedAt, @counterSince, @instanceId, @lastError, @updatedAt)
      ON CONFLICT(backend_id) DO UPDATE SET
        observed_at = excluded.observed_at, counter_since = excluded.counter_since,
        instance_id = excluded.instance_id, last_error = excluded.last_error, updated_at = excluded.updated_at`)
      .run({ backendId, ...state, updatedAt: new Date().toISOString() });
  }

  getSamplerState(backendId: number): HonkSamplerStateRow | null {
    const row = this.db.prepare(`SELECT observed_at, counter_since, instance_id, last_error, updated_at
      FROM honk_sampler_state WHERE backend_id = ?`).get(backendId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      observedAt: row.observed_at === null ? null : String(row.observed_at),
      counterSince: row.counter_since === null ? null : String(row.counter_since),
      instanceId: row.instance_id === null ? null : String(row.instance_id),
      lastError: row.last_error === null ? null : String(row.last_error),
      updatedAt: String(row.updated_at ?? ''),
    };
  }

  queryUsage(backendId: number, startMinute: string, endMinute: string, filters: HonkUsageQueryFilters = {}): HonkUsageRow[] {
    const clauses = ['backend_id = @backendId', 'minute >= @startMinute', 'minute < @endMinute'];
    const params: Record<string, string | number> = { backendId, startMinute, endMinute };
    if (filters.provider !== undefined) { clauses.push('provider = @provider'); params.provider = filters.provider; }
    if (filters.group !== undefined) { clauses.push('policy_group = @group'); params.group = filters.group; }
    if (filters.source !== undefined) { clauses.push('source = @source'); params.source = filters.source; }
    const rows = this.db.prepare(`SELECT provider, policy_group AS "group", source, outbound_kind AS kind, attribution,
      SUM(upload) AS upload, SUM(download) AS download, SUM(connections) AS connections, SUM(resets) AS resets
      FROM honk_usage_minutes WHERE ${clauses.join(' AND ')}
      GROUP BY source, provider, policy_group, outbound_kind, attribution
      ORDER BY SUM(upload + download) DESC, provider, policy_group, source, attribution
      LIMIT 1000`).all(params) as Array<Record<string, unknown>>;
    return rows.map(row => {
      const upload = Number(row.upload ?? 0);
      const download = Number(row.download ?? 0);
      return {
        provider: String(row.provider ?? ''),
        group: String(row.group ?? ''),
        source: String(row.source) as HonkUsageSource,
        kind: String(row.kind ?? ''),
        attribution: String(row.attribution) as HonkUsageRow['attribution'],
        upload,
        download,
        totalBytes: upload + download,
        connections: Number(row.connections ?? 0),
        resets: Number(row.resets ?? 0),
      };
    });
  }

  /**
   * Daily engine total derived from persisted top-level outbound deltas. Only
   * policy groups and built-ins are summed; node rows are counters inside those
   * groups and would double-count the same bytes.
   */
  queryDailyUsage(backendId: number, startMinute: string, endMinute: string): HonkUsageDailyBucket[] {
    const rows = this.db.prepare(`SELECT substr(minute, 1, 10) AS day,
      SUM(upload) AS upload, SUM(download) AS download
      FROM honk_usage_minutes
      WHERE backend_id = @backendId AND minute >= @startMinute AND minute < @endMinute
        AND source = 'outbound' AND outbound_kind IN ('group', 'builtin')
      GROUP BY substr(minute, 1, 10)
      ORDER BY day`).all({ backendId, startMinute, endMinute }) as Array<Record<string, unknown>>;
    return rows.map(row => {
      const upload = Number(row.upload ?? 0);
      const download = Number(row.download ?? 0);
      return { day: String(row.day ?? ''), upload, download, totalBytes: upload + download };
    });
  }

  queryCoverage(backendId: number, startMinute: string, endMinute: string): HonkCoverageRow[] {
    const rows = this.db.prepare(`SELECT minute, observed_at, status, reset, partial, reason
      FROM honk_usage_coverage WHERE backend_id = @backendId AND minute >= @startMinute AND minute < @endMinute
      ORDER BY minute`).all({ backendId, startMinute, endMinute }) as Array<Record<string, unknown>>;
    return rows.map(row => ({
      minute: String(row.minute),
      observedAt: String(row.observed_at),
      status: String(row.status),
      reset: Number(row.reset) === 1,
      partial: Number(row.partial) === 1,
      reason: row.reason === null || row.reason === undefined ? null : String(row.reason),
    }));
  }

  queryProviderSnapshots(backendId: number, startHour: string, endHour: string, provider?: string): HonkProviderSnapshot[] {
    const rows = this.db.prepare(`SELECT provider, provider_id, observed_at, hour, node_count, upload_bytes, download_bytes,
      total_bytes, expires_at, status FROM honk_provider_snapshots
      WHERE backend_id = @backendId AND hour >= @startHour AND hour < @endHour
      ${provider === undefined ? '' : 'AND provider = @provider'}
      ORDER BY provider, observed_at, provider_id`)
      .all({ backendId, startHour, endHour, ...(provider === undefined ? {} : { provider }) }) as Array<Record<string, unknown>>;
    return rows.map(toProviderSnapshot);
  }

  getLatestProviderSnapshots(backendId: number): HonkProviderSnapshot[] {
    const rows = this.db.prepare(`SELECT s.provider, s.provider_id, s.observed_at, s.hour, s.node_count,
      s.upload_bytes, s.download_bytes, s.total_bytes, s.expires_at, s.status
      FROM honk_provider_snapshots s
      WHERE s.backend_id = @backendId AND s.hour = (
        SELECT MAX(s2.hour) FROM honk_provider_snapshots s2
        WHERE s2.backend_id = s.backend_id AND s2.provider_id = s.provider_id
      )
      ORDER BY s.provider, s.observed_at DESC`).all({ backendId }) as Array<Record<string, unknown>>;
    return rows.map(toProviderSnapshot);
  }

  groupProviderHistory(backendId: number, startHour: string, endHour: string, provider?: string): HonkProviderHistory[] {
    const snapshots = this.queryProviderSnapshots(backendId, startHour, endHour, provider);
    const latest = this.getLatestProviderSnapshots(backendId).filter(row => provider === undefined || row.provider === provider);
    const grouped = new Map<string, HonkProviderHistory>();
    for (const snapshot of latest) {
      const key = `${snapshot.providerId}\u0000${snapshot.provider}`;
      if (!grouped.has(key)) grouped.set(key, { provider: snapshot.provider, providerId: snapshot.providerId, latest: snapshot, snapshots: [] });
    }
    for (const snapshot of snapshots) {
      const key = `${snapshot.providerId}\u0000${snapshot.provider}`;
      if (!grouped.has(key)) grouped.set(key, { provider: snapshot.provider, providerId: snapshot.providerId, latest: null, snapshots: [] });
      grouped.get(key)!.snapshots.push(snapshot);
    }
    return [...grouped.values()].map(entry => ({ ...entry,
      latest: entry.latest ?? entry.snapshots.at(-1) ?? null,
      snapshots: entry.snapshots.sort((a, b) => a.observedAt.localeCompare(b.observedAt)),
    })).sort((a, b) => a.provider.localeCompare(b.provider) || a.providerId.localeCompare(b.providerId));
  }

  deleteOldUsage(cutoffHour: string): number {
    let changes = 0;
    changes += this.db.prepare('DELETE FROM honk_usage_minutes WHERE minute < ?').run(cutoffHour).changes;
    changes += this.db.prepare('DELETE FROM honk_usage_coverage WHERE minute < ?').run(cutoffHour).changes;
    changes += this.db.prepare('DELETE FROM honk_provider_snapshots WHERE hour < ?').run(cutoffHour).changes;
    return changes;
  }
}
