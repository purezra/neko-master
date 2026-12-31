/** Short-lived gateway observations, independent of durable traffic statistics. */
export const DIAGNOSTIC_SERVICE_IDS = [
  'chatgpt', 'gemini', 'grok', 'perplexity', 'telegram', 'twitter', 'claude',
  'workbuddy', 'cursor', 'opencode', 'github', 'tabbit', 'alma', 'muse', 'cline',
  'downloads', 'cloudflare', 'youtube',
] as const;
export type DiagnosticServiceId = typeof DIAGNOSTIC_SERVICE_IDS[number];

export interface HonkRoutingEvidence {
  chainComplete: boolean;
  ruleSource: 'reported' | 'recomputed' | 'unknown';
}

export interface HonkOutboundCounter {
  name: string;
  kind: 'builtin' | 'group' | 'node';
  active_connections: number;
  total_connections: string;
  upload_bytes: string;
  download_bytes: string;
  errors?: string;
}

export interface HonkOutbounds {
  counter_since: string | null;
  observed_at: string;
  outbounds: HonkOutboundCounter[];
}

export interface HonkProviderTraffic {
  upload_bytes: string | null;
  download_bytes: string | null;
  total_bytes: string | null;
}

export interface HonkProvider {
  id: string;
  name: string;
  kind: 'subscription' | 'file' | 'inline';
  status: 'ok' | 'stale' | 'error';
  node_count: number;
  updated_at: string | null;
  expires_at: string | null;
  traffic: HonkProviderTraffic | null;
  url_redacted?: string | null;
}

export interface HonkNode {
  id: string;
  name: string;
  protocol: string | null;
  subscription_tag: string | null;
  provider_id: string | null;
  group_ids: string[];
}

export interface HonkGroup {
  id: string;
  name: string;
  exit: string | null;
  selection: { tcp_member_id: string | null; udp_member_id: string | null } | null;
}

export interface HonkRuntimeUsage {
  observed_at: string;
  granularity: 'hour' | 'day';
  tz_offset_minutes: number;
  retention_days: number;
  buckets: Array<{
    bucket_start: string;
    date: string | null;
    upload_bytes: string;
    download_bytes: string;
  }>;
}

export interface HonkTrafficHistorySample {
  sampled_at: string;
  upload_bytes_per_second: string | null;
  download_bytes_per_second: string | null;
  connections: number | null;
}

export interface HonkTrafficHistory {
  observed_at: string;
  window_seconds: number;
  sampled_every_seconds: number;
  peak_upload_bytes_per_second: string | null;
  peak_download_bytes_per_second: string | null;
  samples: HonkTrafficHistorySample[];
}

/** Persisted, backend-scoped attribution of Honk usage. */
export type HonkUsageSource = 'connection' | 'outbound';
export type HonkUsageAttribution = 'mapped' | 'partial' | 'unknown' | 'ambiguous' | 'builtin';

export interface HonkUsageRow {
  provider: string;
  group: string;
  source: HonkUsageSource;
  kind: string;
  attribution: HonkUsageAttribution;
  upload: number;
  download: number;
  totalBytes: number;
  connections: number;
  resets: number;
}

export interface HonkProviderSnapshot {
  provider: string;
  providerId: string;
  observedAt: string;
  hour: string;
  nodeCount: number;
  uploadBytes: number | null;
  downloadBytes: number | null;
  totalBytes: number | null;
  expiresAt: string | null;
  status: string;
}

export interface HonkProviderHistory {
  provider: string;
  providerId: string;
  latest: HonkProviderSnapshot | null;
  snapshots: HonkProviderSnapshot[];
}

export interface HonkNodeMapping {
  id: string;
  name: string;
  protocol: string | null;
  subscriptionTag: string | null;
  providerId: string | null;
  provider: string;
  groupIds: string[];
}

export interface HonkUsageDailyBucket {
  day: string;
  upload: number;
  download: number;
  totalBytes: number;
}

export type HonkGroupDiagnosisReason =
  | 'direct-members'
  | 'direct-partial'
  | 'selected-node'
  | 'nested-selection'
  | 'mixed-providers'
  | 'no-provider-id'
  | 'no-selection'
  | 'selection-unresolved'
  | 'group-missing'
  | 'builtin-outbound';

export interface HonkGroupDiagnosticNode {
  id: string;
  name: string;
  provider: string;
  providerId: string | null;
  subscriptionTag: string | null;
  member: boolean;
  selected: boolean;
}

