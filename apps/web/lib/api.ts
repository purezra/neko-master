import type {
  BackendType,
  TelemetryBinding, TelemetryConfig, TelemetrySeries, TelemetryLatest,
  LiveOverview, ObservationScope, QuotaForecast, Reconciliation, ScopeChange,
  AirportUsageHistory,
  AirportUsageDetail,
  QualityTarget, QualitySummary, QualitySeries, QualityEventsPage, QualityEvidence, QualityEvent, QualitySeverity,
  DiagnosticServiceId,
  ConnectionPage,
  DiagnosticConnectionsPage,
  DiagnosticProxies,
  DiagnosticHealthState,
  HonkOutbounds,
  HonkUsageHistory,
  HonkRuntimeUsage,
  StatsSummary,
  DomainStats,
  DomainUsageRow,
  EntityUsageRow,
  IPStats,
  ProxyStats,
  RuleStats,
  CountryStats,
  TrafficTrendPoint,
  HourlyPolicyGroupsResponse,
  DashboardDirection, DashboardWindow, EgressSource, EgressData, PeakData, PolicySeries,
  ServiceBuild, ServiceData, ServiceDetails, UsageService,
  ProxyTrafficStats,
  EntityChainStatRow,
  EntityChainDimension,
  DeviceStats,
  DeviceProfile,
  TrafficComparison,
  ComparisonRange,
  TrafficEntityDimension,
  EntityDailyTrend,
  DeviceTrafficDetailPage,
  DeviceTrafficFilters,
  DeviceDomainComparison,
  DeviceDomainComparisonOptions,
  GatewayLogQueryResult,
} from "@neko-master/shared";
import { getAuthHeaders } from "./auth-queries";
import { fallbackGatewayLogFilename, parseContentDispositionFilename } from "./gateway-errors";

export interface GlanceStats {
  totalConnections: number;
  totalUpload: number;
  totalDownload: number;
  totalDomains: number;
  totalIPs: number;
  totalRules: number;
  topDomains: DomainStats[];
}

type RuntimeConfig = {
  API_URL?: string;
};

function getRuntimeConfig(): RuntimeConfig | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { __RUNTIME_CONFIG__?: RuntimeConfig }).__RUNTIME_CONFIG__;
}

function normalizeApiBase(url: string): string {
  if (!url) return "/api";
  const trimmed = url.replace(/\/+$/, "");
  return trimmed.endsWith("/api") ? trimmed : `${trimmed}/api`;
}

function resolveApiBase(): string {
  const runtime = getRuntimeConfig();
  if (runtime?.API_URL) {
    return normalizeApiBase(runtime.API_URL);
  }
  const envUrl = process.env.NEXT_PUBLIC_API_URL || process.env.API_URL;
  if (envUrl) {
    return normalizeApiBase(envUrl);
  }
  return "/api";
}

import { ApiError } from "./api-error";

const API_BASE = resolveApiBase();
const DETAIL_FETCH_LIMIT = 5000;
/** GET /stats/devices caps its limit here; asking for more is silently clamped. */
export const DEVICE_LIST_MAX = 2000;
const inflightGetRequests = new Map<string, Promise<unknown>>();

function isApiStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}



async function fetchJson<T>(
  url: string,
  method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  // A cancellable request must never own a different consumer's shared fetch.
  const shared = method === "GET" && !signal;
  if (shared) {
    const inflight = inflightGetRequests.get(url);
    if (inflight) {
      return inflight as Promise<T>;
    }
  }

  const options: RequestInit = {
    method, signal,
    headers: {
      ...getAuthHeaders(),
    },
  };

  // Only set Content-Type when there's a body
  if (body && method !== 'GET') {
    options.headers = {
      ...options.headers,
      'Content-Type': 'application/json',
    };
    options.body = JSON.stringify(body);
  }

  const requestPromise = (async () => {
    const res = await fetch(url, options);
    if (!res.ok) {
      // If 401, dispatch an event to notify auth system
      if (res.status === 401) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("api:unauthorized"));
        }
      }
      throw new ApiError(`API Error ${res.status}: ${url}`, res.status, { url });
    }
    return await res.json() as T;
  })();

  if (shared) {
    inflightGetRequests.set(url, requestPromise as Promise<unknown>);
  }

  try {
    return await requestPromise;
  } finally {
    if (shared) {
      inflightGetRequests.delete(url);
    }
  }
}

export interface TimeRange {
  start: string;
  end: string;
  persistedOnly?: boolean;
}

export type GatewayLogFormat = "json" | "md";

/** Filters shared by the log list and export endpoints. */
export interface GatewayLogFilters {
  level?: string;
  group?: string;
  kind?: string;
  q?: string;
}

export interface GatewayLogQueryParams extends GatewayLogFilters {
  backendId: number;
  start: string;
  end: string;
  limit?: number;
  offset?: number;
}

export interface GatewayLogExportParams extends GatewayLogFilters {
  backendId: number;
  start: string;
  end: string;
  format: GatewayLogFormat;
  limit?: number;
}

