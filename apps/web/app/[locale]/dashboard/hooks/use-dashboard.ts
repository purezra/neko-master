"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import {
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { api, getPresetTimeRange, type TimeRange } from "@/lib/api";
import type {
  BackendStatus,
  DeviceViewId,
  FlowView,
  GatewayView,
  RoutingView,
  TabId,
  TimePreset,
} from "@/lib/types/dashboard";
import {
  TAB_QUERY_PARAM,
  VIEW_QUERY_PARAM,
  buildTabQuery,
  resolveSubView,
  resolveTab,
} from "@/lib/tab-routing";
import { parseBackendSelection, resolveSelectedBackends, type BackendSelection } from "@/lib/backend-selection";
import { keepPreviousByIdentity } from "@/lib/query-placeholder";
import {
  getCountriesQueryKey,
  getBackendsQueryKey,
} from "@/lib/stats-query-keys";
import { useStableTimeRange } from "@/lib/hooks/use-stable-time-range";
import { useStatsWebSocket, type SummaryField } from "@/lib/websocket";
import { useRequireAuth } from "@/lib/auth";
import type {
  StatsSummary,
  CountryStats,
} from "@neko-master/shared";

export type { BackendStatus, TabId, TimePreset };

type RollingTimePreset = Exclude<TimePreset, "custom">;

const SUMMARY_WS_MIN_PUSH_MS = 3000;

function isRollingTimePreset(preset: TimePreset): preset is RollingTimePreset {
  return preset !== "custom";
}

export interface UseDashboardReturn {
  // State
  activeTab: TabId;
  deviceView: DeviceViewId;
  flowView: FlowView;
  routingView: RoutingView;
  gatewayView: GatewayView;
  timeRange: TimeRange;
  timePreset: TimePreset;
  autoRefresh: boolean;
  isManualRefreshing: boolean;
  showBackendDialog: boolean;
  showAboutDialog: boolean;
  isFirstTime: boolean;
  autoRefreshTick: number;

  // Data
  data: StatsSummary | null;
  countryData: CountryStats[];
  backends: Awaited<ReturnType<typeof api.getBackends>>;
  activeBackend: Awaited<ReturnType<typeof api.getBackends>>[0] | null;
  listeningBackends: Awaited<ReturnType<typeof api.getBackends>>;
  selectedBackends: Awaited<ReturnType<typeof api.getBackends>>;
  activeBackendId: number | undefined;
  backendStatus: BackendStatus;
  backendStatusHint: string | null;
  queryError: string | null;
  retryCountries: () => void;
  wsConnected: boolean;
  wsRealtimeActive: boolean;
  isLoading: boolean;
  countriesLoading: boolean;
  isTransitioning: boolean;

  // Actions
  setActiveTab: (tab: TabId) => void;
  /** Navigate by (possibly legacy) tab id, e.g. overview cross-links. */
  navigateTo: (tab: string) => void;
  setDeviceView: (view: DeviceViewId) => void;
  setAutoRefresh: (value: boolean | ((prev: boolean) => boolean)) => void;
  setShowBackendDialog: (value: boolean) => void;
  setShowAboutDialog: (value: boolean) => void;
  handleTimeRangeChange: (range: TimeRange, preset: TimePreset) => void;
  setBackendSelection: (selection: BackendSelection) => void;
  handleBackendChange: () => Promise<void>;
  refreshNow: (showLoading?: boolean) => Promise<void>;

  // Locale/Router
  locale: string;
  router: ReturnType<typeof useRouter>;
  pathname: string;

  // Translations
  t: ReturnType<typeof useTranslations>;
  dashboardT: ReturnType<typeof useTranslations>;
  backendT: ReturnType<typeof useTranslations>;
}

