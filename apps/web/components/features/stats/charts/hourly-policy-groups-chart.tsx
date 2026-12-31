"use client";

import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useThemePalette } from "@/lib/hooks/use-theme-palette";
import { BarChart3 } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { DashboardRange, HourlyPolicyGroupsResponse } from "@neko-master/shared";
import { api } from "@/lib/api";
import { useDashboardViewport } from "@/lib/hooks/use-dashboard-viewport";
import { policyBucket, rangeLabel } from "@/lib/investigation";
import { dashboardStatsKeys, getHourlyPolicyGroupsQueryKey } from "@/lib/stats-query-keys";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn, formatBytes } from "@/lib/utils";

const TOP_N = 5;
const OTHER_KEY = Symbol("other");
const BUILTIN_DIRECT_NAMES = new Set(["DIRECT", "REJECT", "REJECT-DROP", "DROP", "BLOCK", "PASS", "DNS", "COMPATIBLE", "UNKNOWN"]);

type ChartMode = "bytes" | "percent";

type PolicyResponse = HourlyPolicyGroupsResponse & {
  scope?: string;
  open?: string[];
  clipped?: boolean;
  bucketSeconds?: number;
};

interface HourEntry {
  startIso: string;
  endIso: string;
  isOpen: boolean;
  hourIso: string;
  label: string;
  totalBytes: number;
  ranked: Array<{ group: string; upload: number; download: number; total: number; share: number }>;
  otherBytes: number;
  otherValue: number;
  values: Record<string, number>;
}

interface TooltipProps {
  active?: boolean;
  payload?: Array<{ payload: Omit<HourEntry, "values"> }>;
  colorMap: ReadonlyMap<string | typeof OTHER_KEY, string>;
  locale: string;
  labels: { other: string; hourTotal: string; open: string; missing: string };
}

function HourlyPolicyTooltip({ active, payload, colorMap, locale, labels }: TooltipProps) {
  if (!active || !payload?.length) return null;
  const entry = payload[0].payload;
  const title = rangeLabel({ start: entry.startIso, end: entry.endIso }, locale);

  return (
    <div className="min-w-52 max-w-[min(22rem,80vw)] rounded-lg border border-border bg-popover p-3 text-xs shadow-lg">
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-border/60 pb-1.5">
        <span className="font-medium text-foreground">{title} {entry.isOpen && labels.open}</span>
        <span className="font-semibold tabular-nums text-foreground">{entry.totalBytes ? formatBytes(entry.totalBytes) : "—"}</span>
      </div>
      {entry.ranked.length ? (
        <div className="space-y-1.5">
          {entry.ranked.map(item => (
            <div key={item.group} className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: colorMap.get(item.group) }}
                />
                <span className="truncate font-medium text-foreground">{item.group}</span>
              </div>
              <div className="shrink-0 tabular-nums text-muted-foreground">
                <span className="font-medium text-foreground">{formatBytes(item.total)}</span>
                <span className="ml-1.5">({(item.share * 100).toFixed(1)}%)</span>
              </div>
            </div>
          ))}
          {entry.otherBytes > 0 && (
            <div className="flex items-center justify-between gap-3 border-t border-border/50 pt-1">
              <div className="flex items-center gap-1.5">
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: colorMap.get(OTHER_KEY) }}
                />
                <span className="text-muted-foreground">{labels.other}</span>
              </div>
              <div className="shrink-0 tabular-nums text-muted-foreground">
                <span>{formatBytes(entry.otherBytes)}</span>
                <span className="ml-1.5">
                  ({entry.totalBytes > 0 ? ((entry.otherBytes / entry.totalBytes) * 100).toFixed(1) : "0.0"}%)
                </span>
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground">{labels.missing}</p>
      )}
    </div>
  );
}