export interface GatewayLogExportResult {
  blob: Blob;
  filename: string;
}

export interface BackendHealth {
  status: 'healthy' | 'unhealthy' | 'unknown';
  lastChecked: number;
  message?: string;
  latency?: number;
  serverLatency?: number;
}

export interface BackendHealthPoint {
  time: string;
  status: 'healthy' | 'unhealthy' | 'unknown';
  latency_ms: number | null;
  server_latency_ms: number | null;
  message: string | null;
}

export interface BackendHealthHistory {
  backendId: number;
  backendName: string;
  points: BackendHealthPoint[];
}

export interface Backend {
  id: number;
  name: string;
  url: string;
  token: string;
  type?: BackendType;
  enabled: boolean;
  is_active: boolean;
  listening: boolean;
  hasToken?: boolean;
  health?: BackendHealth;
  created_at: string;
  updated_at: string;
}

export interface BackendVersion {
  component: string;
  version: string;
  source: "live" | "recorded";
}

export interface GatewayProviderProxy {
  alive: boolean;
  name: string;
  type: string;
  now?: string;
  all?: string[];
  history?: Array<{ time: string; delay: number }>;
}

export interface GatewayProvider {
  name: string;
  type: string;
  vehicleType: string;
  proxies: GatewayProviderProxy[];
}

export interface GatewayProxiesResponse {
  proxies: Record<string, GatewayProviderProxy>;
}

export interface GatewayProvidersResponse {
  providers: Record<string, GatewayProvider>;
}

export interface GatewayRule {
  type: string;
  payload: string;
  proxy: string;
  size?: number;
  raw?: string;
}

export interface GatewayRulesResponse {
  rules: GatewayRule[];
  // Surge specific fields
  _source?: 'surge' | 'clash' | 'agent-cache';
  _availablePolicies?: string[];
}

export type GeoLookupProvider = "online" | "local";

export interface GeoLookupConfig {
  provider: GeoLookupProvider;
  configuredProvider: GeoLookupProvider;
  effectiveProvider: GeoLookupProvider;
  mmdbDir: string;
  onlineApiUrl: string;
  localMmdbReady: boolean;
  missingMmdbFiles: string[];
}

const DEFAULT_DB_STATS = {
  size: 0,
  sqliteSize: 0,
  clickhouseSize: 0,
  totalConnectionsCount: 0,
} as const;

const DEFAULT_RETENTION_CONFIG = {
  connectionLogsDays: 7,
  hourlyStatsDays: 30,
  gatewayLogDays: 7,
  autoCleanup: true,
} as const;

const DEFAULT_GEO_LOOKUP_CONFIG: GeoLookupConfig = {
  provider: "online",
  configuredProvider: "online",
  effectiveProvider: "online",
  mmdbDir: "geoip",
  onlineApiUrl: "https://api.ipinfo.es/ipinfo",
  localMmdbReady: false,
  missingMmdbFiles: [],
};

export async function fetchGatewayLogs(
  params: GatewayLogQueryParams,
): Promise<GatewayLogQueryResult> {
  return fetchJson<GatewayLogQueryResult>(
    buildUrl(`${API_BASE}/stats/logs`, {
      backendId: params.backendId,
      start: params.start,
      end: params.end,
      level: params.level,
      group: params.group,
      kind: params.kind,
      q: params.q,
      limit: params.limit,
      offset: params.offset,
    }),
  );
}

/** Export responses are file blobs, so this bypasses fetchJson's JSON parsing. */
export async function exportGatewayLogs(
  params: GatewayLogExportParams,
): Promise<GatewayLogExportResult> {
  const url = buildUrl(`${API_BASE}/stats/logs/export`, {
    backendId: params.backendId,
    start: params.start,
    end: params.end,
    level: params.level,
    group: params.group,
    kind: params.kind,
    q: params.q,
    format: params.format,
    limit: params.limit ?? 2000,
    offset: 0,
  });
  const res = await fetch(url, { headers: { ...getAuthHeaders() } });
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("api:unauthorized"));
    }
    throw new ApiError(`API Error ${res.status}: ${url}`, res.status, { url });
  }
  const filename =
    parseContentDispositionFilename(res.headers.get("Content-Disposition")) ??
    fallbackGatewayLogFilename({ start: params.start, end: params.end }, params.format);
  return { blob: await res.blob(), filename };
}

function buildUrl(base: string, params: Record<string, string | number | boolean | undefined>): string {
  // Use simple URL construction for client-side relative URLs
  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '') {
      searchParams.set(key, String(value));
    }
  });
  const query = searchParams.toString();
  return query ? `${base}?${query}` : base;
}

async function serviceWindow<T>(url: string, signal?: AbortSignal): Promise<DashboardWindow<T>> {
  const response = await fetchJson<DashboardWindow<T> | ServiceBuild>(url, "GET", undefined, signal);
  if (!("state" in response)) return response;
  return fetchJson<DashboardWindow<T>>(url + "&wait=true", "GET", undefined, signal);
}

