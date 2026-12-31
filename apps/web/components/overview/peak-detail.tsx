"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import type { DashboardDirection, DashboardRange } from "@neko-master/shared";
import { api, fetchGatewayLogs } from "@/lib/api";
import { previousLocalDay, rangeLabel } from "@/lib/investigation";
import { dashboardStatsKeys, gatewayLogKeys } from "@/lib/stats-query-keys";
import { formatBytes } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PathEvidence, TrafficWindow } from "./traffic-window";

interface PeakDetailProps {
  backendIds: number[];
  timeRange: DashboardRange;
  direction: DashboardDirection;
  onClose: () => void;
}

function PeakLogs({ backendId, range }: { backendId: number; range: DashboardRange }) {
  const t = useTranslations("trafficWindow");
  const inclusive = { ...range, end: new Date(Date.parse(range.end) - 1).toISOString() };
  const logs = useQuery({
    queryKey: gatewayLogKeys.list(backendId, inclusive, {}, 1, 0),
    queryFn: () => fetchGatewayLogs({ backendId, ...inclusive, limit: 1, offset: 0 }),
    retry: false, staleTime: 60_000,
  });
  if (logs.isError) return <Button size="sm" variant="outline" onClick={() => void logs.refetch()}>{t("retryLogs")}</Button>;
  if (!logs.data) return <div className="h-6 animate-pulse rounded bg-muted" aria-busy />;
  return (
    <p className="text-xs text-muted-foreground">
      {t("logs", { count: logs.data.total })} {logs.data.summary.byKind.slice(0, 3).map(item => `${item.kind} × ${item.count}`).join(" · ")}
    </p>
  );
}

function GatewayPeak({ backendId, timeRange, direction }: Omit<PeakDetailProps, "onClose" | "backendIds"> & { backendId: number }) {
  const t = useTranslations("trafficWindow");
  const locale = useLocale();
  const baseline = previousLocalDay(timeRange);
  const query = useQuery({
    queryKey: dashboardStatsKeys.peak(backendId, timeRange, direction, baseline),
    queryFn: ({ signal }) => api.getPeakAttribution(backendId, timeRange, direction, baseline, signal),
    retry: false, staleTime: 60_000,
  });
  return (
    <section className="min-w-0 space-y-3 border-t pt-4">
      <h3 className="font-medium">{t("gateway", { id: backendId })}</h3>
      <TrafficWindow query={query}>{data => (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <strong className="text-xl tabular-nums">{formatBytes(data.totals[direction])}</strong>
            <span className="text-sm">{t("growth")} {data.growth === null ? t("unavailable") : formatBytes(data.growth)}</span>
          </div>
          {data.baseline && <p className="text-xs text-muted-foreground">{t("baseline")} {rangeLabel(data.baseline, locale)}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            {(["leaders", "growthLeaders"] as const).map(key => (
              <div key={key} className="min-w-0 space-y-2 text-sm">
                <h4 className="font-medium">{t(key)}</h4>
                {!data[key].length && <p className="text-muted-foreground">{t("unavailable")}</p>}
                {data[key].map(row => (
                  <div key={row.sourceIP} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{row.displayName || row.sourceIP || t("unknown")}</span>
                    <span className="shrink-0 tabular-nums">
                      {key === "leaders" ? `${formatBytes(row[direction])} · ${(row.share * 100).toFixed(1)}%` : formatBytes(row.growth!)}
                    </span>
                  </div>
                ))}
                {(key === "leaders" || data.residualGrowth !== null) &&
                  <p className="flex justify-between gap-2 text-muted-foreground">
                    {t(key === "leaders" ? "other" : "unallocated")}
                    <span>{formatBytes(key === "leaders" ? data.residual[direction] : data.residualGrowth!)}</span>
                  </p>}
              </div>
            ))}
          </div>
          <PathEvidence rows={data.byPath} />
        </>
      )}</TrafficWindow>
      <PeakLogs backendId={backendId} range={timeRange} />
    </section>
  );
}

export function PeakDetail({ backendIds, timeRange, direction, onClose }: PeakDetailProps) {
  const t = useTranslations("trafficWindow");
  const locale = useLocale();
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[85dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("peak", { direction: t(direction) })}</DialogTitle>
          <DialogDescription>{rangeLabel(timeRange, locale)} · {t("peakHint")}</DialogDescription>
        </DialogHeader>
        {!backendIds.length && <p>{t("selectGateway")}</p>}
        {backendIds.map(id => <GatewayPeak key={id} backendId={id} timeRange={timeRange} direction={direction} />)}
      </DialogContent>
    </Dialog>
  );
}
