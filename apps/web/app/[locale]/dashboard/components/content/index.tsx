"use client";

import { memo } from "react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { StatsCards } from "@/components/features/stats";
import { OverviewTab } from "@/components/overview";
import { TrafficFlowView } from "@/components/features/flow";
import { RoutingAnalysisView } from "@/components/features/routing";
import { GatewayStatusView } from "@/components/features/gateway";
import { DeviceView } from "@/components/features/devices";
import { ExportContent } from "@/components/features/export";
import { ComparisonContent } from "@/components/features/stats/comparison-content";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { InsightThreePanelSkeleton } from "@/components/ui/insight-skeleton";
import { api, DEVICE_LIST_MAX, type TimeRange } from "@/lib/api";
import { getDevicesQueryKey } from "@/lib/stats-query-keys";
import { keepPreviousByIdentity } from "@/lib/query-placeholder";
import { useStableTimeRange } from "@/lib/hooks/use-stable-time-range";
import { useTransferRate } from "@/lib/transfer-rate";
import type {
  BackendStatus,
  FlowView,
  GatewayView,
  RoutingView,
  TabId,
  TimePreset,
} from "@/lib/types/dashboard";
import type {
  StatsSummary,
  CountryStats,
  DeviceStats,
} from "@neko-master/shared";

interface ContentProps {
  activeTab: TabId;
  data: StatsSummary | null;
  countryData: CountryStats[];
  error: string | null;
  timeRange: TimeRange;
  timePreset: TimePreset;
  autoRefresh: boolean;
  activeBackendId?: number;
  activeBackendName: string;
  backendStatus: BackendStatus;
  onNavigate?: (tab: string) => void;
  onTimeRangeChange?: (range: TimeRange, preset: TimePreset) => void;
  isLoading?: boolean;
  isTransitioning?: boolean;
  flowView: FlowView;
  onFlowViewChange: (view: FlowView) => void;
  routingView: RoutingView;
  onRoutingViewChange: (view: RoutingView) => void;
  gatewayView: GatewayView;
  onGatewayViewChange: (view: GatewayView) => void;
}

// Overview Content Component
const OverviewContent = memo(function OverviewContent({
  data,
  countryData,
  error,
  timeRange,
  timePreset,
  autoRefresh,
  activeBackendId,
  onNavigate,
  backendStatus,
  isLoading,
}: {
  data: StatsSummary | null;
  countryData: CountryStats[];
  error: string | null;
  timeRange: TimeRange;
  timePreset: TimePreset;
  autoRefresh: boolean;
  activeBackendId?: number;
  onNavigate?: (tab: string) => void;
  backendStatus: BackendStatus;
  isLoading?: boolean;
}) {
  // Live rate only makes sense while the window ends at "now" (issue #93);
  // every preset except "custom" does.
  const stableRange = useStableTimeRange(timeRange, { roundToMinute: true });
  const isLiveWindow = autoRefresh && timePreset !== "custom";
  const rate = useTransferRate(data?.totalDownload, data?.totalUpload, {
    windowKey: `${stableRange?.start ?? ""}|${stableRange?.end ?? ""}`,
    sourceKey: String(activeBackendId ?? ""),
    enabled: isLiveWindow && !!activeBackendId,
  });

  return (
    <div className="space-y-6">
      <StatsCards
        data={data}
        error={error}
        backendStatus={backendStatus}
        isLoading={isLoading}
        rate={isLiveWindow ? rate : undefined}
      />
      <OverviewTab
        domains={data?.topDomains || []}
        proxies={data?.proxyStats || []}
        countries={countryData}
        timeRange={timeRange}
        timePreset={timePreset}
        autoRefresh={autoRefresh}
        activeBackendId={activeBackendId}
        onNavigate={onNavigate}
        backendStatus={backendStatus}
        isLoading={isLoading}
      />
    </div>
  );
});

