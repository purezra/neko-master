"use client";

import { useQueries } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { StatsCards } from "@/components/features/stats";
import { TrafficTrendChart } from "@/components/features/stats/charts/trend-chart";
import { HourlyPolicyGroupsChart } from "@/components/features/stats/charts/hourly-policy-groups-chart";
import { AirportUsageSummary } from "@/components/overview/airport-usage-summary";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, type Backend, type TimeRange } from "@/lib/api";
import { mergeTrafficTrends, sumTraffic, type TrafficTotals } from "@/lib/combined-traffic";
import { useStableTimeRange } from "@/lib/hooks/use-stable-time-range";
import { getCombinedViewQueryKey } from "@/lib/stats-query-keys";
import { formatBytes } from "@/lib/utils";
import type { FlowView, RoutingView, TabId, TimePreset } from "@/lib/types/dashboard";
import type { TrafficTrendPoint } from "@neko-master/shared";

const LIST_LIMIT = 25;
type Dimension = "overview" | "devices" | FlowView | RoutingView;
type TrafficRow = TrafficTotals & { key: string; label: string };
type SourceTraffic = { rows: TrafficRow[]; trend?: TrafficTrendPoint[] };

async function readSource(backendId: number, dimension: Dimension, range: TimeRange, minutes: number, bucket: number): Promise<SourceTraffic> {
  switch (dimension) {
    case "overview": {
      const [totals, trend] = await Promise.all([
        api.getGlance(backendId, range),
        api.getTrafficTrendAggregated(backendId, minutes, bucket, range,
          bucket === 1440 ? -new Date(range.start).getTimezoneOffset() : undefined),
      ]);
      return { rows: [{ ...totals, key: "total", label: "" }], trend };
    }
    case "domains": {
      const { data } = await api.getDomains(backendId, { ...range, limit: LIST_LIMIT, sortBy: "totalTraffic" });
      return { rows: data.map(row => ({ ...row, key: row.domain, label: row.domain })) };
    }
    case "ip": {
      const { data } = await api.getIPs(backendId, { ...range, limit: LIST_LIMIT, sortBy: "totalTraffic" });
      return { rows: data.map(row => ({ ...row, key: row.ip, label: row.ip })) };
    }
    case "regions": {
      const data = await api.getCountries(backendId, LIST_LIMIT, range);
      return { rows: data.map(row => ({ ...row, key: row.country, label: row.countryName || row.country })) };
    }
    case "devices": {
      const data = await api.getDevices(backendId, LIST_LIMIT, range);
      return { rows: data.map(row => ({
        ...row,
        key: row.sourceIP,
        label: row.displayName ? `${row.displayName} · ${row.sourceIP}` : row.sourceIP,
      })) };
    }
    case "rules": {
      const data = await api.getRules(backendId, LIST_LIMIT, range);
      return { rows: data.map(row => ({ ...row, key: JSON.stringify([row.rule, row.finalProxy]), label: row.rule })) };
    }
    case "proxies": {
      const data = await api.getProxies(backendId, LIST_LIMIT, range);
      return { rows: data.map(row => ({ ...row, key: row.chain, label: row.chain })) };
    }
  }
}

