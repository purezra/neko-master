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
import type { HourlyPolicyGroupsResponse } from "@neko-master/shared";
import { api } from "@/lib/api";
import { getHourlyPolicyGroupsQueryKey } from "@/lib/stats-query-keys";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn, formatBytes } from "@/lib/utils";

const TOP_N = 5;
const OTHER_KEY = Symbol("other");
const BUILTIN_DIRECT_NAMES = new Set(["DIRECT", "direct", "REJECT", "block"]);

type ChartMode = "bytes" | "percent";

interface HourEntry {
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
  labels: { other: string; hourTotal: string };
}

function HourlyPolicyTooltip({ active, payload, colorMap, locale, labels }: TooltipProps) {
  if (!active || !payload?.length) return null;
  const entry = payload[0].payload;
  const start = new Date(entry.hourIso);
  const end = new Date(start.getTime() + 3_600_000);
  const title = Number.isFinite(start.getTime())
    ? `${start.toLocaleDateString(locale, { month: "short", day: "numeric" })} ${String(start.getHours()).padStart(2, "0")}:00 – ${String(end.getHours()).padStart(2, "0")}:00`
    : entry.label;

  return (
    <div className="min-w-52 max-w-[min(22rem,80vw)] rounded-lg border border-border bg-popover p-3 text-xs shadow-lg">
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-border/60 pb-1.5">
        <span className="font-medium text-foreground">{title}</span>
        <span className="font-semibold tabular-nums text-foreground">{formatBytes(entry.totalBytes)}</span>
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
        <p className="text-muted-foreground">{labels.hourTotal}: 0 B</p>
      )}
    </div>
  );
}

export function buildHourlyTop5Series(
  responses: HourlyPolicyGroupsResponse[],
  options: { proxyOnly: boolean; mode: ChartMode },
): {
  entries: HourEntry[];
  seriesKeys: string[];
  totalsByGroup: Map<string, number>;
  hasOther: boolean;
} {
  const hourSet = new Set<string>();
  const bucketMap = new Map<string, Map<string, { upload: number; download: number }>>();

  for (const res of responses) {
    for (const h of res.hours) hourSet.add(h);
    for (const row of res.rows) {
      if (options.proxyOnly && BUILTIN_DIRECT_NAMES.has(row.group)) continue;
      hourSet.add(row.hour);
      let perGroup = bucketMap.get(row.hour);
      if (!perGroup) {
        perGroup = new Map();
        bucketMap.set(row.hour, perGroup);
      }
      const existing = perGroup.get(row.group) ?? { upload: 0, download: 0 };
      existing.upload += row.upload;
      existing.download += row.download;
      perGroup.set(row.group, existing);
    }
  }

  const orderedHours = [...hourSet].sort().slice(-24);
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
      topAppearances.set(item.group, (topAppearances.get(item.group) ?? 0) + item.total);
      values[item.group] = options.mode === "percent"
        ? (totalBytes > 0 ? Number(((item.total / totalBytes) * 100).toFixed(2)) : 0)
        : item.total;
    }
    const otherValue = options.mode === "percent" && totalBytes > 0
      ? Number(((otherBytes / totalBytes) * 100).toFixed(2)) : otherBytes;

    const d = new Date(hourIso);
    const label = Number.isFinite(d.getTime())
      ? `${String(d.getHours()).padStart(2, "0")}:00`
      : hourIso.slice(11, 16);

    return {
      hourIso,
      label,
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
    series: seriesKeys.map(group => values[group] ?? 0),
  }));
}

export function HourlyPolicyGroupsChart({
  backendIds,
  autoRefresh = true,
}: {
  backendIds: number[];
  autoRefresh?: boolean;
}) {
  const t = useTranslations("hourlyPolicyGroups");
  const locale = useLocale();
  const { isDark, chartColors: palette } = useThemePalette();

  const [mode, setMode] = useState<ChartMode>("bytes");
  const [proxyOnly, setProxyOnly] = useState(false);
  const [highlighted, setHighlighted] = useState<string | typeof OTHER_KEY | null>(null);

  const queries = useQueries({
    queries: backendIds.map(backendId => ({
      queryKey: getHourlyPolicyGroupsQueryKey(backendId, 24),
      queryFn: () => api.getHourlyPolicyGroups(backendId, 24),
      refetchInterval: autoRefresh ? 30_000 : false,
      staleTime: 15_000,
      retry: false,
    })),
  });

  const responses = queries
    .map(q => q.isError ? undefined : q.data)
    .filter((item): item is HourlyPolicyGroupsResponse => item !== undefined);
  const isPending = queries.some(q => q.isPending && !q.data);
  const failed = queries.filter(q => q.isError);
  const allError = failed.length > 0 && failed.length === queries.length;

  const { entries, seriesKeys, totalsByGroup, hasOther } = buildHourlyTop5Series(responses, { proxyOnly, mode });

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
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <BarChart3 className="size-4 text-primary" />
            {t("title")}
          </CardTitle>
          <CardDescription>{t("subtitle")}</CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
            <span>{t("error")}</span>
            <Button size="sm" variant="outline" onClick={() => queries.forEach(q => void q.refetch())}>
              {t("retry")}
            </Button>
          </div>
        ) : isPending ? (
          <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label={t("loading")} />
        ) : !hasData ? (
          <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">
            {t("empty")}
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
                        labels={{ other: t("other"), hourTotal: t("hourTotal") }}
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
                    <span className="shrink-0 tabular-nums">{formatBytes(total)}</span>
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