// Devices Content Component
const DevicesContent = memo(function DevicesContent({
  activeBackendId,
  activeBackendName,
  timeRange,
  backendStatus,
  autoRefresh,
}: {
  activeBackendId?: number;
  activeBackendName: string;
  timeRange: TimeRange;
  backendStatus: BackendStatus;
  autoRefresh: boolean;
}) {
  const stableTimeRange = useStableTimeRange(timeRange, { roundToMinute: true });
  const t = useTranslations("devices");

  const devicesQuery = useQuery({
    queryKey: getDevicesQueryKey(activeBackendId, DEVICE_LIST_MAX, stableTimeRange),
    queryFn: () => api.getDevices(activeBackendId, DEVICE_LIST_MAX, stableTimeRange),
    enabled: !!activeBackendId,
    placeholderData: (previous, query) => keepPreviousByIdentity(previous, query, { backendId: activeBackendId ?? null }),
    refetchInterval: autoRefresh ? 5000 : false,
  });

  const deviceStats: DeviceStats[] = devicesQuery.data ?? [];
  const loading = devicesQuery.isLoading && !devicesQuery.data;

  if (devicesQuery.isError) {
    return <Card><CardContent className="flex items-center justify-between gap-3 p-5" role="alert"><p className="text-sm text-destructive">{t("trafficError")}</p><Button variant="outline" onClick={() => void devicesQuery.refetch()}>{t("retry")}</Button></CardContent></Card>;
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="p-5 sm:p-6">
          <InsightThreePanelSkeleton />
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <DeviceView
        key={activeBackendId}
        data={deviceStats}
        activeBackendId={activeBackendId}
        backendName={activeBackendName}
        exportTimeRange={stableTimeRange}
        timeRange={timeRange}
        backendStatus={backendStatus}
        autoRefresh={autoRefresh}
      />
    </div>
  );
});

export function Content({
  activeTab,
  data,
  countryData,
  error,
  timeRange,
  timePreset,
  autoRefresh,
  activeBackendId,
  activeBackendName,
  backendStatus,
  onNavigate,
  onTimeRangeChange,
  flowView,
  onFlowViewChange,
  routingView,
  onRoutingViewChange,
  gatewayView,
  onGatewayViewChange,
}: ContentProps) {
  const renderContent = () => {
    switch (activeTab) {
      case "overview":
        return (
          <OverviewContent
            data={data}
            countryData={countryData}
            error={error}
            timeRange={timeRange}
            timePreset={timePreset}
            autoRefresh={autoRefresh}
            activeBackendId={activeBackendId}
            onNavigate={onNavigate}
            backendStatus={backendStatus}
          />
        );
      case "comparison":
        return <ComparisonContent key={activeBackendId} activeBackendId={activeBackendId} timeRange={timeRange} autoRefresh={autoRefresh} />;
      case "flow":
        return (
          <TrafficFlowView
            view={flowView}
            onViewChange={onFlowViewChange}
            countryData={countryData}
            activeBackendId={activeBackendId}
            timeRange={timeRange}
            autoRefresh={autoRefresh}
          />
        );
      case "devices":
        return (
          <DevicesContent
            activeBackendId={activeBackendId}
            activeBackendName={activeBackendName}
            timeRange={timeRange}
            backendStatus={backendStatus}
            autoRefresh={autoRefresh}
          />
        );
      case "routing":
        return (
          <RoutingAnalysisView
            view={routingView}
            onViewChange={onRoutingViewChange}
            proxyStats={data?.proxyStats}
            activeBackendId={activeBackendId}
            timeRange={timeRange}
            backendStatus={backendStatus}
            autoRefresh={autoRefresh}
          />
        );
      case "gateway":
        return (
          <GatewayStatusView
            view={gatewayView}
            onViewChange={onGatewayViewChange}
            timeRange={timeRange}
            activeBackendId={activeBackendId}
            autoRefresh={autoRefresh}
          />
        );
      case "export":
        return (
          <ExportContent
            timeRange={timeRange}
            onTimeRangeChange={onTimeRangeChange ?? (() => {})}
            activeBackendId={activeBackendId}
            activeBackendName={activeBackendName}
            backendStatus={backendStatus}
          />
        );
      default:
        return (
          <OverviewContent
            data={data}
            countryData={countryData}
            error={error}
            timeRange={timeRange}
            timePreset={timePreset}
            autoRefresh={autoRefresh}
            activeBackendId={activeBackendId}
            onNavigate={onNavigate}
            backendStatus={backendStatus}
          />
        );
    }
  };

  return (
    <div>
      {renderContent()}
    </div>
  );
}
