"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { DashboardRange, EgressSource } from "@neko-master/shared";
import { ArrowRightLeft } from "lucide-react";
import { api } from "@/lib/api";
import { useDashboardViewport } from "@/lib/hooks/use-dashboard-viewport";
import { trafficBytes } from "@/lib/investigation";
import { dashboardStatsKeys } from "@/lib/stats-query-keys";
import { formatBytes } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TrafficWindow } from "./traffic-window";

const groups = ["direct", "proxy", "other", "unknown", "blocked"] as const;
const fills = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-destructive"];

function GatewayEgress({ backendId, timeRange, source, interval }: {
  backendId: number; timeRange: DashboardRange; source: EgressSource; interval: number | false;
}) {
  const t = useTranslations("trafficWindow");
  const query = useQuery({
    queryKey: dashboardStatsKeys.egress(backendId, timeRange, source),
    queryFn: ({ signal }) => api.getEgressBreakdown(backendId, timeRange, source, signal),
    refetchInterval: interval, staleTime: 15_000, retry: false,
  });
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="text-sm font-medium">{t("gateway", { id: backendId })}</h3>
      <TrafficWindow query={query}>{data => {
        const total = groups.reduce((sum, key) => sum + trafficBytes(data[key]), 0);
        return <>
          <div className="flex items-center justify-between gap-2">
            <strong className="text-xl tabular-nums">{formatBytes(total)}</strong>
            <span className="text-xs text-muted-foreground">{t("blockedCount", { count: data.blockedCount })}</span>
          </div>
          <div aria-hidden className="flex h-2.5 overflow-hidden rounded-full bg-muted">
            {groups.map((key, i) => <div key={key} className={fills[i]} style={{ width: (total ? 100 * trafficBytes(data[key]) / total : 0) + "%" }} />)}
          </div>
          <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-2 text-sm tabular-nums">
            {groups.map((key, i) => (
              <div key={key} className="contents">
                <span className="flex items-center gap-2"><span className={`size-2 rounded-full ${fills[i]}`} />{t(key)}</span>
                <span className="text-right">{formatBytes(trafficBytes(data[key]))}</span>
                <span className="text-right text-muted-foreground">{total ? (100 * trafficBytes(data[key]) / total).toFixed(1) + "%" : "—"}</span>
              </div>
            ))}
          </div>
        </>;
      }}</TrafficWindow>
    </section>
  );
}

export function EgressBreakdown({ backendIds, timeRange, autoRefresh }: {
  backendIds: number[]; timeRange: DashboardRange; autoRefresh: boolean;
}) {
  const t = useTranslations("trafficWindow");
  const [source, setSource] = useState<EgressSource>("connection");
  const { ref, interval } = useDashboardViewport(autoRefresh);
  return (
    <Card ref={ref}>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base"><ArrowRightLeft className="size-4 text-primary" />{t("egress")}</CardTitle>
        <div className="inline-flex rounded-lg bg-muted p-0.5">
          {(["connection", "outbound"] as const).map(value =>
            <Button key={value} size="sm" variant={source === value ? "outline" : "ghost"} aria-pressed={source === value} onClick={() => setSource(value)}>
              {t(value)}
            </Button>)}
        </div>
      </CardHeader>
      <CardContent className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-6">
        {!backendIds.length && <p className="text-sm text-muted-foreground">{t("selectGateway")}</p>}
        {backendIds.map(id => <GatewayEgress key={id} backendId={id} timeRange={timeRange} interval={interval} source={source} />)}
      </CardContent>
    </Card>
  );
}