export function buildHourlyTop5Series(
  responses: PolicyResponse[],
  options: { proxyOnly: boolean; mode: ChartMode; bucketSeconds?: number; locale?: string },
): {
  entries: HourEntry[];
  seriesKeys: string[];
  totalsByGroup: Map<string, number>;
  hasOther: boolean;
} {
  const hourSet = new Set<string>();
  const open = new Set(responses.flatMap(r => r.open ?? []));
  const step = (options.bucketSeconds ?? 3600) * 1000;
  const bucketMap = new Map<string, Map<string, { upload: number; download: number }>>();

  for (const res of responses) {
    for (const h of res.hours) hourSet.add(h);
    for (const row of res.rows) {
      if (options.proxyOnly && BUILTIN_DIRECT_NAMES.has(row.group.toUpperCase())) continue;
      const name = res.scope ? `${res.scope} · ${row.group}` : row.group;
      hourSet.add(row.hour);
      let perGroup = bucketMap.get(row.hour);
      if (!perGroup) {
        perGroup = new Map();
        bucketMap.set(row.hour, perGroup);
      }
      const existing = perGroup.get(name) ?? { upload: 0, download: 0 };
      existing.upload += row.upload;
      existing.download += row.download;
      perGroup.set(name, existing);
    }
  }

  const orderedHours = [...hourSet].sort();
  const from = Math.min(...responses.map(r => Date.parse(r.start)));
  const to = Math.max(...responses.map(r => Date.parse(r.end)));
  const topAppearances = new Map<string, number>();
  let hasOther = false;

  const entries: HourEntry[] = orderedHours.map(hourIso => {
    const perGroup = bucketMap.get(hourIso);
    const items = perGroup
      ? [...perGroup.entries()]
          .map(([group, sums]) => ({
            group,
            upload: sums.upload,
            download: sums.download,
            total: sums.upload + sums.download,
          }))
          .filter(item => item.total > 0)
          .sort((a, b) => b.total - a.total || a.group.localeCompare(b.group))
      : [];

    const totalBytes = items.reduce((sum, item) => sum + item.total, 0);
    const top = items.slice(0, TOP_N).map(item => ({
      ...item,
      share: totalBytes > 0 ? item.total / totalBytes : 0,
    }));
    const otherBytes = items.slice(TOP_N).reduce((sum, item) => sum + item.total, 0);
    if (otherBytes > 0) hasOther = true;

    const values: Record<string, number> = Object.create(null);
    for (const item of top) {
      topAppearances.set(item.group, (topAppearances.get(item.group) ?? 0) + (open.has(hourIso) ? 0 : item.total));
      values[item.group] = options.mode === "percent"
        ? (totalBytes > 0 ? Number(((item.total / totalBytes) * 100).toFixed(2)) : 0)
        : item.total;
    }
    const otherValue = options.mode === "percent" && totalBytes > 0
      ? Number(((otherBytes / totalBytes) * 100).toFixed(2)) : otherBytes;

    const d = new Date(hourIso);
    const label = Number.isFinite(d.getTime())
      ? step >= 86_400_000
        ? d.toLocaleDateString(options.locale, { month: "numeric", day: "numeric" })
        : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
      : hourIso.slice(11, 16);

    return {
      hourIso,
      startIso: new Date(Math.max(from, d.getTime())).toISOString(),
      endIso: new Date(Math.min(to, d.getTime() + step)).toISOString(),
      isOpen: open.has(hourIso),
      label: label + (open.has(hourIso) ? " *" : ""),
      totalBytes,
      ranked: top,
      otherBytes,
      otherValue,
      values,
    };
  });

  const seriesKeys = [...topAppearances.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([group]) => group);

  return { entries, seriesKeys, totalsByGroup: topAppearances, hasOther };
}

// Recharts forwards "values" to SVG. Keep the lookup dictionary out of the
// DOM and use stable indices for policy names that may include dots or brackets.
export function hourlyChartData(entries: HourEntry[], seriesKeys: string[]) {
  return entries.map(({ values, ...entry }) => ({
    ...entry,
    series: seriesKeys.map(group => entry.totalBytes ? values[group] ?? 0 : null),
    otherValue: entry.totalBytes ? entry.otherValue : null,
  }));
}

