"use client";

import { useContext, useState } from "react";
import { PeriodBoundaryContext } from "@/components/overview/dashboard-overview";
import { useQueries } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { StatsCards } from "@/components/features/stats";
import { TrafficTrendChart } from "@/components/features/stats/charts/trend-chart";
import { HourlyPolicyGroupsChart } from "@/components/features/stats/charts/hourly-policy-groups-chart";
import { AirportUsageSummary } from "@/components/overview/airport-usage-summary";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, type Backend, type TimeRange } from "@/lib/api";
import { mergeTrafficTrends, sumTraffic, type TrafficTotals } from "@/lib/combined-traffic";
import { useStableTimeRange } from "@/lib/hooks/use-stable-time-range";
import { getCombinedViewQueryKey } from "@/lib/stats-query-keys";
import { formatBytes } from "@/lib/utils";
import type { FlowView, RoutingView, TabId, TimePreset } from "@/lib/types/dashboard";
import type { TrafficTrendPoint } from "@neko-master/shared";

const LIST_LIMIT = 25;
type Dimension = "overview" | "devices" | Exclude<FlowView, "services"> | RoutingView;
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
  backends, tab, flow, routing, onSelectBackend, timeRange, timePreset, autoRefresh,
}: {
  backends: Backend[];
  tab: Extract<TabId, "overview" | "flow" | "routing" | "devices">;
  flow: Exclude<FlowView, "services">;
  routing: RoutingView;
  onSelectBackend: (id: number) => void;
  timeRange: TimeRange;
  timePreset: TimePreset;
  autoRefresh: boolean;
}) {
  const t = useTranslations("backend");
  const o = useTranslations("observations");
  const periodIds = useContext(PeriodBoundaryContext);
  const [compare, setCompare] = useState(false);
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
  const waiting = queries.some(query => query.isPending) || (overview && periodIds === undefined);
  const failed = backends.filter((_, index) => queries[index].isError);
  const rows = backends.flatMap((backend, index) => (
    queries[index].isError ? [] : queries[index].data?.rows.map(row => ({ ...row, backend })) ?? []
  )).sort((a, b) => (b.totalDownload + b.totalUpload) - (a.totalDownload + a.totalUpload));
  const boundary = backends.filter(b => periodIds?.includes(b.id));
  const included = rows.filter(row => periodIds?.includes(row.backend.id));
  const totals = overview && included.length && included.length === boundary.length ? sumTraffic(included) : null;
  // A rolling window changes query keys every minute. Keep only the previous
  // chart identities while loading so an open peak or interval survives.
  // Never reuse the previous readings or merge an unverified set of gateways.
  const selection = backends.map(b => b.id).join();
  const merged = compare || !totals ? null : boundary.map(b => b.id);
  const [settled, setSettled] = useState<{ selection: string; merged: number[] | null }>();
  if (overview && !waiting && (settled?.selection !== selection || settled.merged?.join() !== merged?.join())) {
    setSettled({ selection, merged });
  }
  const chartIds = waiting ? (settled?.selection === selection ? settled.merged : undefined) : merged;
  const separate = chartIds === null;
  const groups = chartIds === undefined ? [] : chartIds === null
    ? backends.map(b => [b]) : [backends.filter(b => chartIds.includes(b.id))];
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
          {!waiting && totals && <Button variant="outline" size="sm" aria-pressed={compare} onClick={() => setCompare(!compare)}>
            {compare ? o("combined") : o("compare")}
          </Button>}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,25rem),1fr))] gap-4">
            {groups.map(group => {
              const ids = group.map(b => b.id);
              const series = queries.flatMap((q, i) => ids.includes(backends[i].id) && !q.isError ? [q.data?.trend ?? []] : []);
              return <div key={ids.join()} className="flex min-w-0 flex-col gap-2">
                <h3 className="truncate text-sm font-medium">{group.map(b => b.name).join(" + ")}</h3>
                <TrafficTrendChart
                  data={waiting ? [] : series.length === 1 ? series[0] : mergeTrafficTrends(series)}
                  backendIds={ids}
                  isLoading={waiting}
                  bucketMinutes={bucket}
                  granularity={bucket === 1440 ? "day" : "minute"}
                  rangeStart={range.start}
                  rangeEnd={range.end}
                  emptyHint={t("combinedNoData")}
                />
              </div>;
            })}
          </div>
          {!waiting && groups.map(group => <div key={group.map(b => b.id).join()} className="space-y-2">
            {separate && <h3 className="text-sm font-medium">{group[0].name}</h3>}
            {group.some(b => b.type === "honk") && <AirportUsageSummary
              backendIds={group.filter(b => b.type === "honk").map(b => b.id)} timeRange={range} autoRefresh={autoRefresh}
            />}
            <HourlyPolicyGroupsChart backendIds={group.map(b => b.id)} timeRange={range} autoRefresh={autoRefresh} />
          </div>)}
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
        </CardHeader>
        <CardContent>
          {waiting ? (
            <div aria-busy="true" className="h-24 animate-pulse rounded-md bg-muted" />
          ) : rows.length ? (
            <Table className="record-table backend-records" aria-label={title}>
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
                    {!overview && <TableCell data-label={title} className="max-w-64 truncate" title={row.label}>{row.label || "—"}</TableCell>}
                    <TableCell data-label={t("backendSource")}>
                      <Button size="sm" variant="link" className="h-auto max-w-full whitespace-normal p-0 text-left [overflow-wrap:anywhere]"
                        aria-label={t("viewOnlyBackend", { name: row.backend.name })}
                        onClick={() => onSelectBackend(row.backend.id)}>
                        {row.backend.name}
                      </Button>
                    </TableCell>
                    <TableCell data-label={statsT("totalDownload")} className="text-right tabular-nums">{formatBytes(row.totalDownload)}</TableCell>
                    <TableCell data-label={statsT("totalUpload")} className="text-right tabular-nums">{formatBytes(row.totalUpload)}</TableCell>
                    <TableCell data-label={statsT("total")} className="text-right tabular-nums">{formatBytes(row.totalDownload + row.totalUpload)}</TableCell>
                    <TableCell data-label={statsT("totalConnections")} className="text-right tabular-nums">{row.totalConnections.toLocaleString(locale)}</TableCell>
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