export function CombinedTrafficView({
  backends, tab, flow, routing, onFlowChange, onRoutingChange, onSelectBackend, timeRange, timePreset, autoRefresh,
}: {
  backends: Backend[];
  tab: Extract<TabId, "overview" | "flow" | "routing" | "devices">;
  flow: FlowView;
  routing: RoutingView;
  onFlowChange: (view: FlowView) => void;
  onRoutingChange: (view: RoutingView) => void;
  onSelectBackend: (id: number) => void;
  timeRange: TimeRange;
  timePreset: TimePreset;
  autoRefresh: boolean;
}) {
  const t = useTranslations("backend");
  const statsT = useTranslations("stats");
  const navT = useTranslations("nav");
  const flowT = useTranslations("tabs.flow");
  const routingT = useTranslations("tabs.routing");
  const locale = useLocale();
  const dimension = tab === "flow" ? flow : tab === "routing" ? routing : tab;
  const overview = dimension === "overview";
  const range = useStableTimeRange(timeRange, { roundToMinute: timePreset !== "custom" }) ?? timeRange;
  const minutes = Math.max(1, Math.ceil((Date.parse(range.end) - Date.parse(range.start)) / 60_000));
  const bucket = minutes > 4320 ? 1440 : minutes > 180 ? 15 : 1;
  const queries = useQueries({
    queries: backends.map(backend => ({
      queryKey: getCombinedViewQueryKey(backend.id, dimension, range),
      queryFn: () => readSource(backend.id, dimension, range, minutes, bucket),
      refetchInterval: autoRefresh ? (overview ? 5000 : 15000) : false as const,
    })),
  });
  const waiting = queries.some(query => query.isPending);
  const failed = backends.filter((_, index) => queries[index].isError);
  const rows = backends.flatMap((backend, index) => (
    queries[index].data?.rows.map(row => ({ ...row, backend })) ?? []
  )).sort((a, b) => (b.totalDownload + b.totalUpload) - (a.totalDownload + a.totalUpload));
  const totals = overview && rows.length ? sumTraffic(rows) : null;
  const trend = overview ? mergeTrafficTrends(queries.map(query => query.data?.trend ?? [])) : [];
  const title = tab === "flow" ? flowT(flow) : tab === "routing" ? routingT(routing) : tab === "devices" ? navT("devices") : t("backendBreakdown");

  return (
    <div className="space-y-4">
      {failed.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 p-3 text-sm">
          <span>{t("combinedReadError", { names: failed.map(backend => backend.name).join("、") })}</span>
          <Button size="sm" variant="outline" onClick={() => queries.filter(query => query.isError).forEach(query => void query.refetch())}>
            {t("retryCombined")}
          </Button>
        </div>
      )}
      {overview && (
        <>
          {(waiting || totals) && <StatsCards data={totals} isLoading={waiting} showDimensions={false} />}
          {(waiting || totals) && (
            <TrafficTrendChart
              data={trend}
              isLoading={waiting}
              bucketMinutes={bucket}
              granularity={bucket === 1440 ? "day" : "minute"}
              rangeEnd={range.end}
              emptyHint={t("combinedNoData")}
            />
          )}
          {backends.some(backend => backend.type === "honk") && (
            <AirportUsageSummary
              backendIds={backends.filter(backend => backend.type === "honk").map(backend => backend.id)}
              timeRange={range}
              autoRefresh={autoRefresh}
            />
          )}
          <HourlyPolicyGroupsChart
            backendIds={backends.map(backend => backend.id)}
            autoRefresh={autoRefresh}
          />
        </>
      )}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div className="space-y-1">
            <CardTitle>{title}</CardTitle>
            <p className="text-sm text-muted-foreground">
              {overview ? t("combinedCoverage") : t("combinedRowsHint", { limit: LIST_LIMIT })}
            </p>
          </div>
          {tab === "flow" && (
            <Tabs value={flow} onValueChange={view => onFlowChange(view as FlowView)}>
              <TabsList>
                <TabsTrigger value="domains">{flowT("domains")}</TabsTrigger>
                <TabsTrigger value="ip">{flowT("ip")}</TabsTrigger>
                <TabsTrigger value="regions">{flowT("regions")}</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {tab === "routing" && (
            <Tabs value={routing} onValueChange={view => onRoutingChange(view as RoutingView)}>
              <TabsList>
                <TabsTrigger value="rules">{routingT("rules")}</TabsTrigger>
                <TabsTrigger value="proxies">{routingT("proxies")}</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
        </CardHeader>
        <CardContent>
          {waiting ? (
            <div aria-busy="true" className="h-24 animate-pulse rounded-md bg-muted" />
          ) : rows.length ? (
            <Table aria-label={title}>
              <TableHeader>
                <TableRow>
                  {!overview && <TableHead>{title}</TableHead>}
                  <TableHead>{t("backendSource")}</TableHead>
                  <TableHead className="text-right">{statsT("totalDownload")}</TableHead>
                  <TableHead className="text-right">{statsT("totalUpload")}</TableHead>
                  <TableHead className="text-right">{statsT("total")}</TableHead>
                  <TableHead className="text-right">{statsT("totalConnections")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(row => (
                  <TableRow key={`${row.backend.id}:${row.key}`}>
                    {!overview && <TableCell className="max-w-64 truncate" title={row.label}>{row.label || "—"}</TableCell>}
                    <TableCell>
                      <Button size="sm" variant="link" className="h-auto p-0"
                        aria-label={t("viewOnlyBackend", { name: row.backend.name })}
                        onClick={() => onSelectBackend(row.backend.id)}>
                        {row.backend.name}
                      </Button>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatBytes(row.totalDownload)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatBytes(row.totalUpload)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatBytes(row.totalDownload + row.totalUpload)}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.totalConnections.toLocaleString(locale)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : failed.length < backends.length ? (
            <p className="py-4 text-sm text-muted-foreground">{t("combinedNoData")}</p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