export function useDashboard(): UseDashboardReturn {
  const t = useTranslations("nav");
  const dashboardT = useTranslations("dashboard");
  const backendT = useTranslations("backend");
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();

  // Locale from next-intl context — robust against route structure changes,
  // unlike parsing the pathname.
  const locale = useLocale();

  // UI State
  const [activeTab, setActiveTabState] = useState<TabId>("overview");
  const [deviceView, setDeviceView] = useState<DeviceViewId>("overview");
  const [flowView, setFlowView] = useState<FlowView>("domains");
  const [routingView, setRoutingView] = useState<RoutingView>("rules");
  const [gatewayView, setGatewayView] = useState<GatewayView>("health");
  const [restoration, setRestoration] = useState(0);
  const [timeRange, setTimeRange] = useState<TimeRange>(() => getPresetTimeRange("today"));
  const [timePreset, setTimePreset] = useState<TimePreset>("today");
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [autoRefreshTick, setAutoRefreshTick] = useState(0);
  const [showBackendDialog, setShowBackendDialog] = useState(false);
  const [showAboutDialog, setShowAboutDialog] = useState(false);
  const [backendSelection, setBackendSelection] = useState<BackendSelection>(null);

  const stableTimeRange = useStableTimeRange(timeRange, {
    roundToMinute: isRollingTimePreset(timePreset),
  });
  const wsSummaryFields = useMemo<SummaryField[] | undefined>(() => {
    // Only two views consume dashboard pushes. Devices, rules and exports
    // own their queries, including limits and persisted-only export ranges.
    if (activeTab === "flow" && flowView === "regions") return ["countryStats"];
    if (activeTab === "routing" && routingView === "proxies") return ["proxyStats"];
    return undefined;
  }, [activeTab, flowView, routingView]);

  // Auth check
  const { showLogin, isLoading: isAuthLoading } = useRequireAuth();
  const shouldFetch = !showLogin && !isAuthLoading;

  // Backends Query
  const backendsQuery = useQuery({
    queryKey: getBackendsQueryKey(),
    queryFn: () => api.getBackends(),
    refetchInterval: autoRefresh ? 5000 : false,
    enabled: shouldFetch,
  });

  const backends = useMemo(() => backendsQuery.data ?? [], [backendsQuery.data]);
  const { refetch: refetchBackends } = backendsQuery;
  const isFirstTime = shouldFetch && backendsQuery.isSuccess && backends.length === 0;
  const [setupDismissed, setSetupDismissed] = useState(false);
  const needsSetup = isFirstTime && !setupDismissed;
  if (!isFirstTime && setupDismissed) setSetupDismissed(false);
  const listeningBackends = useMemo(
    () => backends.filter((backend) => backend.listening),
    [backends]
  );
  const selectedBackends = useMemo(
    () => resolveSelectedBackends(backends, backendSelection),
    [backends, backendSelection],
  );
  const activeBackend = selectedBackends.length === 1 ? selectedBackends[0] : null;
  const activeBackendId = activeBackend?.id;

  // WebSocket
  const wsEnabled = autoRefresh && !!wsSummaryFields && !!activeBackendId;
  const { status: wsStatus, lastMessage: wsSummary } = useStatsWebSocket({
    backendId: activeBackendId,
    range: stableTimeRange,
    minPushIntervalMs: SUMMARY_WS_MIN_PUSH_MS,
    summaryFields: wsSummaryFields,
    enabled: wsEnabled,
    onMessage: useCallback(
      (stats: StatsSummary) => {
        if (!activeBackendId) return;
        setAutoRefreshTick((tick) => (tick + 1) % 3600);

        // A partial push is not a full summary. Never populate the export
        // summary cache with omitted (zero-filled) fields.
        if (stats.countryStats) {
          queryClient.setQueryData(
            getCountriesQueryKey(activeBackendId, 50, stableTimeRange),
            stats.countryStats
          );
        }
      },
      [activeBackendId, queryClient, stableTimeRange]
    ),
  });

  const wsConnected = wsStatus === "connected";
  const wsRealtimeActive = wsEnabled && wsConnected;
  const needsCountries = activeTab === "overview" || (activeTab === "flow" && flowView === "regions");
  const hasWsCountries = wsRealtimeActive && !!wsSummary?.countryStats && needsCountries;

  const countriesQuery = useQuery({
    queryKey: getCountriesQueryKey(activeBackendId, 50, stableTimeRange),
    queryFn: () => api.getCountries(activeBackendId, 50, stableTimeRange),
    enabled: !!activeBackendId && needsCountries && !hasWsCountries,
    placeholderData: (previous, query) => keepPreviousByIdentity(previous, query, { backendId: activeBackendId ?? null }),
    refetchInterval: needsCountries && !hasWsCountries && autoRefresh ? 5000 : false,
  });

  const data: StatsSummary | null =
    wsRealtimeActive ? wsSummary ?? null : null;
  const countryData: CountryStats[] =
    (hasWsCountries ? wsSummary?.countryStats : countriesQuery.data) ?? [];

  const queryError = needsCountries && !hasWsCountries && countriesQuery.error
    ? countriesQuery.error.message : null;

  // Backend Status
  const backendStatus: BackendStatus = useMemo(() => {
    if (!activeBackend) {
      if (selectedBackends.some(backend => backend.listening && backend.health?.status !== "unhealthy")) return "healthy";
      return selectedBackends.length ? "unhealthy" : "unknown";
    }
    // Prefer the live health-check result when available
    if (activeBackend.health?.status === "unhealthy") return "unhealthy";
    if (activeBackend.health?.status === "healthy") return "healthy";
    // Fallback: infer from listening flag
    if (activeBackend.listening) return "healthy";
    return "unhealthy";
  }, [activeBackend, selectedBackends]);

  const backendStatusHint = useMemo(() => {
    if (activeBackend && !activeBackend.listening)
      return dashboardT("backendUnavailableHint");
    return null;
  }, [activeBackend, dashboardT]);

  // Actions
  const refreshNow = useCallback(
    async (showLoading = false) => {
      if (showLoading) {
        setIsManualRefreshing(true);
      }
      try {
        if (isRollingTimePreset(timePreset)) {
          setTimeRange(getPresetTimeRange(timePreset));
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["stats"] }),
          queryClient.invalidateQueries({ queryKey: ["gateway-diagnostics"] }),
          queryClient.invalidateQueries({ queryKey: getBackendsQueryKey() }),
        ]);
      } finally {
        if (showLoading) {
          setIsManualRefreshing(false);
        }
      }
    },
    [queryClient, timePreset]
  );

  const handleTimeRangeChange = useCallback(
    (range: TimeRange, preset: TimePreset) => {
      setTimePreset(preset);
      setTimeRange(range);
    },
    []
  );

  const handleBackendChange = useCallback(async () => {
    await refetchBackends();
    await refreshNow(true);
  }, [refetchBackends, refreshNow]);

  // Effects

  // Rolling presets: keep the time window moving
  useEffect(() => {
    if (!autoRefresh || !isRollingTimePreset(timePreset)) return;
    const intervalMs =
      activeTab === "routing" && routingView === "rules"
        ? 30000
        : wsRealtimeActive
          ? 30000
          : 5000;
    const interval = setInterval(() => {
      if (document.hidden) return;
      setAutoRefreshTick((tick) => (tick + 1) % 3600);
      const next = getPresetTimeRange(timePreset);
      setTimeRange(prev => prev.start === next.start && prev.end === next.end ? prev : next);
    }, intervalMs);
    return () => clearInterval(interval);
  }, [activeTab, routingView, autoRefresh, wsRealtimeActive, timePreset]);

  // Normalize initial/legacy URLs in place. User navigation gets a history
  // entry, but restoring one with Back/Forward must not push it again.
  const restoring = useRef(true);
  useEffect(() => {
    const restore = () => {
      const params = new URLSearchParams(window.location.search);
      const target = resolveSubView(resolveTab(params.get(TAB_QUERY_PARAM)), params.get(VIEW_QUERY_PARAM));
      restoring.current = true;
      setActiveTabState(target.tab);
      setDeviceView(target.device ?? "overview");
      if (target.flow) setFlowView(target.flow);
      if (target.routing) setRoutingView(target.routing);
      if (target.gateway) setGatewayView(target.gateway);
      setBackendSelection(parseBackendSelection(params.get("backends")));
      setRestoration(count => count + 1);
    };
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  useEffect(() => {
    if (!restoration) return;
    const params = new URLSearchParams(buildTabQuery({
      tab: activeTab, flow: flowView, routing: routingView, gateway: gatewayView, device: deviceView,
    }));
    if (backendSelection) params.set("backends", backendSelection === "all" ? "all" : backendSelection.join(","));
    const url = new URL(window.location.href);
    for (const key of [TAB_QUERY_PARAM, VIEW_QUERY_PARAM, "backends"]) {
      const value = params.get(key);
      if (value === null) url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    }
    if (activeTab !== "gateway" || gatewayView !== "diagnostics") url.searchParams.delete("panel");
    if (url.search !== window.location.search) {
      if (restoring.current) window.history.replaceState(null, "", url);
      else {
        window.history.pushState(null, "", url);
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    }
    restoring.current = false;
  }, [activeTab, flowView, routingView, gatewayView, deviceView, backendSelection, restoration]);

  const navigateTo = useCallback((id: string) => {
    const target = resolveTab(id);
    setActiveTabState(target.tab);
    if (target.tab === "devices") setDeviceView("overview");
    if (target.flow) setFlowView(target.flow);
    if (target.routing) setRoutingView(target.routing);
    if (target.gateway) setGatewayView(target.gateway);
  }, []);

  // Fixed presets: keep HTTP polling only when WS realtime is not active
  useEffect(() => {
    if (!autoRefresh || isRollingTimePreset(timePreset) || wsRealtimeActive)
      return;
    const intervalMs = 5000;
    const interval = setInterval(() => {
      if (document.hidden) return;
      setAutoRefreshTick((tick) => (tick + 1) % 3600);
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    }, intervalMs);
    return () => clearInterval(interval);
  }, [autoRefresh, queryClient, wsRealtimeActive, timePreset]);

  return {
    // State
    activeTab,
    deviceView,
    flowView,
    routingView,
    gatewayView,
    timeRange,
    timePreset,
    autoRefresh,
    isManualRefreshing,
    showBackendDialog: showBackendDialog || needsSetup,
    showAboutDialog,
    isFirstTime,
    autoRefreshTick,

    // Data
    data,
    countryData,
    backends,
    activeBackend,
    listeningBackends,
    selectedBackends,
    activeBackendId,
    backendStatus,
    backendStatusHint,
    queryError,
    retryCountries: () => void countriesQuery.refetch(),
    wsConnected,
    wsRealtimeActive,
    isLoading: isAuthLoading || (shouldFetch && backendsQuery.isPending && !backends.length),
    countriesLoading: needsCountries && countriesQuery.isLoading && !countryData.length,
    isTransitioning: isManualRefreshing || (needsCountries && countriesQuery.isLoading),

    // Actions
    setActiveTab: navigateTo,
    navigateTo,
    setDeviceView,
    setAutoRefresh,
    setShowBackendDialog: (open: boolean) => {
      setShowBackendDialog(open);
      if (!open && isFirstTime) setSetupDismissed(true);
    },
    setShowAboutDialog,
    handleTimeRangeChange,
    setBackendSelection,
    handleBackendChange,
    refreshNow,

    // Locale/Router
    locale,
    router,
    pathname,

    // Translations
    t,
    dashboardT,
    backendT,
  };
}
