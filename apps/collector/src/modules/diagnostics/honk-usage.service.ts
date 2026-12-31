import { honkTotals, isAgentBackendUrl } from '@neko-master/shared';
import type { HonkGroup, HonkGroupDiagnostic, HonkGroupDiagnosticNode, HonkGroupDiagnosisReason, HonkNode, HonkNodeMapping, HonkProvider, HonkUsageAttribution, HonkUsageHistory, HonkUsageSource } from '@neko-master/shared';
import type { BackendConfig, StatsDatabase } from '../db/db.js';
import {
  getHonkConnectionsSnapshot,
  getHonkGroups,
  getHonkNodes,
  getHonkOutbounds,
  getHonkProviders,
  type HonkConnectionObservation,
} from '../../shared/utils/dae-api.js';
import type { HonkCoverageRow, HonkOutboundStateRow, HonkUsageDeltaRow, HonkUsageQueryFilters } from '../../database/repositories/honk-usage.repository.js';

const OBSERVATION_TIMEOUT_MS = 8_000;
const MAX_COUNTER = BigInt(Number.MAX_SAFE_INTEGER);

interface ConnectionBaseline {
  instanceId: string | null;
  rows: Map<string, { upload: number; download: number }>;
}

interface UsageAccumulator {
  source: HonkUsageSource;
  provider: string;
  policyGroup: string;
  outboundKind: string;
  attribution: HonkUsageAttribution;
  upload: bigint;
  download: bigint;
  connections: number;
  resets: number;
}

interface SampleResult {
  providers?: HonkProvider[];
  nodes?: HonkNode[];
  groups?: HonkGroup[];
  outbounds?: Awaited<ReturnType<typeof getHonkOutbounds>>;
  connections?: Awaited<ReturnType<typeof getHonkConnectionsSnapshot>>;
  errors: string[];
}

function minuteFloorKey(iso: string): string {
  const ms = Date.parse(iso);
  return new Date(Math.floor(ms / 60_000) * 60_000).toISOString().slice(0, 16) + ':00';
}

function minuteCeilKey(ms: number): string {
  return new Date(Math.ceil(ms / 60_000) * 60_000).toISOString().slice(0, 16) + ':00';
}

function hourFloorKey(ms: number): string {
  return new Date(Math.floor(ms / 3_600_000) * 3_600_000).toISOString().slice(0, 13) + ':00:00';
}

function hourCeilKey(ms: number): string {
  return new Date(Math.ceil(ms / 3_600_000) * 3_600_000).toISOString().slice(0, 13) + ':00:00';
}

function safeCounterInt(value: bigint | number): { value: number; overflow: boolean } {
  const big = typeof value === 'bigint' ? value : BigInt(Math.max(0, Math.trunc(value)));
  if (big < 0n) return { value: 0, overflow: false };
  if (big > MAX_COUNTER) return { value: Number.MAX_SAFE_INTEGER, overflow: true };
  return { value: Number(big), overflow: false };
}

function storedCounterToBigInt(value: number): bigint {
  return BigInt(Math.max(0, Math.trunc(value)));
}

function safeNullableProviderCounter(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const big = BigInt(value);
  return big <= MAX_COUNTER ? Number(big) : null;
}

function uniqueProviders(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => typeof value === 'string' && value.trim() !== ''))];
}

function resolveProvider(values: Array<string | null | undefined>): { provider: string; attribution: 'mapped' | 'unknown' | 'ambiguous' } {
  const providers = uniqueProviders(values);
  if (providers.length === 1) return { provider: providers[0], attribution: 'mapped' };
  if (providers.length > 1) return { provider: '', attribution: 'ambiguous' };
  return { provider: '', attribution: 'unknown' };
}

function addUsage(
  map: Map<string, UsageAccumulator>,
  input: Omit<UsageAccumulator, 'upload' | 'download'> & { upload: bigint; download: bigint },
): void {
  if (input.upload === 0n && input.download === 0n && input.connections === 0 && input.resets === 0) return;
  const key = [input.source, input.provider, input.policyGroup, input.outboundKind, input.attribution].join('\u0000');
  const existing = map.get(key);
  if (existing) {
    existing.upload += input.upload;
    existing.download += input.download;
    existing.connections += input.connections;
    existing.resets += input.resets;
  } else {
    map.set(key, { ...input });
  }
}

function toDeltaRows(map: Map<string, UsageAccumulator>): HonkUsageDeltaRow[] {
  return [...map.values()].flatMap(row => {
    const upload = safeCounterInt(row.upload);
    const download = safeCounterInt(row.download);
    if (upload.value === 0 && download.value === 0 && row.connections === 0 && row.resets === 0) return [];
    return [{
      source: row.source,
      provider: row.provider,
      policyGroup: row.policyGroup,
      outboundKind: row.outboundKind,
      attribution: row.attribution,
      upload: upload.value,
      download: download.value,
      connections: row.connections,
      resets: row.resets,
    }];
  });
}

