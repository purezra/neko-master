import type { GatewayLogFilters, TimeRange } from "@/lib/api";

export const observationKeys = {
  all: ["stats", "observations"] as const,
  scope: (range: TimeRange) => [...observationKeys.all, "scope", range] as const,
  live: (backendId: number) => [...observationKeys.all, "live", backendId] as const,
  quotas: (backendId: number, asOf?: string) => [...observationKeys.all, "quotas", backendId, asOf] as const,
  sources: (backendId: number, range: TimeRange) => [...observationKeys.all, "sources", backendId, range] as const,
};

export const telemetryKeys = {
  all: (id: number) => ["stats", "telemetry", id] as const,
  latest: (id: number) => [...telemetryKeys.all(id), "latest"] as const,
  series: (id: number, range: TimeRange) => [...telemetryKeys.all(id), "series", range] as const,
  binding: (id: number) => [...telemetryKeys.all(id), "binding"] as const,
};

export const airportKeys = {
  history: (backendId: number | undefined, range: TimeRange) => ["stats", "airport-history", { backendId: backendId ?? null, ...range }] as const,
  usage: (backendId: number, provider: string, range: TimeRange) => ["stats", "airport-usage", { backendId, provider, ...range }] as const,
};
export const qualityKeys = {
  all: (id: number) => ["stats", "quality", id] as const,
  summary: (id: number, range: TimeRange) => [...qualityKeys.all(id), "summary", range] as const,
  targets: (id: number) => [...qualityKeys.all(id), "targets"] as const,
  series: (id: number, range: TimeRange, pathId: string, targetId: string, revision: string, bucketSeconds: number) =>
    [...qualityKeys.all(id), "series", range, pathId, targetId, revision, bucketSeconds] as const,
  events: (id: number, range: TimeRange, severity?: string, cursor?: string) =>
    [...qualityKeys.all(id), "events", range, severity, cursor] as const,
  evidence: (id: number, eventId: string) => [...qualityKeys.all(id), "evidence", eventId] as const,
};
import type { ComparisonRange, EntityChainDimension, TrafficEntityDimension, DeviceDomainComparisonOptions, DeviceTrafficFilters, DiagnosticServiceId } from "@neko-master/shared";

export function getBackendsQueryKey() {
  return ["backends"] as const;
}

export function getCombinedViewQueryKey(backendId: number, dimension: string, range: TimeRange) {
  return ["stats", "combined-view", { backendId, dimension, ...range }] as const;
}

/** Error-log list + facet summary share a prefix so one invalidate refreshes both. */
export const gatewayLogKeys = {
  all: ["stats", "gateway-logs"] as const,
  list: (
    backendId: number | undefined,
    range: TimeRange,
    filters: GatewayLogFilters,
    limit: number,
    offset: number,
  ) =>
    [
      "stats",
      "gateway-logs",
      "list",
      {
        backendId: backendId ?? null,
        start: range.start,
        end: range.end,
        level: filters.level ?? "",
        group: filters.group ?? "",
        kind: filters.kind ?? "",
        q: filters.q ?? "",
        limit,
        offset,
      },
    ] as const,
  summary: (
    backendId: number | undefined,
    range: TimeRange,
    filters: Omit<GatewayLogFilters, "group">,
  ) =>
    [
      "stats",
      "gateway-logs",
      "summary",
      {
        backendId: backendId ?? null,
        start: range.start,
        end: range.end,
        level: filters.level ?? "",
        kind: filters.kind ?? "",
        q: filters.q ?? "",
      },
    ] as const,
  /**
   * Offset-independent match count for the *exact* filter set. The summary query
   * above deliberately ignores `group` (it also feeds the group facets), so its
   * total is only an upper bound and would let the pager sit on an empty page.
   */
  total: (
    backendId: number | undefined,
    range: TimeRange,
    filters: GatewayLogFilters,
  ) =>
    [
      "stats",
      "gateway-logs",
      "total",
      {
        backendId: backendId ?? null,
        start: range.start,
        end: range.end,
        level: filters.level ?? "",
        group: filters.group ?? "",
        kind: filters.kind ?? "",
        q: filters.q ?? "",
      },
    ] as const,
};

