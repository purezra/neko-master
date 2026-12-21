"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import { useTheme } from "next-themes";
import {
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { api, getPresetTimeRange, type TimeRange } from "@/lib/api";
import type {
  BackendStatus,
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
  getDevicesQueryKey,
  getSummaryQueryKey,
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
  wsConnected: boolean;
  wsRealtimeActive: boolean;
  isLoading: boolean;
  countriesLoading: boolean;
  isTransitioning: boolean;

  // Actions
  setActiveTab: (tab: TabId) => void;
  /** Navigate by (possibly legacy) tab id, e.g. overview cross-links. */
  navigateTo: (tab: string) => void;
  setFlowView: (view: FlowView) => void;
  setRoutingView: (view: RoutingView) => void;
  setGatewayView: (view: GatewayView) => void;
  setAutoRefresh: (value: boolean | ((prev: boolean) => boolean)) => void;
  setShowBackendDialog: (value: boolean) => void;
  setShowAboutDialog: (value: boolean) => void;
  handleTimeRangeChange: (range: TimeRange, preset: TimePreset) => void;
  setBackendSelection: (selection: BackendSelection) => void;
  handleBackendChange: () => Promise<void>;
  refreshNow: (showLoading?: boolean) => Promise<void>;

  // Theme
  theme: string | undefined;
  setTheme: (theme: string) => void;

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
  const { theme, setTheme } = useTheme();
  const queryClient = useQueryClient();

  // Locale from next-intl context — robust against route structure changes,
  // unlike parsing the pathname.
  const locale = useLocale();

  // UI State
  const [activeTab, setActiveTabState] = useState<TabId>("overview");
  const [flowView, setFlowView] = useState<FlowView>("domains");
  const [routingView, setRoutingView] = useState<RoutingView>("rules");
  const [gatewayView, setGatewayView] = useState<GatewayView>("health");
  const [tabRestored, setTabRestored] = useState(false);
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
    switch (activeTab) {
      case "overview":
        return undefined;
      case "flow":
        return flowView === "regions" ? ["countryStats"] : undefined;
      case "routing":
        return routingView === "proxies" ? ["proxyStats"] : ["totals"];
      case "devices":
        return ["deviceStats"];
      case "export":
        return ["totals"];
      default:
        return undefined;
    }
  }, [activeTab, flowView, routingView]);

  const isWsSummaryTab = wsSummaryFields !== undefined;

  const wsSummaryFieldSet = useMemo(() => {
    return new Set<SummaryField>(wsSummaryFields ?? []);
  }, [wsSummaryFields]);
  
  // Auth check
  const { showLogin, isLoading: isAuthLoading } = useRequireAuth();
  const shouldFetch = !showLogin && !isAuthLoading;

  // Backends Query
  const backendsQuery = useQuery({
    queryKey: ["backends"],
    queryFn: () => api.getBackends(),
    refetchInterval: autoRefresh ? 5000 : false,
    refetchIntervalInBackground: true,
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
  const wsEnabled = autoRefresh && isWsSummaryTab && !!activeBackendId;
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

        const summaryPatch: Partial<StatsSummary> = {};

        if (wsSummaryFieldSet.has("totals")) {
          summaryPatch.totalUpload = stats.totalUpload;
          summaryPatch.totalDownload = stats.totalDownload;
          summaryPatch.totalConnections = stats.totalConnections;
          summaryPatch.totalDomains = stats.totalDomains;
          summaryPatch.totalIPs = stats.totalIPs;
          summaryPatch.totalProxies = stats.totalProxies;
          summaryPatch.totalRules = stats.totalRules;
        }
        if (wsSummaryFieldSet.has("topDomains")) {
          summaryPatch.topDomains = stats.topDomains;
        }
        if (wsSummaryFieldSet.has("topIPs")) {
          summaryPatch.topIPs = stats.topIPs;
        }
        if (wsSummaryFieldSet.has("proxyStats")) {
          summaryPatch.proxyStats = stats.proxyStats;
        }
        if (wsSummaryFieldSet.has("countryStats") && stats.countryStats) {
          summaryPatch.countryStats = stats.countryStats;
        }
        if (wsSummaryFieldSet.has("deviceStats") && stats.deviceStats) {
          summaryPatch.deviceStats = stats.deviceStats;
        }
        if (wsSummaryFieldSet.has("ruleStats") && stats.ruleStats) {
          summaryPatch.ruleStats = stats.ruleStats;
        }
        if (wsSummaryFieldSet.has("hourlyStats")) {
          summaryPatch.hourlyStats = stats.hourlyStats;
        }

        queryClient.setQueryData(
          getSummaryQueryKey(activeBackendId, stableTimeRange),
          (previous) => ({
            ...(typeof previous === "object" && previous ? previous : {}),
            ...summaryPatch,
          })
        );
        if (stats.countryStats) {
          queryClient.setQueryData(
            getCountriesQueryKey(activeBackendId, 50, stableTimeRange),
            stats.countryStats
          );
        }
        if (stats.deviceStats) {
          queryClient.setQueryData(
            getDevicesQueryKey(activeBackendId, 50, stableTimeRange),
            stats.deviceStats
          );
        }
      },
      [activeBackendId, queryClient, stableTimeRange, wsSummaryFieldSet]
    ),
  });

  const wsConnected = wsStatus === "connected";
  const wsRealtimeActive = wsEnabled && wsConnected;
  const shouldReducePolling = wsRealtimeActive;
  const shouldUseHttpFallback =
    !wsEnabled || wsStatus === "disconnected" || wsStatus === "error" || wsStatus === "connecting";
  const fallbackRefetchInterval =
    autoRefresh && isWsSummaryTab && shouldUseHttpFallback ? 5000 : false;
  const showsCountries =
    activeTab === "overview" ||
    (activeTab === "flow" && flowView === "regions");
  const hasWsCountries =
    wsRealtimeActive && !!wsSummary?.countryStats && showsCountries;

  const needsSummaryData =
    activeTab === "routing" ||
    activeTab === "devices" ||
    activeTab === "export";
  const needsCountries = showsCountries;

  // Stats Queries
  const summaryQuery = useQuery({
    queryKey: getSummaryQueryKey(activeBackendId, stableTimeRange),
    queryFn: () => api.getSummary(activeBackendId, stableTimeRange),
    enabled: !!activeBackendId && needsSummaryData && shouldUseHttpFallback,
    placeholderData: (previous, query) => keepPreviousByIdentity(previous, query, { backendId: activeBackendId ?? null }),
    refetchInterval: fallbackRefetchInterval,
    refetchIntervalInBackground: true,
  });

  const countriesQuery = useQuery({
    queryKey: getCountriesQueryKey(activeBackendId, 50, stableTimeRange),
    queryFn: () => api.getCountries(activeBackendId, 50, stableTimeRange),
    enabled: !!activeBackendId && needsCountries && !hasWsCountries && shouldUseHttpFallback,
    placeholderData: (previous, query) => keepPreviousByIdentity(previous, query, { backendId: activeBackendId ?? null }),
    refetchInterval: needsCountries ? fallbackRefetchInterval : false,
    refetchIntervalInBackground: true,
  });

  const data: StatsSummary | null =
    (wsEnabled && wsConnected && wsSummary) || summaryQuery.data || null;
  const countryData: CountryStats[] =
    (hasWsCountries ? wsSummary?.countryStats : countriesQuery.data) ?? [];

  // Errors
  const summaryError = useMemo(() => {
    if (!summaryQuery.error) return null;
    return summaryQuery.error instanceof Error
      ? summaryQuery.error.message
      : "Unknown error";
  }, [summaryQuery.error]);
  const effectiveSummaryError = wsEnabled && wsConnected ? null : summaryError;

  const countriesError = useMemo(() => {
    if (!countriesQuery.error) return null;
    return countriesQuery.error instanceof Error
      ? countriesQuery.error.message
      : "Unknown error";
  }, [countriesQuery.error]);
  const effectiveCountriesError = hasWsCountries ? null : countriesError;

  const queryError = effectiveSummaryError ?? effectiveCountriesError;
  const isSummaryTransitioning =
    needsSummaryData &&
    shouldUseHttpFallback &&
    (summaryQuery.isLoading || summaryQuery.isFetching);

  // Backend Status
  const backendStatus: BackendStatus = useMemo(() => {
    if (!activeBackend) {
      if (selectedBackends.some(backend => backend.listening && backend.health?.status !== "unhealthy")) return "healthy";
      return selectedBackends.length ? "unhealthy" : "unknown";
    }
    if (effectiveSummaryError) return "unhealthy";
    // Prefer the live health-check result when available
    if (activeBackend.health?.status === "unhealthy") return "unhealthy";
    if (activeBackend.health?.status === "healthy") return "healthy";
    // Fallback: infer from listening flag
    if (activeBackend.listening) return "healthy";
    return "unhealthy";
  }, [activeBackend, effectiveSummaryError, selectedBackends]);

  const backendStatusHint = useMemo(() => {
    if (effectiveSummaryError) return effectiveSummaryError;
    if (activeBackend && !activeBackend.listening)
      return dashboardT("backendUnavailableHint");
    return null;
  }, [effectiveSummaryError, activeBackend, dashboardT]);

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
          queryClient.invalidateQueries({ queryKey: ["backends"] }),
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
        : shouldReducePolling
          ? 30000
          : 5000;
    const interval = setInterval(() => {
      setAutoRefreshTick((tick) => (tick + 1) % 3600);
      setTimeRange(getPresetTimeRange(timePreset));
    }, intervalMs);
    return () => clearInterval(interval);
  }, [activeTab, routingView, autoRefresh, shouldReducePolling, timePreset]);

  // Restore the selected tab from the URL (legacy ids are mapped forward).
  // The URL is external state read once on mount; without this a bookmarked
  // ?tab= link would silently fall back to the overview tab.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const target = resolveSubView(
      resolveTab(params.get(TAB_QUERY_PARAM)),
      params.get(VIEW_QUERY_PARAM),
    );
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActiveTabState(target.tab);
    if (target.flow) setFlowView(target.flow);
    if (target.routing) setRoutingView(target.routing);
    if (target.gateway) setGatewayView(target.gateway);
    setBackendSelection(parseBackendSelection(params.get("backends")));
    setTabRestored(true);
  }, []);

  // Keep the URL in sync so tabs and sub-views stay shareable/bookmarkable.
  useEffect(() => {
    if (!tabRestored) return;
    const params = new URLSearchParams(buildTabQuery({
      tab: activeTab,
      flow: activeTab === "flow" ? flowView : undefined,
      routing: activeTab === "routing" ? routingView : undefined,
      gateway: activeTab === "gateway" ? gatewayView : undefined,
    }));
    if (backendSelection) params.set("backends", backendSelection === "all" ? backendSelection : backendSelection.join(","));
    const query = params.toString();
    if (window.location.search.replace(/^\?/, "") !== query) {
      window.history.replaceState(null, "", `${pathname}?${query}`);
    }
  }, [activeTab, flowView, routingView, gatewayView, backendSelection, tabRestored, pathname]);

  const navigateTo = useCallback((id: string) => {
    const target = resolveTab(id);
    setActiveTabState(target.tab);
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
      setAutoRefreshTick((tick) => (tick + 1) % 3600);
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    }, intervalMs);
    return () => clearInterval(interval);
  }, [autoRefresh, queryClient, wsRealtimeActive, timePreset]);

  return {
    // State
    activeTab,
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
    wsConnected,
    wsRealtimeActive,
    isLoading: isAuthLoading || summaryQuery.isLoading || (shouldFetch && backendsQuery.isPending && !backends.length),
    countriesLoading: needsCountries && countriesQuery.isLoading && !countryData.length,
    isTransitioning: (isSummaryTransitioning || isManualRefreshing) && !queryError,

    // Actions
    setActiveTab: navigateTo,
    navigateTo,
    setFlowView,
    setRoutingView,
    setGatewayView,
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

    // Theme
    theme,
    setTheme,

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
