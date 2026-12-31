import type {
  DeviceViewId,
  FlowView,
  GatewayView,
  RoutingView,
  TabId,
} from "@/lib/types/dashboard";

export interface TabTarget {
  tab: TabId;
  device?: DeviceViewId;
  flow?: FlowView;
  routing?: RoutingView;
  gateway?: GatewayView;
}

/** Query params used for shareable/bookmarkable tab links. */
export const TAB_QUERY_PARAM = "tab";
export const VIEW_QUERY_PARAM = "view";

const LEGACY_TABS: Record<string, TabTarget> = {
  overview: { tab: "overview" },
  comparison: { tab: "comparison" },
  // merged into "flow"
  flow: { tab: "flow", flow: "domains" },
  domains: { tab: "flow", flow: "domains" },
  ip: { tab: "flow", flow: "ip" },
  ips: { tab: "flow", flow: "ip" },
  countries: { tab: "flow", flow: "regions" },
  regions: { tab: "flow", flow: "regions" },
  services: { tab: "flow", flow: "services" },
  // unchanged
  devices: { tab: "devices" },
  // merged into "routing"
  routing: { tab: "routing", routing: "rules" },
  rules: { tab: "routing", routing: "rules" },
  proxies: { tab: "routing", routing: "proxies" },
  // merged into "gateway"
  gateway: { tab: "gateway", gateway: "health" },
  health: { tab: "gateway", gateway: "health" },
  diagnostics: { tab: "gateway", gateway: "diagnostics" },
  errors: { tab: "gateway", gateway: "errors" },
  quality: { tab: "gateway", gateway: "quality" },
  events: { tab: "gateway", gateway: "events" },
  system: { tab: "gateway", gateway: "system" },
  // removed placeholder tab
  network: { tab: "overview" },
  // unchanged
  export: { tab: "export" },
};

const FLOW_VIEWS: readonly string[] = ["domains", "ip", "regions", "services"];
const ROUTING_VIEWS: readonly string[] = ["rules", "proxies"];
const GATEWAY_VIEWS: readonly string[] = ["health", "diagnostics", "quality", "events", "system", "errors"];

/**
 * Resolve any tab id (current or legacy) into a tab + sub-view target.
 * Unknown ids fall back to the overview tab so stale links never dead-end.
 */
export function resolveTab(id: string | null | undefined): TabTarget {
  if (!id) return { tab: "overview" };
  // Own keys only: `LEGACY_TABS["constructor"]` would resolve to a prototype
  // member instead of falling back to the overview tab.
  if (!Object.hasOwn(LEGACY_TABS, id)) return { tab: "overview" };
  return LEGACY_TABS[id] ?? { tab: "overview" };
}

/** Narrow a raw `?view=` value to the sub-view union of the given tab. */
export function resolveSubView(target: TabTarget, view: string | null): TabTarget {
  if (!view) return target;
  if (target.tab === "devices" && view === "details") {
    return { ...target, device: view };
  }
  if (target.tab === "flow" && FLOW_VIEWS.includes(view)) {
    return { ...target, flow: view as FlowView };
  }
  if (target.tab === "routing" && ROUTING_VIEWS.includes(view)) {
    return { ...target, routing: view as RoutingView };
  }
  if (target.tab === "gateway" && GATEWAY_VIEWS.includes(view)) {
    return { ...target, gateway: view as GatewayView };
  }
  return target;
}

/** Build the query string for the current tab selection. */
export function buildTabQuery(target: TabTarget): string {
  const params = new URLSearchParams();
  params.set(TAB_QUERY_PARAM, target.tab);
  const view = target.tab === "flow" ? target.flow
    : target.tab === "routing" ? target.routing
    : target.tab === "gateway" ? target.gateway
    : target.tab === "devices" && target.device === "details" ? target.device
    : undefined;
  if (view) params.set(VIEW_QUERY_PARAM, view);
  return params.toString();
}