export const diagnosticKeys = {
  connectionPage: (backendId: number, filters: {
    minutes: number; search: string; activeOnly: boolean; outbound?: string; device?: string; cursor?: string;
  }) => ["gateway-diagnostics", "connection-page", backendId, filters] as const,
  honkOutbounds: (backendId: number) => ["gateway-diagnostics", "honk-outbounds", { backendId }] as const,
  honkUsageWindow: (backendId: number, hours: number) =>
    ["gateway-diagnostics", "honk-usage-window", { backendId, hours }] as const,
  honkUsage: (backendId: number, range: { start: string; end: string; provider?: string; group?: string; source?: "connection" | "outbound" }) =>
    ["gateway-diagnostics", "honk-usage", { backendId, ...range }] as const,
  honkRuntimeUsage: (backendId: number, granularity: "hour" | "day", tzOffsetMinutes: number) =>
    ["gateway-diagnostics", "honk-runtime-usage", { backendId, granularity, tzOffsetMinutes }] as const,
  health: (backendId: number) => ["gateway-diagnostics", "health", { backendId }] as const,
  connections: (backendId: number, minutes: number, search: string, offset: number, service?: DiagnosticServiceId, outbound?: string) =>
    ["gateway-diagnostics", "connections", { backendId, minutes, search, offset, service: service ?? null, outbound: outbound ?? null }] as const,
  proxies: (backendId: number) => ["gateway-diagnostics", "proxies", { backendId }] as const,
};

export const dashboardStatsKeys = {
  version: ["stats", "service-version"] as const,
  policy: (backendId: number, range: TimeRange, bucketSeconds: number) =>
    ["stats", "policy-series", { backendId, ...range, bucketSeconds }] as const,
  egress: (backendId: number, range: TimeRange, source: string) =>
    ["stats", "egress-breakdown", { backendId, ...range, source }] as const,
  peak: (backendId: number, range: TimeRange, direction: string, baseline?: TimeRange) =>
    ["stats", "peak-attribution", { backendId, ...range, direction, baseline }] as const,
  services: (backendId: number | undefined, range: TimeRange, version: string, service?: string, sourceIP?: string) =>
    ["stats", "services", { backendId, ...range, version, service, sourceIP }] as const,
};

export function getHourlyPolicyGroupsQueryKey(backendId: number, hours = 24) {
  return ["stats", "hourly-policy-groups", { backendId, hours }] as const;
}

export function getDomainUsageQueryKey(backendId: number, domain: string, range: TimeRange) {
  return ["stats", "domain-usage", { backendId, domain, start: range.start, end: range.end }] as const;
}

export function getEntityUsageQueryKey(backendId: number, dimension: "proxy" | "country", value: string, range: TimeRange, metric: "traffic" | "connections") {
  return ["stats", "entity-usage", { backendId, dimension, value, start: range.start, end: range.end, metric }] as const;
}

export function getDeviceDomainComparisonQueryKey(backendId: number, sourceIP: string, current: ComparisonRange, baseline: ComparisonRange, options: DeviceDomainComparisonOptions) {
  return ["stats", "device-domain-comparison", { backendId, sourceIP, current, baseline, ...options }] as const;
}

export function getEntityDailyTrendQueryKey(backendId: number, dimension: TrafficEntityDimension, value: string, range: TimeRange, includeDevices = false, sourceIP?: string) {
  return ["stats", "entity-daily-trend", { backendId, dimension, value, start: range.start, end: range.end, includeDevices, sourceIP }] as const;
}

export function getEntityChainStatsQueryKey(backendId: number | undefined, dimension: EntityChainDimension, limit: number, range?: TimeRange) {
  return ["stats", "entity-chain-stats", { backendId: backendId ?? null, dimension, limit, ...normalizeRange(range) }] as const;
}

export function getDeviceTrafficDetailsQueryKey(backendId?: number, range?: TimeRange, filters?: DeviceTrafficFilters, offset?: number, limit?: number) {
  return ["stats", "device-traffic-details", { backendId: backendId ?? null, ...range, filters, offset, limit }] as const;
}