export interface HonkGroupDiagnostic {
  group: string;
  groupId: string | null;
  exit: string | null;
  provider: string;
  attribution: 'mapped' | 'partial' | 'unknown' | 'ambiguous' | 'builtin';
  reason: HonkGroupDiagnosisReason;
  path: string[];
  nodes: HonkGroupDiagnosticNode[];
}

export interface HonkUsageCoverage {
  start: string;
  end: string;
  expectedMinutes: number;
  coveredMinutes: number;
  complete: boolean;
  firstObservedAt: string | null;
  lastObservedAt: string | null;
}

export interface HonkUsageHistory {
  backendId: number;
  start: string;
  end: string;
  supported: boolean;
  refreshFailed: boolean;
  observedAt: string | null;
  counterSince: string | null;
  instanceId: string | null;
  lastError: string | null;
  coverage: HonkUsageCoverage;
  partial: boolean;
  partialReasons: string[];
  reset: boolean;
  rows: HonkUsageRow[];
  daily: HonkUsageDailyBucket[];
  totalsBySource?: Record<HonkUsageSource, number>;
  /** @deprecated Use totalsBySource to avoid combining nested counters. */
  totalBytes: number;
  unknown: { upload: number; download: number; connections: number };
  ambiguous: { upload: number; download: number; connections: number };
  providers: HonkProviderHistory[];
  nodes: HonkNodeMapping[];
  groups: HonkGroup[];
  groupDiagnostics: HonkGroupDiagnostic[];
  generatedAt: string;
}

export interface DiagnosticConnection {
  id: string;
  host: string;
  destinationIP: string;
  destinationPort: string;
  sourceIP: string;
  sourcePort: string;
  network: string;
  process: string;
  chains: string[];
  rule: string;
  rulePayload: string;
  honkRouting?: HonkRoutingEvidence;
  upload: number;
  download: number;
  start: string;
  firstSeen: number;
  firstUploadAt?: number;
  lastSeen: number;
  active: boolean;
}

export type DiagnosticConnectionStatus = 'stale' | 'rejected' | 'responded' | 'waiting' | 'suspectedTimeout' | 'noResponse';

/** Snapshot evidence cannot establish whether an application or website succeeded. */
export function getDiagnosticConnectionStatus(connection: DiagnosticConnection, sampledAt: number | null, now: number): DiagnosticConnectionStatus {
  if (sampledAt === null || now - sampledAt > 15_000) return 'stale';
  if (connection.chains.some(hop => ['REJECT', 'REJECT-DROP'].includes(hop.toUpperCase()))) return 'rejected';
  if (connection.download > 0) return 'responded';
  if (!connection.active) return 'noResponse';
  if (connection.network.toLowerCase() === 'tcp' && connection.upload > 0 && connection.lastSeen - (connection.firstUploadAt ?? connection.firstSeen) >= 10_000) return 'suspectedTimeout';
  return 'waiting';
}

export interface DiagnosticConnectionsPage {
  connections: DiagnosticConnection[];
  total: number;
  sampledAt: number | null;
  observingSince: number | null;
  truncated: boolean;
}

export type ConnectionLimitReason = 'upstream_truncated' | 'visibility_limited' | 'memory_evicted' | 'page_pending' | 'sample_failed';

export interface ConnectionPage {
  backendId: number;
  snapshotId: string;
  sampledAt: number | null;
  matched: number;
  active: number;
  returned: number;
  nextCursor: string | null;
  truncatedReasons: ConnectionLimitReason[];
  rows: DiagnosticConnection[];
  devices: Array<{ sourceIP: string; active: number; count: number; bytes: number }>;
  groups: Array<{ name: string; active: number; count: number; bytes: number }>;
}

export interface DiagnosticProxy {
  name: string;
  type: string;
  now?: string;
  all?: string[];
  alive?: boolean;
  history?: Array<{ time: string; delay: number }>;
  'provider-name'?: string;
}

export interface DiagnosticProxies {
  proxies: Record<string, DiagnosticProxy>;
  nodes: DiagnosticNode[];
  canControl: boolean;
  honkOutbounds?: boolean;
}

export interface DiagnosticNode extends DiagnosticProxy {
  id: string;
  provider?: string;
}

export interface DiagnosticHealthResult {
  id: string;
  name: string;
  delay: number | null;
}

export interface DiagnosticHealthState {
  running: boolean;
  total: number;
  results: DiagnosticHealthResult[];
  startedAt: number | null;
  finishedAt: number | null;
}