export const api = {
  getTelemetryLatest: (backendId: number, signal?: AbortSignal) =>
    fetchJson<TelemetryLatest>(buildUrl(`${API_BASE}/telemetry/latest`, { backendId }), "GET", undefined, signal),
  getTelemetrySeries: (backendId: number, range: TimeRange, signal?: AbortSignal) =>
    fetchJson<TelemetrySeries>(buildUrl(`${API_BASE}/telemetry/series`, { backendId, ...range }), "GET", undefined, signal),
  getTelemetryBinding: (backendId: number, signal?: AbortSignal) =>
    fetchJson<{ binding: TelemetryBinding | null }>(buildUrl(`${API_BASE}/telemetry/bindings`, { backendId }), "GET", undefined, signal),
  bindTelemetry: (body: TelemetryConfig) =>
    fetchJson<{ binding: TelemetryBinding; token: string }>(`${API_BASE}/telemetry/bindings`, "POST", body),
  revokeTelemetry: (backendId: number, revision: number) =>
    fetchJson<{ success: boolean }>(buildUrl(`${API_BASE}/telemetry/bindings`, { backendId, revision }), "DELETE"),
  getQualitySummary: (backendId: number, range: TimeRange, signal?: AbortSignal) =>
    fetchJson<QualitySummary>(buildUrl(`${API_BASE}/quality/summary`, { backendId, ...range }), "GET", undefined, signal),
  getQualitySeries: (backendId: number, range: TimeRange, pathId: string, targetId: string, revision: string, bucketSeconds: number, signal?: AbortSignal) =>
    fetchJson<QualitySeries>(buildUrl(`${API_BASE}/quality/series`, { backendId, ...range, pathId, targetId, revision, bucketSeconds }), "GET", undefined, signal),
  getQualityTargets: (backendId: number, signal?: AbortSignal) =>
    fetchJson<QualityTarget[]>(buildUrl(`${API_BASE}/quality/targets`, { backendId }), "GET", undefined, signal),
  saveQualityTarget: ({ backendId, pathId, targetId, revision, enabled, expected, intervalSeconds, latencyFloorMs }: QualityTarget) =>
    fetchJson<QualityTarget>(buildUrl(`${API_BASE}/quality/targets`, { backendId }), "PUT",
      { pathId, targetId, revision, enabled, expected, intervalSeconds, latencyFloorMs }),
  runQualityCheck: ({ backendId, pathId, targetId }: QualityTarget) =>
    fetchJson<{ runId: string }>(buildUrl(`${API_BASE}/quality/check`, { backendId }), "POST", { pathId, targetId }),
  getQualityEvents: (backendId: number, range: TimeRange, severity?: QualitySeverity, cursor?: string, signal?: AbortSignal) =>
    fetchJson<QualityEventsPage>(buildUrl(`${API_BASE}/quality/events`, { backendId, ...range, severity, cursor }), "GET", undefined, signal),
  getQualityEvidence: (backendId: number, id: string, signal?: AbortSignal) =>
    fetchJson<QualityEvidence>(buildUrl(`${API_BASE}/quality/events/${encodeURIComponent(id)}/evidence`, { backendId }), "GET", undefined, signal),
  acknowledgeQualityEvent: (backendId: number, id: string) =>
    fetchJson<QualityEvent>(buildUrl(`${API_BASE}/quality/events/${encodeURIComponent(id)}/ack`, { backendId }), "POST", {}),
  getObservations: (range: TimeRange, signal?: AbortSignal) =>
    fetchJson<{ scopes: ObservationScope[]; topology: Omit<ObservationScope, "bindings">[] }>(
      buildUrl(`${API_BASE}/observability/scope`, { ...range }), "GET", undefined, signal),
  saveObservations: (changes: ScopeChange[]) =>
    fetchJson<{ scopes: ObservationScope[] }>(`${API_BASE}/observability/scope`, "PUT", { changes }),
  getLive: (backendId: number, signal?: AbortSignal) =>
    fetchJson<LiveOverview>(buildUrl(`${API_BASE}/observability/live`, { backendId }), "GET", undefined, signal),
  getQuotas: (backendId: number, asOf?: string, signal?: AbortSignal) =>
    fetchJson<QuotaForecast[]>(buildUrl(`${API_BASE}/observability/quotas`, { backendId, asOf }), "GET", undefined, signal),
  getReconciliation: (backendId: number, range: TimeRange, signal?: AbortSignal) =>
    fetchJson<Reconciliation>(buildUrl(`${API_BASE}/observability/reconciliation`, { backendId, ...range }), "GET", undefined, signal),
  getAirportUsageHistory: (backendId: number, range: TimeRange) =>
    fetchJson<AirportUsageHistory>(buildUrl(`${API_BASE}/stats/airports/history`, { backendId, ...range })),
  getAirportUsageDetail: (backendId: number, provider: string, range: TimeRange) =>
    fetchJson<AirportUsageDetail>(buildUrl(`${API_BASE}/stats/airports/usage`, { backendId, provider, ...range })),
  getEntityUsage: (backendId: number, dimension: "proxy" | "country", value: string, range: TimeRange, metric: "traffic" | "connections") =>
    fetchJson<EntityUsageRow[]>(buildUrl(`${API_BASE}/stats/usage`, { backendId, dimension, value, start: range.start, end: range.end, metric })),
  getDomainUsage: (backendId: number, domain: string, range: TimeRange) =>
    fetchJson<DomainUsageRow[]>(buildUrl(`${API_BASE}/stats/domains/usage`, { backendId, domain, start: range.start, end: range.end })),
  getDeviceDomainComparison: (backendId: number, sourceIP: string, current: ComparisonRange, baseline: ComparisonRange, options: DeviceDomainComparisonOptions) =>
    fetchJson<DeviceDomainComparison>(buildUrl(`${API_BASE}/stats/comparison/device-domains`, { backendId, sourceIP, start: current.start, end: current.end, baselineStart: baseline.start, baselineEnd: baseline.end, ...options })),
  getEntityDailyTrend: (backendId: number, dimension: TrafficEntityDimension, value: string, range: TimeRange, includeDevices = false, sourceIP?: string) =>
    fetchJson<EntityDailyTrend>(buildUrl(`${API_BASE}/stats/trend/entity-daily`, { backendId, dimension, value, start: range.start, end: range.end, includeDevices, sourceIP }) + (sourceIP === "" ? "&sourceIP=" : "")),
  getDeviceTrafficDetails: (backendId: number, range: TimeRange, offset: number, limit = 1000, filters: DeviceTrafficFilters = {}) =>
    fetchJson<DeviceTrafficDetailPage>(buildUrl(`${API_BASE}/stats/devices/traffic-details`, { backendId, ...range, offset, limit, ...filters }) + (filters.sourceIP === "" ? "&sourceIP=" : "")),
  getDeviceProfiles: (backendId: number) => fetchJson<DeviceProfile[]>(buildUrl(`${API_BASE}/stats/devices/profiles`, { backendId })),
  saveDeviceProfile: (backendId: number, profile: DeviceProfile) => fetchJson<DeviceProfile>(buildUrl(`${API_BASE}/stats/devices/profiles`, { backendId }), "PUT", profile),
  getTrafficComparison: (backendId: number, current: ComparisonRange, baseline: ComparisonRange) =>
    fetchJson<TrafficComparison>(buildUrl(`${API_BASE}/stats/comparison`, { backendId, start: current.start, end: current.end, baselineStart: baseline.start, baselineEnd: baseline.end })),
  // Stats APIs with optional backendId parameter
  getSummary: (backendId?: number, range?: TimeRange) => 
    fetchJson<StatsSummary & { backend: { id: number; name: string; isActive: boolean; listening: boolean } }>(
      buildUrl(`${API_BASE}/stats/summary`, {
        backendId,
        start: range?.start,
        end: range?.end,
        persistedOnly: range?.persistedOnly,
      })
    ),

  getGlance: (backendId?: number, range?: TimeRange) =>
    fetchJson<GlanceStats>(
      buildUrl(`${API_BASE}/stats/glance`, {
        backendId,
        start: range?.start,
        end: range?.end,
        persistedOnly: range?.persistedOnly,
      })
    ),
  
  getDomains: (backendId?: number, opts?: {
    offset?: number; limit?: number;
    sortBy?: string; sortOrder?: string; search?: string;
    start?: string; end?: string; persistedOnly?: boolean;
  }) =>
    fetchJson<{ data: DomainStats[]; total: number }>(
      buildUrl(`${API_BASE}/stats/domains`, { backendId, ...opts })
    ),

  getIPs: (backendId?: number, opts?: {
    offset?: number; limit?: number;
    sortBy?: string; sortOrder?: string; search?: string;
    start?: string; end?: string; persistedOnly?: boolean;
  }) =>
    fetchJson<{ data: IPStats[]; total: number }>(
      buildUrl(`${API_BASE}/stats/ips`, { backendId, ...opts })
    ),
    
  getProxies: (backendId?: number, limit = 50, range?: TimeRange) =>
    fetchJson<ProxyStats[]>(buildUrl(`${API_BASE}/stats/proxies`, {
      backendId,
      limit,
      start: range?.start,
      end: range?.end,
      persistedOnly: range?.persistedOnly,
    })),
    
  getRules: (backendId?: number, limit = 50, range?: TimeRange) =>
    fetchJson<RuleStats[]>(buildUrl(`${API_BASE}/stats/rules`, {
      backendId,
      limit,
      start: range?.start,
      end: range?.end,
      persistedOnly: range?.persistedOnly,
    })),
    
  getCountries: (backendId?: number, limit = 50, range?: TimeRange) =>
    fetchJson<CountryStats[]>(buildUrl(`${API_BASE}/stats/countries`, {
      backendId,
      limit,
      start: range?.start,
      end: range?.end,
      persistedOnly: range?.persistedOnly,
    })),
    
  getPolicySeries: (backendId: number, range: TimeRange, bucketSeconds: number, signal?: AbortSignal) =>
    fetchJson<PolicySeries>(buildUrl(`${API_BASE}/stats/policy-series`, { backendId, ...range, bucketSeconds }), "GET", undefined, signal),
  getEgressBreakdown: (backendId: number, range: TimeRange, source: EgressSource, signal?: AbortSignal) =>
    fetchJson<DashboardWindow<EgressData>>(buildUrl(`${API_BASE}/stats/egress-breakdown`, { backendId, ...range, source }), "GET", undefined, signal),
  getPeakAttribution: (backendId: number, range: TimeRange, direction: DashboardDirection, baseline?: TimeRange, signal?: AbortSignal) =>
    fetchJson<DashboardWindow<PeakData>>(buildUrl(`${API_BASE}/stats/peak-attribution`, {
      backendId, ...range, direction, baselineStart: baseline?.start, baselineEnd: baseline?.end,
    }), "GET", undefined, signal),
  getServiceVersion: (signal?: AbortSignal) =>
    fetchJson<{ version: string }>(`${API_BASE}/stats/services/version`, "GET", undefined, signal),
  getServiceUsage: (backendId: number, range: TimeRange, signal?: AbortSignal) =>
    serviceWindow<ServiceData>(buildUrl(`${API_BASE}/stats/services`, { backendId, ...range }), signal),
  getServiceDetails: (backendId: number, range: TimeRange, service: UsageService, sourceIP?: string, signal?: AbortSignal) =>
    serviceWindow<ServiceDetails>(buildUrl(`${API_BASE}/stats/services/details`, { backendId, ...range, service, sourceIP }), signal),

  getHourlyPolicyGroups: (backendId: number, hours = 24, signal?: AbortSignal) =>
    fetchJson<HourlyPolicyGroupsResponse>(
      buildUrl(`${API_BASE}/stats/hourly-policy-groups`, { backendId, hours }), "GET", undefined, signal,
    ),

  getTrafficTrendAggregated: (backendId?: number, minutes = 30, bucketMinutes = 1, range?: TimeRange, tzOffsetMinutes?: number) =>
    fetchJson<TrafficTrendPoint[]>(
      buildUrl(`${API_BASE}/stats/trend/aggregated`, {
        backendId,
        minutes,
        bucketMinutes,
        tzOffsetMinutes: bucketMinutes >= 1440 ? tzOffsetMinutes : undefined,
        start: range?.start,
        end: range?.end,
      })
    ),
    
  getEntityChainStats: (
    dimension: EntityChainDimension,
    backendId?: number,
    limit = 50,
    range?: TimeRange,
  ) =>
    fetchJson<EntityChainStatRow[]>(buildUrl(`${API_BASE}/stats/entity-chain-stats`, {
      dimension,
      backendId,
      limit,
      start: range?.start,
      end: range?.end,
      persistedOnly: range?.persistedOnly,
    })),

  getDomainProxyStats: (
    domain: string,
    backendId?: number,
    range?: TimeRange,
    sourceIP?: string,
    sourceChain?: string,
  ) =>
    fetchJson<ProxyTrafficStats[]>(
      buildUrl(`${API_BASE}/stats/domains/proxy-stats`, {
        domain,
        backendId,
        start: range?.start,
        end: range?.end,
        sourceIP,
        sourceChain,
      })
    ),

  getDomainIPDetails: (
    domain: string,
    backendId?: number,
    range?: TimeRange,
    sourceIP?: string,
    sourceChain?: string,
  ) =>
    fetchJson<IPStats[]>(
      buildUrl(`${API_BASE}/stats/domains/ip-details`, {
        domain,
        backendId,
        start: range?.start,
        end: range?.end,
        sourceIP,
        sourceChain,
      })
    ),

  getIPProxyStats: (
    ip: string,
    backendId?: number,
    range?: TimeRange,
    sourceIP?: string,
    sourceChain?: string,
  ) =>
    fetchJson<ProxyTrafficStats[]>(
      buildUrl(`${API_BASE}/stats/ips/proxy-stats`, {
        ip,
        backendId,
        start: range?.start,
        end: range?.end,
        sourceIP,
        sourceChain,
      })
    ),

  getIPDomainDetails: (
    ip: string,
    backendId?: number,
    range?: TimeRange,
    sourceIP?: string,
    limit = DETAIL_FETCH_LIMIT,
    sourceChain?: string,
  ) =>
    fetchJson<DomainStats[]>(
      buildUrl(`${API_BASE}/stats/ips/domain-details`, {
        ip,
        limit,
        backendId,
        start: range?.start,
        end: range?.end,
        sourceIP,
        sourceChain,
      })
    ),

  getProxyDomains: (chain: string, backendId?: number, range?: TimeRange, limit = DETAIL_FETCH_LIMIT) =>
    fetchJson<DomainStats[]>(
      buildUrl(`${API_BASE}/stats/proxies/domains`, {
        chain,
        limit,
        backendId,
        start: range?.start,
        end: range?.end,
      })
    ),

  getProxyIPs: (chain: string, backendId?: number, range?: TimeRange, limit = DETAIL_FETCH_LIMIT) =>
    fetchJson<IPStats[]>(
      buildUrl(`${API_BASE}/stats/proxies/ips`, {
        chain,
        limit,
        backendId,
        start: range?.start,
        end: range?.end,
      })
    ),

  // Device stats APIs
  getDevices: (backendId?: number, limit = 50, range?: TimeRange) =>
    fetchJson<DeviceStats[]>(
      buildUrl(`${API_BASE}/stats/devices`, { backendId, limit, start: range?.start, end: range?.end, persistedOnly: range?.persistedOnly })
    ),

  getDeviceDomains: (sourceIP: string, backendId?: number, range?: TimeRange, limit = DETAIL_FETCH_LIMIT) =>
    fetchJson<DomainStats[]>(
      buildUrl(`${API_BASE}/stats/devices/domains`, {
        sourceIP,
        limit,
        backendId,
        start: range?.start,
        end: range?.end,
      })
    ),

  getDeviceIPs: (sourceIP: string, backendId?: number, range?: TimeRange, limit = DETAIL_FETCH_LIMIT) =>
    fetchJson<IPStats[]>(
      buildUrl(`${API_BASE}/stats/devices/ips`, {
        sourceIP,
        limit,
        backendId,
        start: range?.start,
        end: range?.end,
      })
    ),

  getRuleDomains: (rule: string, backendId?: number, range?: TimeRange, limit = DETAIL_FETCH_LIMIT) =>
    fetchJson<DomainStats[]>(
      buildUrl(`${API_BASE}/stats/rules/domains`, {
        rule,
        limit,
        backendId,
        start: range?.start,
        end: range?.end,
      })
    ),

  getRuleIPs: (rule: string, backendId?: number, range?: TimeRange, limit = DETAIL_FETCH_LIMIT) =>
    fetchJson<IPStats[]>(
      buildUrl(`${API_BASE}/stats/rules/ips`, {
        rule,
        limit,
        backendId,
        start: range?.start,
        end: range?.end,
      })
    ),

  getRuleDomainProxyStats: (
    rule: string,
    domain: string,
    backendId?: number,
    range?: TimeRange,
  ) =>
    fetchJson<ProxyTrafficStats[]>(
      buildUrl(`${API_BASE}/stats/rules/domains/proxy-stats`, {
        rule,
        domain,
        backendId,
        start: range?.start,
        end: range?.end,
      })
    ),

  getRuleDomainIPDetails: (
    rule: string,
    domain: string,
    backendId?: number,
    range?: TimeRange,
    limit = DETAIL_FETCH_LIMIT,
  ) =>
    fetchJson<IPStats[]>(
      buildUrl(`${API_BASE}/stats/rules/domains/ip-details`, {
        rule,
        domain,
        limit,
        backendId,
        start: range?.start,
        end: range?.end,
      })
    ),

  getRuleIPProxyStats: (
    rule: string,
    ip: string,
    backendId?: number,
    range?: TimeRange,
  ) =>
    fetchJson<ProxyTrafficStats[]>(
      buildUrl(`${API_BASE}/stats/rules/ips/proxy-stats`, {
        rule,
        ip,
        backendId,
        start: range?.start,
        end: range?.end,
      })
    ),

  getRuleIPDomainDetails: (
    rule: string,
    ip: string,
    backendId?: number,
    range?: TimeRange,
    limit = DETAIL_FETCH_LIMIT,
  ) =>
    fetchJson<DomainStats[]>(
      buildUrl(`${API_BASE}/stats/rules/ips/domain-details`, {
        rule,
        ip,
        limit,
        backendId,
        start: range?.start,
        end: range?.end,
      })
    ),

  getAllRuleChainFlows: (backendId?: number, range?: TimeRange) =>
    fetchJson<{
      nodes: Array<{ name: string; layer: number; nodeType: 'rule' | 'group' | 'proxy'; totalUpload: number; totalDownload: number; totalConnections: number; rules: string[] }>;
      links: Array<{ source: number; target: number; rules: string[] }>;
      rulePaths: Record<string, { nodeIndices: number[]; linkIndices: number[] }>;
      maxLayer: number;
    }>(
      buildUrl(`${API_BASE}/stats/rules/chain-flow-all`, {
        backendId,
        start: range?.start,
        end: range?.end,
      })
    ),

  getGatewayProviders: (backendId?: number) =>
    fetchJson<GatewayProvidersResponse>(buildUrl(`${API_BASE}/gateway/providers/proxies`, { backendId })),

  getGatewayRules: (backendId?: number) =>
    fetchJson<GatewayRulesResponse>(buildUrl(`${API_BASE}/gateway/rules`, { backendId })),

  getGatewayProxies: (backendId?: number) =>
    fetchJson<GatewayProxiesResponse>(buildUrl(`${API_BASE}/gateway/proxies`, { backendId })),

  getConnectionPage: (backendId: number, filters: {
    minutes: number; search: string; activeOnly: boolean; outbound?: string; device?: string; cursor?: string;
  }) => fetchJson<ConnectionPage>(buildUrl(`${API_BASE}/gateway/diagnostics/connection-page`, { backendId, ...filters })),
  getDiagnosticConnections: (backendId: number, minutes: number, search: string, offset: number, service?: DiagnosticServiceId, outbound?: string) =>
    fetchJson<DiagnosticConnectionsPage>(buildUrl(`${API_BASE}/gateway/diagnostics/connections`, { backendId, minutes, search, offset, service, outbound })),
  getDiagnosticProxies: (backendId: number) =>
    fetchJson<DiagnosticProxies>(buildUrl(`${API_BASE}/gateway/diagnostics/proxies`, { backendId })),
  selectDiagnosticProxy: (backendId: number, group: string, name: string) =>
    fetchJson<{ ok: boolean }>(buildUrl(`${API_BASE}/gateway/diagnostics/selection`, { backendId }), "PUT", { group, name }),
  checkDiagnosticHealth: (backendId: number, nodeId?: string) =>
    fetchJson<DiagnosticHealthState>(buildUrl(`${API_BASE}/gateway/diagnostics/healthcheck`, { backendId }), "POST", nodeId ? { nodeId } : {}),
  getDiagnosticHealth: (backendId: number) =>
    fetchJson<DiagnosticHealthState>(buildUrl(`${API_BASE}/gateway/diagnostics/healthcheck`, { backendId })),
  closeDiagnosticConnection: (backendId: number, id: string) =>
    fetchJson<{ ok: boolean }>(buildUrl(`${API_BASE}/gateway/diagnostics/connection`, { backendId }), "DELETE", { id }),
    
  // Backend management
  getBackends: () =>
    fetchJson<Backend[]>(`${API_BASE}/backends`),
    
  createBackend: (backend: { name: string; url: string; token?: string; type?: BackendType }) =>
    fetchJson<{ id: number; isActive?: boolean; message: string; agentToken?: string }>(`${API_BASE}/backends`, 'POST', backend),
    
  updateBackend: (id: number, backend: { name?: string; url?: string; token?: string; type?: BackendType; enabled?: boolean; listening?: boolean }) =>
    fetchJson<{ message: string }>(`${API_BASE}/backends/${id}`, 'PUT', backend),
    
  deleteBackend: (id: number) =>
    fetchJson<{ message: string }>(`${API_BASE}/backends/${id}`, 'DELETE'),
    
  setActiveBackend: (id: number) =>
    fetchJson<{ message: string }>(`${API_BASE}/backends/${id}/activate`, 'POST'),

  setBackendListening: (id: number, listening: boolean) =>
    fetchJson<{ message: string }>(`${API_BASE}/backends/${id}/listening`, 'POST', { listening }),

  clearBackendData: (id: number) =>
    fetchJson<{ message: string }>(`${API_BASE}/backends/${id}/clear-data`, 'POST'),
    
  testBackend: (url: string, token?: string, type?: BackendType) =>
    fetchJson<{ success: boolean; message: string }>(`${API_BASE}/backends/test`, 'POST', { url, token, type }),

  detectBackend: (target: string, token?: string) =>
    fetchJson<{
      detected: Array<{
        url: string;
        type: BackendType;
        engine: string;
        version: string | null;
        requiresAuth: boolean;
        setupRequired?: boolean;
        latencyMs: number;
      }>;
    }>(`${API_BASE}/backends/detect`, 'POST', { target, token }),

  getHonkOutbounds: (backendId: number) =>
    fetchJson<HonkOutbounds>(buildUrl(`${API_BASE}/gateway/diagnostics/honk-outbounds`, { backendId })),
  getHonkUsage: (backendId: number, range: { start: string; end: string; provider?: string; group?: string; source?: "connection" | "outbound" }) =>
    fetchJson<HonkUsageHistory>(buildUrl(`${API_BASE}/gateway/diagnostics/honk-usage`, { backendId, ...range })),
  getHonkRuntimeUsage: (backendId: number, granularity: "hour" | "day" = "day", tzOffsetMinutes = 0) =>
    fetchJson<HonkRuntimeUsage>(buildUrl(`${API_BASE}/gateway/diagnostics/honk-usage/runtime`, { backendId, granularity, tzOffsetMinutes })),
  getBackendVersions: (id: number) =>
    fetchJson<{ versions: BackendVersion[] }>(`${API_BASE}/backends/${id}/versions`),

  testBackendById: (id: number) =>
    fetchJson<{ success: boolean; message: string }>(`${API_BASE}/backends/${id}/test`, 'POST'),

  rotateAgentToken: (id: number) =>
    fetchJson<{ message: string; agentToken: string }>(`${API_BASE}/backends/${id}/rotate-agent-token`, 'POST'),

  getBackendHealthHistory: (opts?: { from?: string; to?: string; backendId?: number }) =>
    fetchJson<BackendHealthHistory[]>(
      buildUrl(`${API_BASE}/backends/health/history`, {
        from: opts?.from,
        to: opts?.to,
        backendId: opts?.backendId,
      })
    ),
    
  // Database management
  getDbStats: async () => {
    try {
      return await fetchJson<{
        size: number;
        sqliteSize: number;
        clickhouseSize: number;
        totalConnectionsCount: number;
      }>(`${API_BASE}/db/stats`);
    } catch (error) {
      if (isApiStatus(error, 404)) {
        return { ...DEFAULT_DB_STATS };
      }
      throw error;
    }
  },
    
  clearLogs: (days: number, backendId?: number) =>
    fetchJson<{ message: string; deleted: number }>(`${API_BASE}/db/cleanup`, 'POST', { days, backendId }),

  getRetentionConfig: async () => {
    try {
      return await fetchJson<{
        connectionLogsDays: number;
        hourlyStatsDays: number;
        gatewayLogDays: number;
        autoCleanup: boolean;
      }>(`${API_BASE}/db/retention`);
    } catch (error) {
      if (isApiStatus(error, 404)) {
        return { ...DEFAULT_RETENTION_CONFIG };
      }
      throw error;
    }
  },

  updateRetentionConfig: (config: {
    connectionLogsDays?: number;
    hourlyStatsDays?: number;
    gatewayLogDays?: number;
    autoCleanup?: boolean;
  }) => fetchJson<{ message: string }>(`${API_BASE}/db/retention`, 'PUT', config),

  getGeoLookupConfig: async () => {
    try {
      return await fetchJson<GeoLookupConfig>(`${API_BASE}/db/geoip`);
    } catch (error) {
      if (isApiStatus(error, 404)) {
        return { ...DEFAULT_GEO_LOOKUP_CONFIG };
      }
      throw error;
    }
  },

  updateGeoLookupConfig: (
    config: { provider?: GeoLookupProvider; onlineApiUrl?: string },
  ) =>
    fetchJson<{ message: string; config: GeoLookupConfig }>(`${API_BASE}/db/geoip`, 'PUT', config),

  // Auth management
  getAuthState: () =>
    fetchJson<{ enabled: boolean; hasToken: boolean }>(`${API_BASE}/auth/state`),

  enableAuth: (token: string) =>
    fetchJson<{ success: boolean; message: string }>(`${API_BASE}/auth/enable`, 'POST', { token }),

  disableAuth: (token?: string) =>
    fetchJson<{ success: boolean; message: string }>(`${API_BASE}/auth/disable`, 'POST', token ? { token } : undefined),

  verifyAuth: (token: string) =>
    fetchJson<{ valid: boolean; message?: string }>(`${API_BASE}/auth/verify`, 'POST', { token }),

  updateToken: (currentToken: string, newToken: string) =>
    fetchJson<{ success: boolean; message: string }>(`${API_BASE}/auth/token`, 'PUT', { currentToken, newToken }),
};