function nodeProviderMap(nodes: HonkNode[], providers: HonkProvider[]): HonkNodeMapping[] {
  const providerById = new Map(providers.map(provider => [provider.id, provider]));
  return nodes.map(node => {
    const tag = typeof node.subscription_tag === 'string' && node.subscription_tag.trim()
      ? node.subscription_tag.trim() : null;
    const provider = node.provider_id ? providerById.get(node.provider_id) : undefined;
    // Node names are never used to guess an airport. Subscription tag is the
    // configured subtag label; otherwise only a subscription provider's name
    // (by provider_id) is accepted. Inline/file nodes stay unattributed.
    const resolved = tag ?? (provider?.kind === 'subscription' ? provider.name : '');
    return {
      id: node.id,
      name: node.name,
      protocol: node.protocol,
      subscriptionTag: tag,
      providerId: node.provider_id,
      provider: resolved ?? '',
      groupIds: node.group_ids,
    };
  });
}

type ProviderAttribution = 'mapped' | 'partial' | 'unknown' | 'ambiguous';

function providerFromLeaves(leaves: HonkNodeMapping[], partial: boolean): { provider: string; attribution: ProviderAttribution } {
  const providers = uniqueProviders(leaves.map(leaf => leaf.provider));
  if (providers.length === 1) {
    const unattributed = leaves.some(leaf => !leaf.provider);
    return { provider: providers[0], attribution: partial || unattributed ? 'partial' : 'mapped' };
  }
  if (providers.length > 1) return { provider: '', attribution: 'ambiguous' };
  return { provider: '', attribution: 'unknown' };
}

/**
 * Honk only exposes the latest selection for a group, and scores TCP and UDP
 * separately, so `tcp_member_id` and `udp_member_id` can point at different
 * airports. Group counters are not split by transport, so follow one current
 * selection path, preferring TCP (proxied QUIC is blocked, so proxied bytes
 * are almost all TCP). A group that directly owns nodes is attributed statically
 * only when all of its nodes belong to the same airport; a mixed-airport group
 * (e.g. the merged r_* groups) follows its selection like any group-of-groups.
 * Anything reached through a chain is marked partial because the chosen airport
 * may have changed during the counter window.
 */
function resolveGroupProvider(
  group: HonkGroup,
  groupsById: ReadonlyMap<string, HonkGroup>,
  nodeById: ReadonlyMap<string, HonkNodeMapping>,
  directByGroupId: ReadonlyMap<string, HonkNodeMapping[]>,
): { provider: string; attribution: ProviderAttribution } {
  const direct = directByGroupId.get(group.id) ?? [];
  if (direct.length) {
    const staticResult = providerFromLeaves(direct, false);
    if (staticResult.attribution !== 'ambiguous') return staticResult;
  }
  const selected = providerFromSelection(group, groupsById, nodeById, directByGroupId, new Set(), 0);
  if (selected) return selected;
  if (direct.length) return providerFromLeaves(direct, false);
  return { provider: '', attribution: 'unknown' };
}

function providerFromSelection(
  group: HonkGroup,
  groupsById: ReadonlyMap<string, HonkGroup>,
  nodeById: ReadonlyMap<string, HonkNodeMapping>,
  directByGroupId: ReadonlyMap<string, HonkNodeMapping[]>,
  seenGroups: Set<string>,
  depth: number,
): { provider: string; attribution: ProviderAttribution } | null {
  if (depth > 16 || seenGroups.has(group.id)) return null;
  seenGroups.add(group.id);
  const selection = group.selection;
  const memberIds = [selection?.tcp_member_id, selection?.udp_member_id]
    .filter((value): value is string => typeof value === 'string' && value !== '');
  for (const memberId of new Set(memberIds)) {
    const node = nodeById.get(memberId);
    if (node) {
      if (node.provider) {
        seenGroups.delete(group.id);
        return { provider: node.provider, attribution: 'partial' };
      }
      continue;
    }
    const sub = groupsById.get(memberId);
    if (!sub) continue;
    const subDirect = directByGroupId.get(sub.id) ?? [];
    if (subDirect.length) {
      const fixed = providerFromLeaves(subDirect, false);
      if (fixed.attribution === 'mapped' || fixed.attribution === 'partial') {
        seenGroups.delete(group.id);
        return { provider: fixed.provider, attribution: 'partial' };
      }
    }
    const nested = providerFromSelection(sub, groupsById, nodeById, directByGroupId, seenGroups, depth + 1);
    if (nested?.provider) {
      seenGroups.delete(group.id);
      return { provider: nested.provider, attribution: 'partial' };
    }
  }
  seenGroups.delete(group.id);
  return null;
}


function diagnosticNode(node: HonkNodeMapping, role: 'member' | 'selected'): HonkGroupDiagnosticNode {
  return {
    id: node.id,
    name: node.name,
    provider: node.provider,
    providerId: node.providerId,
    subscriptionTag: node.subscriptionTag,
    member: role === 'member',
    selected: role === 'selected',
  };
}

function mergeDiagnosticNodes(...lists: HonkGroupDiagnosticNode[][]): HonkGroupDiagnosticNode[] {
  const byId = new Map<string, HonkGroupDiagnosticNode>();
  for (const list of lists) {
    for (const node of list) {
      const existing = byId.get(node.id);
      if (existing) {
        existing.member = existing.member || node.member;
        existing.selected = existing.selected || node.selected;
      } else {
        byId.set(node.id, { ...node });
      }
    }
  }
  return [...byId.values()];
}

function selectionMemberIds(group: HonkGroup): string[] {
  const selection = group.selection;
  return [...new Set([selection?.tcp_member_id, selection?.udp_member_id]
    .filter((value): value is string => typeof value === 'string' && value !== ''))];
}

interface SelectionTrace {
  provider: string;
  nested: boolean;
  path: string[];
  nodes: HonkGroupDiagnosticNode[];
}

