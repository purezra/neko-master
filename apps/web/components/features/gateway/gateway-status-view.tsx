"use client";

import { useTranslations } from "next-intl";
import { ConnectionDiagnostics } from "@/components/features/diagnostics/connection-diagnostics";
import { MultiBackendDiagnostics } from "@/components/features/diagnostics/multi-backend-diagnostics";
import { HealthContent } from "@/components/features/health";
import { QualityView } from "./quality-view";
import { EventTimeline } from "./event-timeline";
import { SystemOverview } from "./system-overview";
import { ErrorLogPanel } from "./error-log-panel";
import type { Backend, TimeRange } from "@/lib/api";
import type { GatewayView } from "@/lib/types/dashboard";

interface GatewayStatusViewProps {
  view: GatewayView;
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
  timeRange,
  activeBackendId,
  selectedBackends,
  autoRefresh,
}: GatewayStatusViewProps) {
  const t = useTranslations("tabs.gateway");
  const props = { backendId: activeBackendId, timeRange, autoRefresh };
  if (view === "quality") return <QualityView key={activeBackendId} {...props} />;
  if (view === "events") return <EventTimeline key={activeBackendId} {...props} />;
  if (view === "system") return <SystemOverview key={activeBackendId} {...props} />;
  const multi = (selectedBackends?.length ?? 0) > 1;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {view === "health" ? t("healthScope")
          : view === "errors" ? t("errorsScope")
          : multi ? t("diagnosticsAllScope") : t("diagnosticsScope")}
      </p>
      {view === "health" && <HealthContent timeRange={timeRange} autoRefresh={autoRefresh} />}
      {view === "diagnostics" && (
        multi && selectedBackends
          ? <MultiBackendDiagnostics backends={selectedBackends} autoRefresh={autoRefresh} />
          : <ConnectionDiagnostics
            key={activeBackendId}
            backendId={activeBackendId}
            autoRefresh={autoRefresh}
          />
      )}
      {view === "errors" && (
        <ErrorLogPanel
          // Identity must stay stable across auto-refreshes: the rolling window
          // changes every few seconds, and remounting would wipe the user's
          // filters, page size and expanded rows.
          key={activeBackendId ?? "none"}
          timeRange={timeRange}
          backendId={activeBackendId}
        />
      )}
    </div>
  );
}
