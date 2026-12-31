export type ProbeResult = 'ok' | 'dns_error' | 'connect_error' | 'tls_error' | 'timeout'
  | 'unexpected_http' | 'restricted' | 'skipped' | 'unknown';

export interface AgentQualitySample {
  targetId: string;
  runId: string;
  observedAt: string;
  result: ProbeResult;
  totalMs: number | null;
  statusCode?: number | null;
  sent?: number;
  received?: number;
  rttSamples?: number[];
  revision?: string;
}

export interface ProbeObservation extends AgentQualitySample {
  backendId: number;
  pathId: string;
  revision: string;
  scheduledAt: string;
  statusCode: number | null;
  dnsMs: number | null;
  tcpMs: number | null;
  tlsMs: number | null;
  ttfbMs: number | null;
  vantage: 'collector' | 'agent';
  routeEvidence: 'reference' | 'unverified' | 'verified';
}

export interface QualityTarget {
  backendId: number;
  targetId: string;
  label: string;
  pathId: string;
  kind: 'http' | 'https' | 'dns';
  revision: string;
  enabled: boolean;
  intervalSeconds: number;
  expected: number;
  latencyFloorMs: number;
}

export interface QualityMetrics {
  planned: number;
  valid: number;
  success: number;
  restricted: number;
  skipped: number;
  timeouts: number;
  availability: number | null;
  coverage: number | null;
  p50: number | null;
  p95: number | null;
  firstAt: string;
  lastSuccess: string | null;
  lastFailure: string | null;
  last: ProbeObservation;
  rtt: { sent: number; received: number; meanMs: number | null; jitterMs: number | null } | null;
}

export interface QualitySummary {
  groups: QualityMetrics[];
  source: 'sqlite' | 'clickhouse' | 'fallback';
  pending: number;
  lastSyncedAt: string | null;
  listening: boolean;
  canManage: boolean;
  passive: { errors: number; lastAt: string | null; kinds: { kind: string; count: number }[] };
}

export interface QualitySeries {
  points: { at: string; metrics: QualityMetrics }[];
  markers: { at: string; ruleId: QualityRule; change: EventChange }[];
  errors: { at: string; kind: string | null }[];
}

export type QualityRule = 'collector' | 'control' | 'service' | 'latency' | 'upload' | 'quota' | 'route' | 'selection';
export type QualitySeverity = 'info' | 'warning' | 'critical';
export type EventChange = 'opened' | 'severity' | 'resolved' | 'acknowledged' | 'changed';
export interface QualityEvent {
  id: string;
  backendId: number;
  ruleId: QualityRule;
  subjectKey: string;
  pathId: string;
  revision: string;
  severity: QualitySeverity;
  openedAt: string;
  lastAt: string;
  resolvedAt: string | null;
  acknowledgedAt: string | null;
  uncertain: boolean;
  state: 'open' | 'recovering' | 'resolved';
  count: number;
  notify: boolean;
  logRefs?: { at: string; key: string }[];
}
export interface QualityEventsPage {
  items: QualityEvent[];
  active: number;
  nextCursor: string | null;
}
export interface QualityEvidence {
  event: QualityEvent;
  transitions: { at: string; change: EventChange; severity: QualitySeverity; detail: string | null }[];
  start: string;
  end: string;
  logs: { at: string; key: string; kind: string | null; device: string | null; group: string | null }[];
  devices: { ip: string; upload: number; download: number }[];
  samples: ProbeObservation[];
}
