"use client";

import { useTranslations } from "next-intl";
import { Route } from "lucide-react";
import { InteractiveProxyStats } from "@/components/features/proxies";
import { InteractiveRuleStats } from "@/components/features/rules";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { TimeRange } from "@/lib/api";
import type { BackendStatus, RoutingView } from "@/lib/types/dashboard";
import type { ProxyStats } from "@neko-master/shared";

interface RoutingAnalysisViewProps {
  view: RoutingView;
  onViewChange: (view: RoutingView) => void;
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
  onViewChange,
  proxyStats,
  activeBackendId,
  timeRange,
  backendStatus,
  autoRefresh,
}: RoutingAnalysisViewProps) {
  const t = useTranslations("tabs.routing");

  return (
    <Tabs
      value={view}
      onValueChange={(value) => onViewChange(value as RoutingView)}
      className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Route className="h-5 w-5" />
            {t("title")}
          </h2>
          <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">
            {t("description")}
          </p>
        </div>
        <TabsList className="glass">
          <TabsTrigger value="rules">{t("rules")}</TabsTrigger>
          <TabsTrigger value="proxies">{t("proxies")}</TabsTrigger>
        </TabsList>
      </div>

      <p className="text-xs text-muted-foreground">
        {view === "rules" ? t("rulesHint") : t("proxiesHint")}
      </p>

      <TabsContent value="rules">
        <InteractiveRuleStats
          activeBackendId={activeBackendId}
          timeRange={timeRange}
          backendStatus={backendStatus}
          autoRefresh={autoRefresh}
        />
      </TabsContent>

      <TabsContent value="proxies">
        <InteractiveProxyStats
          data={proxyStats}
          activeBackendId={activeBackendId}
          timeRange={timeRange}
          backendStatus={backendStatus}
          autoRefresh={autoRefresh}
        />
      </TabsContent>
    </Tabs>
  );
}
