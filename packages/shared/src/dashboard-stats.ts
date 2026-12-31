import type { UsageCategory, UsageService } from './service-catalog.js';

export type DashboardRange = { start: string; end: string };
export type TrafficAmount = { upload: number; download: number };
export type DashboardDirection = keyof TrafficAmount;
export type EgressSource = 'connection' | 'outbound';
export type DashboardWindow<T> = {
  backendId: number;
  requested: DashboardRange;
  effective: DashboardRange | null;
  bucketSeconds: number;
  persistedThrough: string | null;
  coverage: Array<{
    backendId: number;
    source: EgressSource;
    state: 'ok' | 'partial' | 'unknown' | 'unsupported';
    observedAt: string | null;
    lastSuccessAt: string | null;
    expected: number | null;
    observed: number | null;
    unit: 'minute' | null;
    reasons: string[];
  }>;
  data: T | null;
};
export type PolicySeries = DashboardWindow<{
  buckets: { bucketStart: string; isOpen: boolean; state: 'partial' | 'unknown' }[];
  rows: (TrafficAmount & { bucketStart: string; group: string; isOpen: boolean; state: 'partial' })[];
}>;
export type EgressData = Record<'direct' | 'proxy' | 'other' | 'unknown' | 'blocked', TrafficAmount> & {
  blockedCount: number;
};
export type TrafficPath = TrafficAmount & {
  sourceIP: string; domain: string; ip: string; rule: string; matchedRule: string; rulePayload: string;
  group: string | null; leaf: string | null; provider: string | null; providerId?: string; attribution: 'unknown' | 'builtin' | 'mapped' | 'ambiguous';
};
export type PeakLeader = TrafficAmount & {
  sourceIP: string; displayName?: string; growth: number | null; share: number;
};
export type PeakData = {
  direction: DashboardDirection;
  baseline: DashboardRange | null;
  totals: TrafficAmount;
  growth: number | null;
  leaders: PeakLeader[];
  growthLeaders: PeakLeader[];
  byPath: TrafficPath[];
  residual: TrafficAmount;
  residualGrowth: number | null;
};
export type Classification = {
  service: UsageService; category: UsageCategory;
  confidence: 'exact' | 'suffix' | 'unknown';
  reason: 'admin' | 'domain' | 'ambiguous' | 'ip' | 'unmatched';
};
export type ServiceBuild = { state: 'building'; backendId: number; requested: DashboardRange };
export type ServiceData = {
  classificationVersion: string;
  totals: TrafficAmount;
  unknown: TrafficAmount;
  services: (TrafficAmount & { service: UsageService; category: UsageCategory })[];
  categories: (TrafficAmount & { category: UsageCategory })[];
};
export type ServiceDetails = {
  classificationVersion: string;
  service: UsageService;
  totals: TrafficAmount;
  devices: (TrafficAmount & { sourceIP: string; displayName?: string })[];
  byPath: (TrafficPath & Classification)[];
};
