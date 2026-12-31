export type TimePreset =
  | "1m"
  | "5m"
  | "15m"
  | "30m"
  | "1h"
  | "24h"
  | "7d"
  | "30d"
  | "today"
  | "custom";

export type DeviceViewId = "overview" | "details";

export type BackendStatus = "healthy" | "unhealthy" | "unknown";

/**
 * Top-level navigation entries. Former single-purpose tabs were merged into
 * three composite tabs (flow / routing / gateway) — see `lib/tab-routing.ts`
 * for the legacy tab-id mapping.
 */
export type TabId =
  | "overview"
  | "comparison"
  | "flow"
  | "devices"
  | "routing"
  | "gateway"
  | "export";

/** Sub-view of the "flow" tab: domains / IPs / regions. */
export type FlowView = "domains" | "ip" | "regions" | "services";

/** Sub-view of the "routing" tab: rules (policy groups) / proxies (chains). */
export type RoutingView = "rules" | "proxies";

/** Sub-view of the "gateway" tab. `errors` is reserved for the error log. */
export type GatewayView = "health" | "diagnostics" | "errors" | "quality" | "events" | "system";

export const TAB_IDS: readonly TabId[] = [
  "overview",
  "comparison",
  "flow",
  "devices",
  "routing",
  "gateway",
  "export",
];