export function getDeviceProfilesQueryKey(backendId?: number) {
  return ["device-profiles", { backendId: backendId ?? null }] as const;
}

export function getComparisonQueryKey(backendId: number | undefined, current?: ComparisonRange, baseline?: ComparisonRange) {
  return ["stats", "comparison", { backendId: backendId ?? null, current, baseline }] as const;
}

type PaginatedQueryParams = {
  offset?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: string;
  search?: string;
};

function normalizeRange(range?: TimeRange) {
  return {
    start: range?.start ?? "",
    end: range?.end ?? "",
    ...(range?.persistedOnly ? { persistedOnly: true } : {}),
  };
}

export function getHealthHistoryQueryKey(range?: TimeRange) {
  return ["stats", "backend-health-history", normalizeRange(range)] as const;
}

export function getGlanceQueryKey(backendId?: number, range?: TimeRange) {
  return [
    "stats",
    "glance",
    {
      backendId: backendId ?? null,
      ...normalizeRange(range),
    },
  ] as const;
}

export function getSummaryQueryKey(backendId?: number, range?: TimeRange) {
  return [
    "stats",
    "summary",
    {
      backendId: backendId ?? null,
      ...normalizeRange(range),
    },
  ] as const;
}

export function getCountriesQueryKey(backendId?: number, limit = 50, range?: TimeRange) {
  return [
    "stats",
    "countries",
    {
      backendId: backendId ?? null,
      limit,
      ...normalizeRange(range),
    },
  ] as const;
}

export function getDevicesQueryKey(backendId?: number, limit = 50, range?: TimeRange) {
  return [
    "stats",
    "devices",
    {
      backendId: backendId ?? null,
      limit,
      ...normalizeRange(range),
    },
  ] as const;
}

export function getProxiesQueryKey(backendId?: number, limit = 50, range?: TimeRange) {
  return [
    "stats",
    "proxies",
    {
      backendId: backendId ?? null,
      limit,
      ...normalizeRange(range),
    },
  ] as const;
}

export function getRulesQueryKey(backendId?: number, limit = 50, range?: TimeRange) {
  return [
    "stats",
    "rules",
    {
      backendId: backendId ?? null,
      limit,
      ...normalizeRange(range),
    },
  ] as const;
}

export function getDomainsTopQueryKey(backendId?: number, limit = 100, range?: TimeRange) {
  return [
    "stats",
    "domains-top",
    {
      backendId: backendId ?? null,
      limit,
      sortBy: "totalTraffic",
      ...normalizeRange(range),
    },
  ] as const;
}

export function getIPsTopQueryKey(backendId?: number, limit = 100, range?: TimeRange) {
  return [
    "stats",
    "ips-top",
    {
      backendId: backendId ?? null,
      limit,
      sortBy: "totalTraffic",
      ...normalizeRange(range),
    },
  ] as const;
}

export function getTrafficTrendQueryKey(
  backendId?: number,
  minutes = 30,
  bucketMinutes = 1,
  range?: TimeRange,
  tzOffsetMinutes?: number,
) {
  return [
    "stats",
    "traffic-trend",
    {
      backendId: backendId ?? null,
      minutes,
      bucketMinutes,
      tzOffsetMinutes: bucketMinutes >= 1440 ? (tzOffsetMinutes ?? 0) : 0,
      ...normalizeRange(range),
    },
  ] as const;
}

type DetailScope = {
  sourceIP?: string;
  sourceChain?: string;
  rule?: string;
};

export function getDomainProxyStatsQueryKey(
  domain: string | null,
  backendId?: number,
  range?: TimeRange,
  scope?: DetailScope,
) {
  return [
    "stats",
    "domain-proxy-stats",
    {
      domain: domain ?? "",
      backendId: backendId ?? null,
      sourceIP: scope?.sourceIP ?? "",
      sourceChain: scope?.sourceChain ?? "",
      rule: scope?.rule ?? "",
      ...normalizeRange(range),
    },
  ] as const;
}