export function HourlyPolicyGroupsChart({
  backendIds,
  autoRefresh = true,
  timeRange,
}: {
  timeRange?: DashboardRange;
  backendIds: number[];
  autoRefresh?: boolean;
}) {
  const t = useTranslations("hourlyPolicyGroups");
  const locale = useLocale();
  const w = useTranslations("trafficWindow");
  const [fixed, setFixed] = useState(false);
  const range = fixed ? undefined : timeRange;
  const { ref, target, interval } = useDashboardViewport(autoRefresh);
  const bucketSeconds = range ? policyBucket(range, target) : 3600;
  const { isDark, chartColors: palette } = useThemePalette();

  const [mode, setMode] = useState<ChartMode>("bytes");
  const [proxyOnly, setProxyOnly] = useState(false);
  const [highlighted, setHighlighted] = useState<string | typeof OTHER_KEY | null>(null);

  const queries = useQueries({
    queries: backendIds.map(backendId => ({
      queryKey: range ? dashboardStatsKeys.policy(backendId, range, bucketSeconds) : getHourlyPolicyGroupsQueryKey(backendId, 24),
      queryFn: async ({ signal }: { signal: AbortSignal }): Promise<PolicyResponse> => {
        if (!range) {
          const hourly = await api.getHourlyPolicyGroups(backendId, 24, signal);
          return { ...hourly, open: hourly.hours.slice(-1) };
        }
        const result = await api.getPolicySeries(backendId, range, bucketSeconds, signal);
        const buckets = result.data?.buckets ?? [];
        return {
          ...(result.effective ?? range), hours: buckets.map(b => b.bucketStart),
          rows: (result.data?.rows ?? []).map(row => ({ ...row, hour: row.bucketStart })),
          open: buckets.filter(b => b.isOpen).map(b => b.bucketStart),
          clipped: result.coverage[0].reasons.some(reason => reason === "minutes_expired" || reason === "hours_expired"),
          bucketSeconds: result.bucketSeconds,
        };
      },
      refetchInterval: interval,
      staleTime: 15_000,
      retry: false,
    })),
  });

  const responses = queries.flatMap((query, i) => query.isError || !query.data ? [] :
    [{ ...query.data, scope: backendIds.length > 1 ? w("gateway", { id: backendIds[i] }) : undefined }]);
  const isPending = queries.some(q => q.isPending && !q.data);
  const failed = queries.filter(q => q.isError);
  const allError = failed.length > 0 && failed.length === queries.length;

  const actualStep = Math.max(bucketSeconds, ...responses.map(r => r.bucketSeconds ?? bucketSeconds));
  const aligned = responses.map(response => {
    if (actualStep === (response.bucketSeconds ?? bucketSeconds)) return response;
    const align = (value: string) => new Date(Math.floor(Date.parse(value) / (actualStep * 1000)) * actualStep * 1000).toISOString();
    return { ...response, hours: response.hours.map(align), open: response.open?.map(align),
      rows: response.rows.map(item => ({ ...item, hour: align(item.hour) })) };
  });
  const { entries, seriesKeys, totalsByGroup, hasOther } = buildHourlyTop5Series(aligned, { proxyOnly, mode, bucketSeconds: actualStep, locale });

  const otherColor = isDark ? "#64748b" : "#94a3b8";
  const gridStroke = isDark ? "rgba(148, 163, 184, 0.14)" : "rgba(148, 163, 184, 0.25)";
  const tickColor = "var(--muted-foreground)";

  const colorMap = new Map<string | typeof OTHER_KEY, string>();
  seriesKeys.forEach((group, idx) => {
    colorMap.set(group, palette[idx % palette.length]);
  });
  colorMap.set(OTHER_KEY, otherColor);

  const chartData = hourlyChartData(entries, seriesKeys);

  const hasData = entries.some(entry => entry.totalBytes > 0);
  const activeHighlight = highlighted && (highlighted === OTHER_KEY ? hasOther : seriesKeys.includes(highlighted))
    ? highlighted
    : null;

  return (
    <Card ref={ref}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <BarChart3 className="size-4 text-primary" />
            {range ? w("policy") : t("title")}
          </CardTitle>
          <CardDescription>{w("policyHint", { minutes: actualStep / 60 })}</CardDescription>
          {responses.some(r => r.clipped) && <CardDescription>{w("expired")}</CardDescription>}
          {responses.some(r => r.open?.length) && <CardDescription>* {w("open")}</CardDescription>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {timeRange && <Button variant={fixed ? "default" : "outline"} size="sm" aria-pressed={fixed} onClick={() => setFixed(!fixed)}>
            {w("fixed")}
          </Button>}
          <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5" role="group" aria-label={t("includeDirect")}>
            <button
              type="button"
              onClick={() => setProxyOnly(false)}
              aria-pressed={!proxyOnly}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                !proxyOnly ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("includeDirect")}
            </button>
            <button
              type="button"
              onClick={() => setProxyOnly(true)}
              aria-pressed={proxyOnly}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                proxyOnly ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("proxyOnly")}
            </button>
          </div>
          <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5" role="group" aria-label={t("modeBytes")}>
            <button
              type="button"
              onClick={() => setMode("bytes")}
              aria-pressed={mode === "bytes"}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                mode === "bytes" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("modeBytes")}
            </button>
            <button
              type="button"
              onClick={() => setMode("percent")}
              aria-pressed={mode === "percent"}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                mode === "percent" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("modePercent")}
            </button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed.length > 0 && !allError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 p-3 text-sm">
            <span>{t("partialError", { count: failed.length })}</span>
            <Button size="sm" variant="outline" onClick={() => failed.forEach(q => void q.refetch())}>{t("retry")}</Button>
          </div>
        )}
        {allError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 p-4 text-sm">
            <span>{w("error")}</span>
            <Button size="sm" variant="outline" onClick={() => queries.forEach(q => void q.refetch())}>
              {t("retry")}
            </Button>
          </div>
        ) : isPending ? (
          <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label={w("loading")} />
        ) : !hasData ? (
          <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">
            {w("empty")}
          </div>
        ) : (
          <>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="18%">
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 12, fill: tickColor }}
                    tickLine={false}
                    axisLine={false}
                    interval="preserveStartEnd"
                    minTickGap={18}
                  />
                  <YAxis
                    tick={{ fontSize: 12, fill: tickColor }}
                    tickLine={false}
                    axisLine={false}
                    width={mode === "percent" ? 48 : 66}
                    domain={mode === "percent" ? [0, 100] : [0, "auto"]}
                    tickFormatter={(value: number) =>
                      mode === "percent" ? `${Math.round(value)}%` : formatBytes(value, 0).replace(" ", "")
                    }
                  />
                  <Tooltip
                    cursor={{ fill: isDark ? "rgba(148, 163, 184, 0.08)" : "rgba(15, 23, 42, 0.05)" }}
                    content={
                      <HourlyPolicyTooltip
                        colorMap={colorMap}
                        locale={locale}
                        labels={{ other: t("other"), hourTotal: t("hourTotal"), open: w("open"), missing: w("empty") }}
                      />
                    }
                  />
                  {seriesKeys.map((group, index) => (
                    <Bar
                      key={group}
                      dataKey={`series[${index}]`}
                      stackId="policy"
                      fill={colorMap.get(group)}
                      fillOpacity={activeHighlight && activeHighlight !== group ? 0.2 : 0.92}
                      isAnimationActive={false}
                    />
                  ))}
                  {hasOther && (
                    <Bar
                      dataKey="otherValue"
                      stackId="policy"
                      fill={otherColor}
                      fillOpacity={activeHighlight && activeHighlight !== OTHER_KEY ? 0.2 : 0.7}
                      isAnimationActive={false}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {seriesKeys.map(group => {
                const selected = activeHighlight === group;
                const total = totalsByGroup.get(group) ?? 0;
                return (
                  <button
                    key={group}
                    type="button"
                    onClick={() => setHighlighted(selected ? null : group)}
                    aria-pressed={selected}
                    className={cn(
                      "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                      selected
                        ? "border-primary bg-primary/10 font-medium text-foreground"
                        : "border-border bg-muted/20 text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                    )}
                  >
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: colorMap.get(group) }}
                    />
                    <span className="min-w-0 truncate" title={group}>{group}</span>
                    <span className="shrink-0 tabular-nums">{total ? formatBytes(total) : "—"}</span>
                  </button>
                );
              })}
              {hasOther && (
                <button
                  type="button"
                  onClick={() => setHighlighted(activeHighlight === OTHER_KEY ? null : OTHER_KEY)}
                  aria-pressed={activeHighlight === OTHER_KEY}
                  className={cn(
                    "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                    activeHighlight === OTHER_KEY
                      ? "border-primary bg-primary/10 font-medium text-foreground"
                      : "border-border bg-muted/20 text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                  )}
                >
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: otherColor }} />
                  <span>{t("other")}</span>
                </button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
