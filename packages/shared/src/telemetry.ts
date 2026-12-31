import type { AgentQualitySample } from './quality.js';

export interface TelemetryInterface {
  name: string;
  downloadBps?: number;
  uploadBps?: number;
}

export interface TelemetryConfig {
  backendId: number;
  agentId: string;
  location: 'router' | 'host';
  interfaces: TelemetryInterface[];
  targets: string[];
}

export interface TelemetryBinding extends TelemetryConfig {
  bindingRevision: number;
}

export interface TelemetrySample {
  seq: number;
  observedAt: string;
  monotonicMs: number;
  interfaces: { name: string; ifIndex: number; rxBytes: string; txBytes: string }[];
  cpuBusyPct?: number | null;
  memoryAvailableBytes?: string | null;
  memoryTotalBytes?: string | null;
  temperatureC?: number | null;
  conntrackUsed?: number | null;
  conntrackLimit?: number | null;
  uptimeSeconds?: number | null;
}

export interface TelemetryReport {
  protocolVersion: number;
  backendId: number;
  agentId: string;
  bindingRevision: number;
  requestId: string;
  bootId: string;
  sessionId: string;
  dropped?: number;
  samples: TelemetrySample[];
  probes?: AgentQualitySample[];
}

export interface TelemetryGauge {
  current: number | null;
  average: number | null;
  peak: number | null;
  durationMs: number;
}

export interface WanReading extends TelemetryInterface {
  download: number | null;
  upload: number | null;
  downloadRate: number | null;
  uploadRate: number | null;
  peakDownloadRate: number | null;
  peakUploadRate: number | null;
  durationMs: number;
  minutes: number;
  gaps: string[];
}

export interface TelemetryPoint {
  at: string;
  seconds: number;
  observedAt: string;
  agentId: string;
  bindingRevision: number;
  location: 'host' | 'router';
  samples: number;
  interfaces: WanReading[];
  gauges: Record<'cpu' | 'memory' | 'temperature' | 'conntrack', TelemetryGauge>;
  uptimeSeconds: number | null;
}

export interface TelemetryLatest {
  backendId: number;
  state: 'ok' | 'partial' | 'paused' | 'stale' | 'unknown';
  receivedAt: string | null;
  dropped: number;
  point: TelemetryPoint | null;
  sync: { pending: number; syncedAt: string | null; enabled: boolean };
}

export interface TelemetrySeries {
  backendId: number;
  requested: { start: string; end: string };
  effective: { start: string; end: string } | null;
  points: TelemetryPoint[];
  source: 'sqlite' | 'clickhouse' | 'fallback';
  expectedMinutes: number;
  reasons: string[];
  retention: { minutesDays: number; hoursDays: number };
}