export function getDomainIPDetailsQueryKey(
  domain: string | null,
  backendId?: number,
  range?: TimeRange,
  scope?: DetailScope,
) {
  return [
    "stats",
    "domain-ip-details",
    {
      domain: domain ?? "",
      backendId: backendId ?? null,
      sourceIP: scope?.sourceIP ?? "",
      sourceChain: scope?.sourceChain ?? "",
      rule: scope?.rule ?? "",
      ...normalizeRange(range),
    },
  ] as const;
}

export function getIPProxyStatsQueryKey(
  ip: string | null,
  backendId?: number,
  range?: TimeRange,
  scope?: DetailScope,
) {
  return [
    "stats",
    "ip-proxy-stats",
    {
      ip: ip ?? "",
      backendId: backendId ?? null,
      sourceIP: scope?.sourceIP ?? "",
      sourceChain: scope?.sourceChain ?? "",
      rule: scope?.rule ?? "",
      ...normalizeRange(range),
    },
  ] as const;
}

export function getIPDomainDetailsQueryKey(
  ip: string | null,
  backendId?: number,
  range?: TimeRange,
  scope?: DetailScope,
) {
  return [
    "stats",
    "ip-domain-details",
    {
      ip: ip ?? "",
      backendId: backendId ?? null,
      sourceIP: scope?.sourceIP ?? "",
      sourceChain: scope?.sourceChain ?? "",
      rule: scope?.rule ?? "",
      ...normalizeRange(range),
    },
  ] as const;
}

export function getDomainsQueryKey(
  backendId?: number,
  params?: PaginatedQueryParams,
  range?: TimeRange,
) {
  return [
    "stats",
    "domains",
    {
      backendId: backendId ?? null,
      offset: params?.offset ?? 0,
      limit: params?.limit ?? 10,
      sortBy: params?.sortBy ?? "totalDownload",
      sortOrder: params?.sortOrder ?? "desc",
      search: params?.search ?? "",
      ...normalizeRange(range),
    },
  ] as const;
}

export function getIPsQueryKey(
  backendId?: number,
  params?: PaginatedQueryParams,
  range?: TimeRange,
) {
  return [
    "stats",
    "ips",
    {
      backendId: backendId ?? null,
      offset: params?.offset ?? 0,
      limit: params?.limit ?? 10,
      sortBy: params?.sortBy ?? "totalDownload",
      sortOrder: params?.sortOrder ?? "desc",
      search: params?.search ?? "",
      ...normalizeRange(range),
    },
  ] as const;
}

export function getProxyDomainsQueryKey(
  chain: string | null,
  backendId?: number,
  range?: TimeRange,
) {
  return [
    "stats",
    "proxy-domains",
    {
      chain: chain ?? "",
      backendId: backendId ?? null,
      ...normalizeRange(range),
    },
  ] as const;
}

export function getProxyIPsQueryKey(
  chain: string | null,
  backendId?: number,
  range?: TimeRange,
) {
  return [
    "stats",
    "proxy-ips",
    {
      chain: chain ?? "",
      backendId: backendId ?? null,
      ...normalizeRange(range),
    },
  ] as const;
}

export function getDeviceDomainsQueryKey(
  sourceIP: string | null,
  backendId?: number,
  range?: TimeRange,
) {
  return [
    "stats",
    "device-domains",
    {
      sourceIP: sourceIP ?? "",
      backendId: backendId ?? null,
      ...normalizeRange(range),
    },
  ] as const;
}

export function getDeviceIPsQueryKey(
  sourceIP: string | null,
  backendId?: number,
  range?: TimeRange,
) {
  return [
    "stats",
    "device-ips",
    {
      sourceIP: sourceIP ?? "",
      backendId: backendId ?? null,
      ...normalizeRange(range),
    },
  ] as const;
}

export function getRuleDomainsQueryKey(
  rule: string | null,
  backendId?: number,
  range?: TimeRange,
) {
  return [
    "stats",
    "rule-domains",
    {
      rule: rule ?? "",
      backendId: backendId ?? null,
      ...normalizeRange(range),
    },
  ] as const;
}

export function getRuleIPsQueryKey(
  rule: string | null,
  backendId?: number,
  range?: TimeRange,
) {
  return [
    "stats",
    "rule-ips",
    {
      rule: rule ?? "",
      backendId: backendId ?? null,
      ...normalizeRange(range),
    },
  ] as const;
}