// Helper functions for time range
export function getPresetTimeRange(
  preset: "1m" | "5m" | "15m" | "30m" | "1h" | "7d" | "30d" | "24h" | "today",
): TimeRange {
  const now = new Date();
  const end = new Date(now);
  end.setMilliseconds(0);
  end.setSeconds(0); // Truncate to minute to align with backend health log interval
  
  // Helper to get start of today in local time
  const getStartOfToday = () => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d;
  };
  
  let start: Date;
  
  switch (preset) {
    case "1m":
      start = new Date(end);
      start.setMinutes(start.getMinutes() - 1);
      break;
    case "5m":
      start = new Date(end);
      start.setMinutes(start.getMinutes() - 5);
      break;
    case "15m":
      start = new Date(end);
      start.setMinutes(start.getMinutes() - 15);
      break;
    case "30m":
      start = new Date(end);
      start.setMinutes(start.getMinutes() - 30);
      break;
    case "1h":
      start = new Date(end);
      start.setHours(start.getHours() - 1);
      break;
    case '7d':
      start = new Date(end);
      start.setDate(start.getDate() - 7);
      break;
    case '30d':
      start = new Date(end);
      start.setDate(start.getDate() - 30);
      break;
    case '24h':
      start = new Date(end);
      start.setHours(start.getHours() - 24);
      break;
    case 'today':
      start = getStartOfToday();
      break;
    default:
      start = new Date(end);
      start.setHours(start.getHours() - 24);
  }
  
  return {
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

export function formatDateTimeForInput(date: Date): string {
  return date.toISOString().slice(0, 16); // YYYY-MM-DDTHH:mm
}

export function formatDateTimeDisplay(isoString: string, locale?: string): string {
  const date = new Date(isoString);
  return date.toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