function traceProviderSelection(
  group: HonkGroup,
  groupsById: ReadonlyMap<string, HonkGroup>,
  nodeById: ReadonlyMap<string, HonkNodeMapping>,
  directByGroupId: ReadonlyMap<string, HonkNodeMapping[]>,
  seenGroups: Set<string>,
  depth: number,
  path: string[],
  nested: boolean,
): SelectionTrace | null {
  if (depth > 16 || seenGroups.has(group.id)) return null;
  seenGroups.add(group.id);
  for (const memberId of selectionMemberIds(group)) {
    const node = nodeById.get(memberId);
    if (node) {
      if (node.provider) {
        seenGroups.delete(group.id);
        return { provider: node.provider, nested, path: [...path, node.name], nodes: [diagnosticNode(node, 'selected')] };
      }
      continue;
    }
    const sub = groupsById.get(memberId);
    if (!sub) continue;
    const subDirect = directByGroupId.get(sub.id) ?? [];
    if (subDirect.length) {
      const fixed = providerFromLeaves(subDirect, false);
      if (fixed.attribution === 'mapped' || fixed.attribution === 'partial') {
        seenGroups.delete(group.id);
        return {
          provider: fixed.provider,
          nested: true,
          path: [...path, sub.name],
          nodes: subDirect.map(node => diagnosticNode(node, 'selected')),
        };
      }
    }
    const nestedTrace = traceProviderSelection(sub, groupsById, nodeById, directByGroupId, seenGroups, depth + 1, [...path, sub.name], true);
    if (nestedTrace?.provider) {
      seenGroups.delete(group.id);
      return nestedTrace;
    }
  }
  seenGroups.delete(group.id);
  return null;
}

function collectSelectionCandidates(
  group: HonkGroup,
  groupsById: ReadonlyMap<string, HonkGroup>,
  nodeById: ReadonlyMap<string, HonkNodeMapping>,
  directByGroupId: ReadonlyMap<string, HonkNodeMapping[]>,
  depth: number,
  seenGroups: Set<string>,
  path: string[],
  out: { nodes: HonkNodeMapping[]; referenced: boolean },
): void {
  if (depth > 16 || seenGroups.has(group.id)) return;
  seenGroups.add(group.id);
  for (const memberId of selectionMemberIds(group)) {
    const node = nodeById.get(memberId);
    if (node) {
      out.referenced = true;
      out.nodes.push(node);
      continue;
    }
    const sub = groupsById.get(memberId);
    if (!sub) continue;
    out.referenced = true;
    path.push(sub.name);
    const subDirect = directByGroupId.get(sub.id) ?? [];
    out.nodes.push(...subDirect);
    collectSelectionCandidates(sub, groupsById, nodeById, directByGroupId, depth + 1, seenGroups, path, out);
  }
  seenGroups.delete(group.id);
}

function diagnoseGroup(
  group: HonkGroup,
  groupsById: ReadonlyMap<string, HonkGroup>,
  nodeById: ReadonlyMap<string, HonkNodeMapping>,
  directByGroupId: ReadonlyMap<string, HonkNodeMapping[]>,
): HonkGroupDiagnostic {
  const direct = directByGroupId.get(group.id) ?? [];
  const directNodes = direct.map(node => diagnosticNode(node, 'member'));

  if (direct.length) {
    const staticResult = providerFromLeaves(direct, false);
    if (staticResult.attribution !== 'ambiguous') {
      const reason: HonkGroupDiagnosisReason = staticResult.attribution === 'unknown'
        ? 'no-provider-id'
        : staticResult.attribution === 'partial' ? 'direct-partial' : 'direct-members';
      return {
        group: group.name, groupId: group.id, exit: group.exit,
        ...staticResult, reason, path: [group.name], nodes: directNodes,
      };
    }
  }

  const trace = traceProviderSelection(group, groupsById, nodeById, directByGroupId, new Set(), 0, [group.name], false);
  if (trace) {
    return {
      group: group.name, groupId: group.id, exit: group.exit,
      provider: trace.provider, attribution: 'partial',
      reason: trace.nested ? 'nested-selection' : 'selected-node',
      path: trace.path,
      nodes: mergeDiagnosticNodes(directNodes, trace.nodes),
    };
  }

  if (direct.length) {
    const staticResult = providerFromLeaves(direct, false);
    return {
      group: group.name, groupId: group.id, exit: group.exit,
      ...staticResult,
      reason: staticResult.attribution === 'ambiguous' ? 'mixed-providers' : 'no-provider-id',
      path: [group.name],
      nodes: directNodes,
    };
  }

  if (!selectionMemberIds(group).length) {
    return {
      group: group.name, groupId: group.id, exit: group.exit,
      provider: '', attribution: 'unknown', reason: 'no-selection', path: [group.name], nodes: [],
    };
  }

  const collected = { nodes: [] as HonkNodeMapping[], referenced: false };
  const path = [group.name];
  collectSelectionCandidates(group, groupsById, nodeById, directByGroupId, 0, new Set(), path, collected);
  if (!collected.nodes.length) {
    return {
      group: group.name, groupId: group.id, exit: group.exit,
      provider: '', attribution: 'unknown',
      reason: collected.referenced ? 'no-selection' : 'selection-unresolved',
      path, nodes: [],
    };
  }
  const candidates = mergeDiagnosticNodes(collected.nodes.map(node => diagnosticNode(node, 'selected')));
  const providers = uniqueProviders(collected.nodes.map(node => node.provider));
  return {
    group: group.name, groupId: group.id, exit: group.exit,
    provider: '', attribution: 'unknown',
    reason: providers.length > 1 ? 'mixed-providers' : 'no-provider-id',
    path,
    nodes: candidates,
  };
}

