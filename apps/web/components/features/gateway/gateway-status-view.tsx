"use client";

import { useTranslations } from "next-intl";
import { ShieldCheck } from "lucide-react";
import { ConnectionDiagnostics } from "@/components/features/diagnostics/connection-diagnostics";
import { MultiBackendDiagnostics } from "@/components/features/diagnostics/multi-backend-diagnostics";
import { HealthContent } from "@/components/features/health";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ErrorLogPanel } from "./error-log-panel";
import type { Backend, TimeRange } from "@/lib/api";
import type { GatewayView } from "@/lib/types/dashboard";

interface GatewayStatusViewProps {
  view: GatewayView;
  onViewChange: (view: GatewayView) => void;
  timeRange: TimeRange;
  activeBackendId?: number;
  selectedBackends?: Backend[];
  autoRefresh: boolean;
}

/**
 * Merged "gateway" tab: health (cross-backend), connection diagnostics and the
 * error-log page (current backend). The scope differs per sub-page, so the
 * scope note is surfaced next to the title instead of being assumed.
 */
export function GatewayStatusView({
  view,
  onViewChange,
  timeRange,
  activeBackendId,
  selectedBackends,
  autoRefresh,
}: GatewayStatusViewProps) {
  const t = useTranslations("tabs.gateway");
  const multi = (selectedBackends?.length ?? 0) > 1;

  return (
    <Tabs
      value={view}
      onValueChange={(value) => onViewChange(value as GatewayView)}
      className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex flex-wrap items-baseline gap-2 text-lg font-semibold">
            <ShieldCheck className="h-5 w-5 self-center" />
            {t("title")}
            <span className="text-xs font-normal text-muted-foreground">
              {view === "health"
                ? t("healthScope")
                : view === "errors"
                  ? t("errorsScope")
                  : multi
                    ? t("diagnosticsAllScope")
                    : t("diagnosticsScope")}
            </span>
          </h2>
          <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">
            {t("description")}
          </p>
        </div>
        <TabsList className="glass">
          <TabsTrigger value="health">{t("health")}</TabsTrigger>
          <TabsTrigger value="diagnostics">{t("diagnostics")}</TabsTrigger>
          <TabsTrigger value="errors">{t("errors")}</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="health">
        <HealthContent timeRange={timeRange} />
      </TabsContent>

      <TabsContent value="diagnostics">
        {multi && selectedBackends
          ? <MultiBackendDiagnostics backends={selectedBackends} autoRefresh={autoRefresh} />
          : <ConnectionDiagnostics
            key={activeBackendId}
            backendId={activeBackendId}
            autoRefresh={autoRefresh}
          />}
      </TabsContent>

      <TabsContent value="errors">
        <ErrorLogPanel
          // Identity must stay stable across auto-refreshes: the rolling window
          // changes every few seconds, and remounting would wipe the user's
          // filters, page size and expanded rows.
          key={activeBackendId ?? "none"}
          timeRange={timeRange}
          backendId={activeBackendId}
        />
      </TabsContent>
    </Tabs>
  );
}
