"use client";

import { useTranslations } from "next-intl";
import { InteractiveProxyStats } from "@/components/features/proxies";
import { InteractiveRuleStats } from "@/components/features/rules";
import type { TimeRange } from "@/lib/api";
import type { BackendStatus, RoutingView } from "@/lib/types/dashboard";
import type { ProxyStats } from "@neko-master/shared";

interface RoutingAnalysisViewProps {
  view: RoutingView;
  proxyStats?: ProxyStats[];
  activeBackendId?: number;
  timeRange: TimeRange;
  backendStatus: BackendStatus;
  autoRefresh: boolean;
}

/**
 * Merged "routing" tab. Rules and proxies are different dimensions (top-level
 * policy group vs. full proxy.chain) — they keep their own queries and totals
 * and are never summed together; only the shell and range control are shared.
 */
export function RoutingAnalysisView({
  view,
  proxyStats,
  activeBackendId,
  timeRange,
  backendStatus,
  autoRefresh,
}: RoutingAnalysisViewProps) {
  const t = useTranslations("tabs.routing");

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {view === "rules" ? t("rulesHint") : t("proxiesHint")}
      </p>

      {view === "rules" ? (
        <InteractiveRuleStats
          activeBackendId={activeBackendId}
          timeRange={timeRange}
          backendStatus={backendStatus}
          autoRefresh={autoRefresh}
        />
      ) : (
        <InteractiveProxyStats
          data={proxyStats}
          activeBackendId={activeBackendId}
          timeRange={timeRange}
          backendStatus={backendStatus}
          autoRefresh={autoRefresh}
        />
      )}
    </div>
  );
}