function diagnoseGroups(groups: HonkGroup[], nodes: HonkNodeMapping[]): HonkGroupDiagnostic[] {
  const groupsById = new Map(groups.map(group => [group.id, group]));
  const nodeById = new Map(nodes.map(node => [node.id, node]));
  const directByGroupId = new Map<string, HonkNodeMapping[]>();
  for (const node of nodes) {
    for (const groupId of node.groupIds) {
      const list = directByGroupId.get(groupId) ?? [];
      list.push(node);
      directByGroupId.set(groupId, list);
    }
  }
  return groups.map(group => diagnoseGroup(group, groupsById, nodeById, directByGroupId));
}

function connectionAttribution(
  row: HonkConnectionObservation,
  nodeById: ReadonlyMap<string, HonkNodeMapping>,
  snapshot: { visibility: string; truncated: boolean },
): { provider: string; attribution: HonkUsageAttribution; policyGroup: string } {
  const policyGroup = row.outbound.trim() || 'unknown';
  const leafId = row.chainIds.at(-1);
  const leaf = leafId ? nodeById.get(leafId) : undefined;
  if (leaf?.provider) {
    // Honk reports visibility=partial when some rows have no chain yet; a row
    // whose evaluation chain ends at a known node still has complete evidence.
    const complete = row.chainSource === 'evaluation' && !snapshot.truncated;
    return { provider: leaf.provider, attribution: complete ? 'mapped' : 'partial', policyGroup };
  }
  if (row.chainIds.length === 0 && ['direct', 'block', 'reject', 'DIRECT', 'REJECT'].includes(policyGroup)) {
    return { provider: '', attribution: 'builtin', policyGroup };
  }
  return { provider: '', attribution: 'unknown', policyGroup };
}

export class HonkUsageService {
  private timer?: NodeJS.Timeout;
  private shutdown = new AbortController();
  private pending = new Map<number, Promise<void>>();
  private requests = new Map<number, AbortController>();
  private configurations = new Map<number, BackendConfig>();
  private lastAttempt = new Map<number, { at: number; failed: boolean }>();
  private failed = new Set<number>();
  private connectionBaselines = new Map<number, ConnectionBaseline>();

  constructor(private db: StatsDatabase) {}

  private supported(backend: Pick<BackendConfig, 'type' | 'url'>): boolean {
    return backend.type === 'honk' && !isAgentBackendUrl(backend.url);
  }

  private canSample(backend: BackendConfig): boolean {
    return !!backend.enabled && !!backend.listening && this.supported(backend);
  }

  private sameGateway(a: BackendConfig, b: BackendConfig): boolean {
    return a.url === b.url && a.token === b.token && a.type === b.type;
  }

  invalidate(id: number): void {
    this.requests.get(id)?.abort();
    this.requests.delete(id);
    this.pending.delete(id);
    this.lastAttempt.delete(id);
    this.failed.delete(id);
    this.connectionBaselines.delete(id);
    this.configurations.delete(id);
    this.db.repos.honkUsage.clearOutboundBaseline(id);
  }

  private minIntervalMs(): number {
    const parsed = Number.parseInt(process.env.HONK_USAGE_MIN_INTERVAL_MS || '1000', 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 1000;
  }

  async sample(backend: BackendConfig, options: { force?: boolean } = {}): Promise<void> {
    if (this.shutdown.signal.aborted) return;
    const current = this.db.getBackend(backend.id);
    if (!current || !this.canSample(current)) {
      this.invalidate(backend.id);
      return;
    }
    if (!this.canSample(backend) || !this.sameGateway(backend, current)) return;
    const previousConfig = this.configurations.get(backend.id);
    if (previousConfig && !this.sameGateway(previousConfig, backend)) this.invalidate(backend.id);
    this.configurations.set(backend.id, { ...backend });
    const pending = this.pending.get(backend.id);
    if (pending) return pending;
    if (!options.force) {
      const previous = this.lastAttempt.get(backend.id);
      const interval = this.minIntervalMs();
      if (previous && Date.now() - previous.at < (previous.failed ? Math.max(interval, 3000) : interval)) return;
    }
    this.lastAttempt.set(backend.id, { at: Date.now(), failed: false });
    const request = new AbortController();
    this.requests.set(backend.id, request);
    const job = this.runSample(backend, request.signal).catch(error => {
      if (request.signal.aborted || this.shutdown.signal.aborted) return;
      this.failed.add(backend.id);
      const previous = this.lastAttempt.get(backend.id);
      if (previous) previous.failed = true;
      console.warn(`[HonkUsage:${backend.id}] Sampling failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
      throw error;
    }).finally(() => {
      if (this.requests.get(backend.id) === request) {
        this.pending.delete(backend.id);
        this.requests.delete(backend.id);
      }
    });
    this.pending.set(backend.id, job);
    return job;
  }

  private async fetchAll(backend: BackendConfig, request: AbortSignal): Promise<SampleResult> {
    const gateway = { ...backend, type: 'honk' as const };
    const signal = AbortSignal.any([request, this.shutdown.signal, AbortSignal.timeout(OBSERVATION_TIMEOUT_MS)]);
    const [providers, nodes, groups, outbounds, connections] = await Promise.allSettled([
      getHonkProviders(gateway, signal),
      getHonkNodes(gateway, signal),
      getHonkGroups(gateway, signal),
      getHonkOutbounds(gateway, signal),
      getHonkConnectionsSnapshot(gateway, signal),
    ]);
    const errors: string[] = [];
    const take = <T>(name: string, result: PromiseSettledResult<T>): T | undefined => {
      if (result.status === 'fulfilled') return result.value;
      errors.push(`${name}: ${result.reason instanceof Error ? result.reason.message : 'Unknown error'}`);
      return undefined;
    };
    return {
      providers: take('providers', providers),
      nodes: take('nodes', nodes),
      groups: take('groups', groups),
      outbounds: take('outbounds', outbounds),
      connections: take('connections', connections),
      errors,
    };
  }

  private async runSample(backend: BackendConfig, request: AbortSignal): Promise<void> {
    const fetchResult = await this.fetchAll(backend, request);
    if (request.aborted || this.shutdown.signal.aborted) return;
    const current = this.db.getBackend(backend.id);
    if (!current || !this.canSample(current) || !this.sameGateway(current, backend)) {
      this.invalidate(backend.id);
      return;
    }
    const result = this.db.repos.honkUsage.commitSample(() => this.persistSample(backend, fetchResult));
    if (result instanceof Error) throw result;
    if (result) this.connectionBaselines.set(backend.id, result);
    if (fetchResult.errors.length) this.failed.add(backend.id);
    else this.failed.delete(backend.id);
  }

  private persistSample(backend: BackendConfig, fetchResult: SampleResult): ConnectionBaseline | Error | undefined {
    let nextBaseline: ConnectionBaseline | undefined;
    const now = new Date().toISOString();
    const observedAt = fetchResult.outbounds?.observed_at && Number.isFinite(Date.parse(fetchResult.outbounds.observed_at))
      ? fetchResult.outbounds.observed_at
      : fetchResult.connections?.observedAt ?? now;
    const minute = minuteFloorKey(observedAt);
    const stateBefore = this.db.repos.honkUsage.getSamplerState(backend.id);
    if (
      fetchResult.providers === undefined &&
      fetchResult.nodes === undefined &&
      fetchResult.groups === undefined &&
      fetchResult.outbounds === undefined &&
      fetchResult.connections === undefined
    ) {
      this.db.repos.honkUsage.sealInventory(backend.id);
      const error = fetchResult.errors.join('; ').slice(0, 500);
      this.db.repos.honkUsage.saveSamplerState(backend.id, {
        observedAt: stateBefore?.observedAt ?? null, counterSince: stateBefore?.counterSince ?? null, instanceId: stateBefore?.instanceId ?? null, lastError: error,
      });
      this.db.repos.honkUsage.recordCoverage(backend.id, {
        minute, observedAt: now, status: 'error', reset: false, partial: true, reason: 'fetch-failed',
      });
      return new Error(error || 'Failed to reach Honk gateway');
    }

    const usage = new Map<string, UsageAccumulator>();
    const partialReasons = new Set<string>();
    let resetInSample = false;
    const baselineSample = !stateBefore;
    const instanceId = fetchResult.connections?.instanceId ?? stateBefore?.instanceId ?? null;
    const counterSince = fetchResult.outbounds?.counter_since ?? stateBefore?.counterSince ?? null;
    const nodes = fetchResult.nodes;
    const providers = fetchResult.providers;
    const hours = hourFloorKey(Date.parse(observedAt));

    if (providers) {
      const snapshots = providers.map(provider => ({
        providerId: provider.id,
        provider: provider.name,
        hour: hours,
        observedAt,
        nodeCount: provider.node_count,
        uploadBytes: safeNullableProviderCounter(provider.traffic?.upload_bytes),
        downloadBytes: safeNullableProviderCounter(provider.traffic?.download_bytes),
        totalBytes: safeNullableProviderCounter(provider.traffic?.total_bytes),
        expiresAt: provider.expires_at,
        status: provider.status,
      }));
      this.db.repos.honkUsage.saveProviderSnapshots(backend.id, snapshots);
    }

    const mappings: HonkNodeMapping[] = nodes ? nodeProviderMap(nodes, providers ?? []) : this.db.repos.honkUsage.getNodes(backend.id);
    if (fetchResult.groups) {
      this.db.repos.honkUsage.saveGroups(backend.id, observedAt, fetchResult.groups);
    }
    const groups = fetchResult.groups ?? this.db.repos.honkUsage.getGroups(backend.id);
    if (nodes) {
      this.db.repos.honkUsage.saveNodes(backend.id, observedAt, mappings);
    }
    const nodeById = new Map(mappings.map(node => [node.id, node]));
    const nodesByName = new Map<string, HonkNodeMapping[]>();
    for (const node of mappings) {
      const list = nodesByName.get(node.name) ?? [];
      list.push(node);
      nodesByName.set(node.name, list);
    }

    const directByGroupId = new Map<string, HonkNodeMapping[]>();
    for (const node of mappings) {
      for (const groupId of node.groupIds) {
        const list = directByGroupId.get(groupId) ?? [];
        list.push(node);
        directByGroupId.set(groupId, list);
      }
    }

    if (nodes && providers && fetchResult.groups && !fetchResult.errors.length) {
      const names = new Map(providers.filter(p => p.kind === 'subscription').map(p => [p.id, p.name]));
      const evidence: Array<[string, string, string, string]> = [];
      const addIdentity = (kind: string, key: string, members: HonkNodeMapping[]) => {
        const ids = new Set(members.map(m => m.providerId));
        if (ids.size > 1) evidence.push([kind, key, '', '']);
        else {
          const id = members[0]?.providerId;
          if (id && names.has(id)) evidence.push([kind, key, id, names.get(id)!]);
        }
      };
      for (const [name, members] of nodesByName) addIdentity('node', name, members);
      const byGroup = new Map<string, HonkNodeMapping[]>();
      for (const group of groups) {
        const members = directByGroupId.get(group.id);
        if (members) byGroup.set(group.name, [...(byGroup.get(group.name) ?? []), ...members]);
      }
      for (const [name, members] of byGroup) addIdentity('group', name, members);
      evidence.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
      const pollMs = Number.parseInt(process.env.HONK_USAGE_POLL_MS || '10000', 10);
      const maxGap = Number.isFinite(pollMs) && pollMs >= 2000 ? pollMs * 3 : 30_000;
      if (stateBefore && (instanceId !== stateBefore.instanceId || counterSince !== stateBefore.counterSince))
        this.db.repos.honkUsage.sealInventory(backend.id);
      this.db.repos.honkUsage.observeInventory(backend.id, Date.parse(observedAt), evidence, maxGap);
    } else {
      this.db.repos.honkUsage.sealInventory(backend.id);
    }

    if (fetchResult.outbounds) {
      const counterSinceValue = fetchResult.outbounds.counter_since;
      const stateRows = this.db.repos.honkUsage.getOutboundStates(backend.id);
      if (!stateRows.length) partialReasons.add('baseline');
      const previousState = new Map(stateRows.map(row => [`${row.kind}\u0000${row.name}`, row]));
      const nextStates: HonkOutboundStateRow[] = [];
      const groupsById = new Map(groups.map(group => [group.id, group]));
      const groupProvider = new Map<string, { provider: string; attribution: ProviderAttribution }>();
      for (const group of groups) {
        groupProvider.set(group.name, resolveGroupProvider(group, groupsById, nodeById, directByGroupId));
      }

      for (const row of fetchResult.outbounds.outbounds) {
        const key = `${row.kind}\u0000${row.name}`;
        const previous = previousState.get(key);
        const currentUpload = BigInt(row.upload_bytes);
        const currentDownload = BigInt(row.download_bytes);
        const currentConnections = BigInt(row.total_connections);
        const reset = !!previous && (
          (previous.counterSince !== null && counterSinceValue !== null && previous.counterSince !== counterSinceValue) ||
          (previous.instanceId !== null && instanceId !== null && previous.instanceId !== instanceId) ||
          currentUpload < storedCounterToBigInt(previous.uploadBytes) ||
          currentDownload < storedCounterToBigInt(previous.downloadBytes) ||
          currentConnections < storedCounterToBigInt(previous.totalConnections)
        );
        let deltaUpload = 0n;
        let deltaDownload = 0n;
        let deltaConnections = 0n;
        let resetCount = 0;
        if (previous && reset) {
          deltaUpload = currentUpload;
          deltaDownload = currentDownload;
          deltaConnections = currentConnections;
          resetCount = 1;
          resetInSample = true;
          partialReasons.add('outbound-counter-reset');
        } else if (previous) {
          deltaUpload = currentUpload - storedCounterToBigInt(previous.uploadBytes);
          deltaDownload = currentDownload - storedCounterToBigInt(previous.downloadBytes);
          deltaConnections = currentConnections - storedCounterToBigInt(previous.totalConnections);
        }
        let provider = '';
        let attribution: HonkUsageAttribution = 'unknown';
        const policyGroup = row.name;
        if (row.kind === 'builtin') {
          attribution = 'builtin';
        } else if (row.kind === 'node') {
          const resolved = resolveProvider((nodesByName.get(row.name) ?? []).map(node => node.provider));
          provider = resolved.provider;
          attribution = resolved.attribution;
        } else {
          const resolved = groupProvider.get(row.name);
          if (resolved) {
            provider = resolved.provider;
            attribution = resolved.attribution;
          } else {
            partialReasons.add('group-mapping-unavailable');
          }
        }
        if (deltaUpload > 0n || deltaDownload > 0n || deltaConnections > 0n || resetCount > 0) {
          addUsage(usage, {
            source: 'outbound', provider, policyGroup, outboundKind: row.kind, attribution,
            upload: deltaUpload, download: deltaDownload, connections: Number(deltaConnections > 0n ? deltaConnections : 0n),
            resets: resetCount,
          });
        }
        const uploadStored = safeCounterInt(currentUpload);
        const downloadStored = safeCounterInt(currentDownload);
        const connStored = safeCounterInt(currentConnections);
        if (uploadStored.overflow || downloadStored.overflow || connStored.overflow) partialReasons.add('counter-overflow');
        nextStates.push({
          kind: row.kind,
          name: row.name,
          counterSince: counterSinceValue,
          instanceId,
          uploadBytes: uploadStored.value,
          downloadBytes: downloadStored.value,
          totalConnections: connStored.value,
          activeConnections: row.active_connections,
          observedAt,
        });
      }
      this.db.repos.honkUsage.replaceOutboundStates(backend.id, nextStates);
    }

    if (fetchResult.connections?.truncated) partialReasons.add('connections-truncated');
    else if (fetchResult.connections) {
      const snapshot = fetchResult.connections;
      if (snapshot.visibility && snapshot.visibility !== 'full') partialReasons.add(`connections-visibility-${snapshot.visibility}`);
      const previousBaseline = this.connectionBaselines.get(backend.id);
      const sameInstance = !previousBaseline || !previousBaseline.instanceId || !snapshot.instanceId ||
        previousBaseline.instanceId === snapshot.instanceId;
      const baseline = sameInstance && previousBaseline ? previousBaseline : undefined;
      if (previousBaseline && !sameInstance) {
        partialReasons.add('connection-instance-reset');
      }
      const currentRows = new Map<string, { upload: number; download: number }>();
      for (const row of snapshot.rows) {
        const upload = row.uploadBytes === null ? null : Number(row.uploadBytes);
        const download = row.downloadBytes === null ? null : Number(row.downloadBytes);
        if (upload === null || download === null || !Number.isFinite(upload) || !Number.isFinite(download)) {
          partialReasons.add('connection-counter-missing');
          continue;
        }
        currentRows.set(row.id, { upload, download });
        const previous = baseline?.rows.get(row.id);
        if (!previous) continue;
        if (upload < previous.upload || download < previous.download) {
          partialReasons.add('connection-counter-reset');
          continue;
        }
        const deltaUpload = BigInt(upload - previous.upload);
        const deltaDownload = BigInt(download - previous.download);
        if (deltaUpload === 0n && deltaDownload === 0n) continue;
        const resolved = connectionAttribution(row, nodeById, snapshot);
        addUsage(usage, {
          source: 'connection',
          provider: resolved.provider,
          policyGroup: resolved.policyGroup,
          outboundKind: 'route',
          attribution: resolved.attribution,
          upload: deltaUpload,
          download: deltaDownload,
          connections: 1,
          resets: 0,
        });
      }
      if (baseline) {
        let vanishedWithCounters = 0;
        for (const [id, previous] of baseline.rows) {
          if (!currentRows.has(id) && (previous.upload > 0 || previous.download > 0)) vanishedWithCounters++;
        }
        if (vanishedWithCounters > 0) partialReasons.add('connection-churn');
      }
      nextBaseline = { instanceId: snapshot.instanceId ?? previousBaseline?.instanceId ?? null, rows: currentRows };
      if (previousBaseline === undefined) partialReasons.add('connection-baseline');
    }

    if (usage.size > 0) {
      this.db.repos.honkUsage.addUsage(backend.id, minute, toDeltaRows(usage));
    }

    const lastError = fetchResult.errors.length ? fetchResult.errors.join('; ').slice(0, 500) : null;
    if (fetchResult.errors.length) partialReasons.add('fetch-partial');
    if (baselineSample) partialReasons.add('baseline');
    if (usage.size > 0 && [...usage.values()].some(row => row.source === 'connection')) {
      partialReasons.add('connection-sampling');
    }
    this.db.repos.honkUsage.saveSamplerState(backend.id, {
      observedAt, counterSince, instanceId, lastError,
    });
    const status = fetchResult.errors.length ? 'partial' : 'ok';
    const reasonCodes = [...partialReasons].join(',');
    const coverage: HonkCoverageRow = {
      minute,
      observedAt,
      status,
      reset: resetInSample,
      partial: partialReasons.size > 0,
      reason: reasonCodes || null,
    };
    this.db.repos.honkUsage.recordCoverage(backend.id, coverage);
    return nextBaseline;
  }

  async history(
    backend: BackendConfig,
    start: string,
    end: string,
    filters: HonkUsageQueryFilters = {},
  ): Promise<HonkUsageHistory> {
    const supported = this.supported(backend);

    const fromMs = Date.parse(start);
    const toMs = Date.parse(end);
    const startMinute = minuteFloorKey(start);
    const endMinute = minuteCeilKey(toMs);
    const startIso = `${startMinute}.000Z`;
    const endIso = `${endMinute}.000Z`;
    const expectedMinutes = Math.max(0, Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60_000));
    const repo = this.db.repos.honkUsage;
    const rows = repo.queryUsage(backend.id, startMinute, endMinute, filters);
    const coverageRows = repo.queryCoverage(backend.id, startMinute, endMinute);
    const samplerState = repo.getSamplerState(backend.id);
    const coveredRows = coverageRows.filter(row => row.status !== 'error');
    const errorRows = coverageRows.length - coveredRows.length;
    const coveredMinutes = coveredRows.length;
    const firstObservedAt = coverageRows.length
      ? coverageRows.reduce((min, row) => row.observedAt < min ? row.observedAt : min, coverageRows[0].observedAt) : null;
    const lastObservedAt = coverageRows.length
      ? coverageRows.reduce((max, row) => row.observedAt > max ? row.observedAt : max, coverageRows[0].observedAt) : null;
    const complete = supported && expectedMinutes > 0 && coveredMinutes >= expectedMinutes && errorRows === 0;
    const reset = rows.some(row => row.resets > 0) || coverageRows.some(row => row.reset);
    const unknown = rows.filter(row => row.attribution === 'unknown').reduce((sum, row) => ({
      upload: sum.upload + row.upload, download: sum.download + row.download, connections: sum.connections + row.connections,
    }), { upload: 0, download: 0, connections: 0 });
    const ambiguous = rows.filter(row => row.attribution === 'ambiguous').reduce((sum, row) => ({
      upload: sum.upload + row.upload, download: sum.download + row.download, connections: sum.connections + row.connections,
    }), { upload: 0, download: 0, connections: 0 });

    const reasons = new Set<string>();
    if (!supported) reasons.add('unsupported');
    else if (!this.canSample(backend)) reasons.add('paused');
    if (rows.length >= 1000) reasons.add('row-limit');
    if (supported && coveredMinutes < expectedMinutes) reasons.add('missing-coverage');
    if (errorRows > 0) reasons.add('sampler-error');
    if (reset) reasons.add('counter-reset');
    if (rows.some(row => row.source === 'connection' && row.totalBytes > 0)) reasons.add('connection-sampling');
    if (rows.some(row => row.attribution === 'partial')) reasons.add('partial-attribution');
    if (rows.some(row => row.attribution === 'unknown' && row.totalBytes > 0)) reasons.add('unknown-provider');
    if (rows.some(row => row.attribution === 'ambiguous' && row.totalBytes > 0)) reasons.add('ambiguous-provider');
    for (const row of coverageRows) {
      for (const code of (row.reason ?? '').split(',')) {
        if (code) reasons.add(code);
      }
    }
    const refreshFailed = this.failed.has(backend.id) || !!samplerState?.lastError;
    if (refreshFailed) reasons.add('refresh-failed');
    const partialReasons = [...reasons];
    const startHour = hourFloorKey(fromMs);
    const endHour = hourCeilKey(toMs);
    const providers = repo.groupProviderHistory(backend.id, startHour, endHour, filters.provider);
    const nodes = repo.getNodes(backend.id);
    const groups = repo.getGroups(backend.id);
    const usedGroups = new Set(rows.map(row => row.group).filter((name): name is string => Boolean(name)));
    const groupedOutbound = new Set(rows.filter(row => row.source === 'outbound' && row.kind === 'group')
      .map(row => row.group).filter((name): name is string => Boolean(name)));
    const builtinOutbound = new Set(rows.filter(row => row.source === 'outbound' && row.kind === 'builtin')
      .map(row => row.group).filter((name): name is string => Boolean(name)));
    const groupDiagnostics = diagnoseGroups(groups, nodes).filter(item => usedGroups.has(item.group));
    const knownDiagnostics = new Set(groupDiagnostics.map(item => item.group));
    for (const groupName of usedGroups) {
      if (knownDiagnostics.has(groupName)) continue;
      if (builtinOutbound.has(groupName)) {
        groupDiagnostics.push({
          group: groupName, groupId: null, exit: null, provider: '', attribution: 'builtin',
          reason: 'builtin-outbound', path: [groupName], nodes: [],
        });
      } else if (groupedOutbound.has(groupName)) {
        groupDiagnostics.push({
          group: groupName, groupId: null, exit: null, provider: '', attribution: 'unknown',
          reason: 'group-missing', path: [groupName], nodes: [],
        });
      }
    }
    const totalsBySource = honkTotals(rows);
    return {
      backendId: backend.id,
      start: startIso,
      end: endIso,
      supported,
      refreshFailed,
      observedAt: samplerState?.observedAt ?? null,
      counterSince: samplerState?.counterSince ?? null,
      instanceId: samplerState?.instanceId ?? this.connectionBaselines.get(backend.id)?.instanceId ?? null,
      lastError: samplerState?.lastError ?? null,
      coverage: {
        start: startIso,
        end: endIso,
        expectedMinutes,
        coveredMinutes,
        complete,
        firstObservedAt,
        lastObservedAt,
      },
      partial: supported && partialReasons.length > 0,
      partialReasons,
      reset,
      rows,
      daily: repo.queryDailyUsage(backend.id, startMinute, endMinute),
      totalsBySource,
      totalBytes: totalsBySource[filters.source ?? 'outbound'],
      unknown,
      ambiguous,
      providers,
      nodes,
      groups,
      groupDiagnostics,
      generatedAt: new Date().toISOString(),
    };
  }

  start(): void {
    if (this.timer || this.shutdown.signal.aborted) return;
    let firstRound = true;
    const poll = async () => {
      try {
        const backends = this.db.getAllBackends();
        const eligible = backends.filter(backend => this.canSample(backend));
        const ids = new Set(eligible.map(backend => backend.id));
        for (const id of this.configurations.keys()) {
          if (!ids.has(id)) this.invalidate(id);
        }
        if (firstRound) {
          for (const backend of backends) {
            if (this.supported(backend) && !ids.has(backend.id)) this.invalidate(backend.id);
          }
          firstRound = false;
        }
        await Promise.allSettled(eligible.map(backend => this.sample(backend)));
      } catch (error: unknown) {
        console.error(`[HonkUsage] Sampling round failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
      }
    };
    const parsed = Number.parseInt(process.env.HONK_USAGE_POLL_MS || '10000', 10);
    const intervalMs = Number.isFinite(parsed) && parsed >= 2000 ? parsed : 10_000;
    this.timer = setInterval(() => { void poll(); }, intervalMs);
    this.timer.unref();
    void poll();
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.shutdown.abort();
    await Promise.allSettled([...this.pending.values()]);
  }
}
