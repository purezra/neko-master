"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  DefaultZIndexes,
  ZIndexLayer,
  usePlotArea,
} from "recharts";
import { useQueries } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { previousLocalDay } from "@/lib/investigation";
import { getTrafficTrendQueryKey } from "@/lib/stats-query-keys";
import { PeakDetail } from "@/components/overview/peak-detail";
import { Activity, Clock, BarChart3, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn, formatBytes, formatBytesPerSecond, parseApiTimestamp } from "@/lib/utils";
import type { TrafficTrendPoint } from "@neko-master/shared";

type TimeRange = "30m" | "1h" | "24h" | "today";
type TrendGranularity = "minute" | "day";
type TrendMode = "traffic" | "speed";

interface TrafficTrendChartProps {
  data: TrafficTrendPoint[];
  backendIds?: number[];
  rangeStart?: string;
  granularity: TrendGranularity;
  /** Bucket size of `data`, used to turn bytes per bucket into bytes/s. */
  bucketMinutes?: number;
  /** End of the queried window (ISO); the last bucket may be partial. */
  rangeEnd?: string;
  timeRange?: TimeRange;
  timeRangeOptions?: TimeRange[];
  onTimeRangeChange?: (range: TimeRange) => void;
  isLoading?: boolean;
  emptyHint?: string;
}

/** Hit test the plot itself so the first tap works before Recharts updates hover state. */
function BucketPicker({ count, onPick }: { count: number; onPick: (index: number) => void }) {
  const plot = usePlotArea();
  if (!plot || !count) return null;
  // Recharts puts series and active dots above ordinary SVG children.
  return (
    <ZIndexLayer zIndex={DefaultZIndexes.activeDot + 1}>
      <rect {...plot} fill="transparent" cursor="pointer" onClick={event => {
        const { left, width } = event.currentTarget.getBoundingClientRect();
        if (width <= 0) return;
        const ratio = Math.max(0, Math.min(1, (event.clientX - left) / width));
        onPick(Math.round(ratio * (count - 1)));
      }} />
    </ZIndexLayer>
  );
}

interface TrendTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: { time: string; download: number; upload: number } }>;
  granularity: TrendGranularity;
  formatValue: (value: number) => string;
  labels: { download: string; upload: string; total: string };
}

// Module-level so it is not re-created on every render; recharts injects
// `active` and `payload` when it clones the element.
function TrendTooltip({ active, payload, granularity, formatValue, labels }: TrendTooltipProps) {
  if (active && payload && payload.length) {
    const dataPoint = payload[0].payload;
    const date = parseApiTimestamp(dataPoint.time);
    const title =
      granularity === "day"
        ? date.toLocaleDateString(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
          })
        : date.toLocaleString(undefined, {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          });
    return (
      <div className="bg-popover border border-border rounded-lg p-3 shadow-lg">
        <p className="text-xs text-muted-foreground mb-2">{title}</p>
        <div className="space-y-1">
          <p className="text-sm flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-chart-1" />
            <span className="text-muted-foreground">
              {labels.download}:
            </span>
            <span className="font-medium tabular-nums">
              {formatValue(dataPoint.download)}
            </span>
          </p>
          <p className="text-sm flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-chart-2" />
            <span className="text-muted-foreground">
              {labels.upload}:
            </span>
            <span className="font-medium tabular-nums">
              {formatValue(dataPoint.upload)}
            </span>
          </p>
          <p className="text-sm flex items-center gap-2 pt-1 border-t border-border/50 mt-1">
            <span className="w-2 h-2 rounded-full bg-transparent" />
            <span className="text-muted-foreground">{labels.total}:</span>
            <span className="font-semibold tabular-nums">
              {formatValue(dataPoint.download + dataPoint.upload)}
            </span>
          </p>
        </div>
      </div>
    );
  }
  return null;
}

/** Wall clock that ticks while `enabled`, without calling Date.now during render. */
function useNow(enabled: boolean, intervalMs = 5_000): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, intervalMs);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [enabled, intervalMs]);
  return now;
}

export const TrafficTrendChart = React.memo(
  function TrafficTrendChart({
    data,
    backendIds = [],
    rangeStart,
    granularity,
    bucketMinutes = 1,
    rangeEnd,
    timeRange,
    timeRangeOptions = [],
    onTimeRangeChange,
    isLoading = false,
    emptyHint,
  }: TrafficTrendChartProps) {
    const t = useTranslations("trend");
    const chartT = useTranslations("chart");
    const overview = useTranslations("observations");
    const { authState } = useAuth();
    const interactive = backendIds.length > 0 && !authState?.showcaseMode;
    const [showBaseline, setShowBaseline] = useState(false);
    const [selecting, setSelecting] = useState<number | null>(null);
    const [peak, setPeak] = useState<{
      ids: string; start: string; end: string; direction: "upload" | "download";
    } | null>(null);
    const [mode, setMode] = useState<TrendMode>("traffic");
    // The server reports a coarser bucket when it had to (e.g. hourly rows
    // past the minute retention); rates must use the bucket the data has.
    const effectiveBucketMinutes = useMemo(
      () => data.reduce((size, point) => Math.max(size, point.bucketMinutes ?? 0), bucketMinutes),
      [data, bucketMinutes],
    );
    const bucketSeconds = Math.max(60, Math.round(effectiveBucketMinutes * 60));
    const formatValue = mode === "speed" ? formatBytesPerSecond : formatBytes;
    const nowMs = useNow(mode === "speed" && !rangeEnd);
    // Never extend a historical query past its actual end.
    const rangeEndMs = rangeEnd ? Date.parse(rangeEnd) : nowMs;

    const previous = rangeStart && rangeEnd && interactive && granularity === "minute"
      ? previousLocalDay({ start: rangeStart, end: rangeEnd }) : undefined;
    const minutes = previous ? Math.ceil((Date.parse(previous.end) - Date.parse(previous.start)) / 60_000) : 0;
    const baseline = useQueries({ queries: previous && showBaseline && minutes > 0 ? backendIds.map(id => ({
      queryKey: getTrafficTrendQueryKey(id, minutes, effectiveBucketMinutes, previous),
      queryFn: () => api.getTrafficTrendAggregated(id, minutes, effectiveBucketMinutes, previous),
      staleTime: 60_000, retry: false,
    })) : [] });
    const comparison = new Map<number, { upload: number; download: number; count: number }>();
    if (previous && rangeStart && baseline.length && baseline.every(r => !r.isError && r.data)) {
      const shift = Date.parse(rangeStart) - Date.parse(previous.start);
      for (const r of baseline) {
        for (const point of r.data ?? []) {
          if (point.bucketMinutes && point.bucketMinutes !== effectiveBucketMinutes) continue;
          const at = parseApiTimestamp(point.time).getTime() + shift;
          const sum = comparison.get(at) ?? { upload: 0, download: 0, count: 0 };
          sum.upload += point.upload;
          sum.download += point.download;
          sum.count++;
          comparison.set(at, sum);
        }
      }
    }

    const selectorOptions = useMemo(() => {
      const allOptions: { value: TimeRange; label: string }[] = [
        { value: "30m", label: t("30m") },
        { value: "1h", label: t("1h") },
        { value: "24h", label: t("24h") },
        { value: "today", label: t("today") },
      ];
      return allOptions.filter((item) => timeRangeOptions.includes(item.value));
    }, [t, timeRangeOptions]);

    const showTimeRangeSelector =
      !!onTimeRangeChange && selectorOptions.length > 1 && !!timeRange;

    const selectorSlotClassName = cn(
      "items-center justify-end",
      showTimeRangeSelector ? "flex h-7 sm:min-w-[168px]" : "hidden lg:flex h-7 min-w-[168px]",
    );

    // Calculate total traffic for the period
    const stats = useMemo(() => {
      if (!data?.length) return { totalDownload: 0, totalUpload: 0 };

      let totalDownload = 0;
      let totalUpload = 0;

      for (const point of data) {
        totalDownload += point.download;
        totalUpload += point.upload;
      }

      return { totalDownload, totalUpload };
    }, [data]);

    // Format data for chart - convert UTC to local time
    const chartData = useMemo(() => {
      // In speed mode, skip the bucket that is still filling: its bytes are
      // still arriving, so it would always read low. Live speed is on the cards.
      const bucketMs = bucketSeconds * 1000;
      const points =
        mode === "speed" && rangeEndMs
          ? data.filter((point) => {
              const start = parseApiTimestamp(point.time).getTime();
              return !Number.isFinite(start) || start + bucketMs <= rangeEndMs;
            })
          : data;
      return points.map((point) => {
        const date = parseApiTimestamp(point.time);
        const timeLabel =
          granularity === "day"
            ? date.toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
              })
            : date.toLocaleTimeString(undefined, {
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
              });
        const scale = mode === "speed" ? bucketSeconds : 1;
        return {
          time: point.time,
          download: point.download / scale,
          upload: point.upload / scale,
          timeLabel,
          timestamp: date.getTime(), // for sorting/debugging
        };
      });
    }, [data, granularity, mode, bucketSeconds, rangeEndMs]);


    const plotted = baseline.length ? chartData.map(point => {
      const match = comparison.get(point.timestamp);
      if (match?.count !== backendIds.length) return point;
      const scale = mode === "speed" ? bucketSeconds : 1;
      return { ...point, priorDownload: match.download / scale, priorUpload: match.upload / scale };
    }) : chartData;
    function openBucket(index: number, direction?: "upload" | "download", fromIndex = index) {
      const point = chartData[index];
      const other = chartData[fromIndex];
      if (!point || !other || !interactive) return;
      const start = Math.max(Math.min(point.timestamp, other.timestamp), rangeStart ? Date.parse(rangeStart) : -Infinity);
      const end = Math.min(Math.max(point.timestamp, other.timestamp) + bucketSeconds * 1000, rangeEnd ? rangeEndMs : Infinity);
      if (end - start > 86400_000) return;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
      setPeak({
        ids: backendIds.join(), start: new Date(start).toISOString(), end: new Date(end).toISOString(),
        direction: direction ?? (point.upload > point.download ? "upload" : "download"),
      });
    }
    const openPeak = (direction: "upload" | "download") => {
      const index = chartData.reduce((best, p, i) => p[direction] > chartData[best][direction] ? i : best, 0);
      openBucket(index, direction);
    };

    if (isLoading && !data.length && !peak) {
      return (
        <Card className="h-full">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between flex-wrap gap-3">
                <CardTitle className="text-base font-semibold flex items-center gap-2">
                <Activity className="w-4 h-4" />
                {t("title")}
                </CardTitle>
                <div className="h-7 w-[168px] bg-muted/50 rounded-lg animate-pulse hidden lg:block" />
            </div>
             <div className="hidden lg:flex items-center gap-6 mt-3">
                <div className="h-4 w-24 bg-muted/50 rounded animate-pulse" />
                <div className="h-4 w-24 bg-muted/50 rounded animate-pulse" />
                <div className="h-4 w-24 bg-muted/50 rounded animate-pulse ml-auto" />
             </div>
             <div className="grid grid-cols-3 gap-2 mt-2 lg:hidden">
                <div className="h-10 bg-muted/50 rounded animate-pulse" />
                <div className="h-10 bg-muted/50 rounded animate-pulse" />
                <div className="h-10 bg-muted/50 rounded animate-pulse" />
             </div>
          </CardHeader>
          <CardContent>
            <div className="h-[200px] w-full bg-muted/20 rounded-xl animate-pulse flex items-end justify-between px-4 pb-4 gap-2">
                 {/* Use fixed heights to avoid hydration mismatch between SSR and client */}
                 {[35, 62, 28, 75, 45, 58, 32, 68, 40, 55, 30, 65].map((height, i) => (
                    <div key={i} className="w-full bg-muted/40 rounded-t" style={{ height: `${height}%` }} />
                 ))}
            </div>
          </CardContent>
        </Card>
      );
    }

    return (
      <Card className="h-full">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Activity className="w-4 h-4" />
              {t("title")}
            </CardTitle>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="radiogroup"
                aria-label={t("modeLabel")}
                className="flex items-center gap-0.5 bg-muted/50 rounded-lg p-0.5">
                {(["traffic", "speed"] as const).map((option) => (
                  <Button
                    key={option}
                    variant="ghost"
                    size="sm"
                    role="radio"
                    aria-checked={mode === option}
                    className={cn(
                      "h-8 px-2.5 text-xs rounded-md transition-all",
                      mode === option
                        ? "bg-background shadow-sm text-primary font-medium"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                    onClick={() => setMode(option)}>
                    {option === "traffic" ? t("modeTraffic") : t("modeSpeed")}
                  </Button>
                ))}
              </div>
              <div className={selectorSlotClassName}>
                {showTimeRangeSelector ? (
                  <div className="flex items-center gap-0.5 bg-muted/50 rounded-lg p-0.5">
                    {selectorOptions.map((option) => (
                      <Button
                        key={option.value}
                        variant="ghost"
                        size="sm"
                        className={cn(
                          "h-8 px-2.5 text-xs rounded-md transition-all",
                          timeRange === option.value
                            ? "bg-background shadow-sm text-primary font-medium"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        onClick={() => onTimeRangeChange?.(option.value)}>
                        {option.label}
                      </Button>
                    ))}
                  </div>
                ) : (
                  <div aria-hidden className="h-7 w-[168px]" />
                )}
              </div>
            </div>
          </div>

          {/* Stats summary - Mobile: card layout, Desktop: inline layout */}
          {/* Mobile layout */}
          <div className="grid grid-cols-3 gap-2 mt-2 lg:hidden">
            <div className="flex flex-col items-center py-1.5 px-1 rounded-md bg-secondary/50 border border-border/50">
              <span className="text-xs text-center text-muted-foreground flex items-center gap-0.5">
                <Clock className="size-3 shrink-0 max-[420px]:hidden" />
                {t("totalDownload")}
              </span>
              <span className="text-xs font-semibold tabular-nums">
                {formatBytes(stats.totalDownload)}
              </span>
            </div>
            <div className="flex flex-col items-center py-1.5 px-1 rounded-md bg-secondary/50 border border-border/50">
              <span className="text-xs text-center text-muted-foreground flex items-center gap-0.5">
                <BarChart3 className="size-3 shrink-0 max-[420px]:hidden" />
                {t("totalUpload")}
              </span>
              <span className="text-xs font-semibold tabular-nums">
                {formatBytes(stats.totalUpload)}
              </span>
            </div>
            <div className="flex flex-col items-center py-1.5 px-1 rounded-md bg-secondary/50 border border-border/50">
              <span className="text-xs text-center text-muted-foreground flex items-center gap-0.5">
                <Activity className="size-3 shrink-0 max-[420px]:hidden" />
                {t("total")}
              </span>
              <span className="text-xs font-bold tabular-nums">
                {formatBytes(stats.totalDownload + stats.totalUpload)}
              </span>
            </div>
          </div>
          {/* Desktop layout */}
          <div className="hidden lg:flex items-center gap-6 mt-3 text-xs">
            <div className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-muted-foreground" />
              <span className="text-muted-foreground">
                {t("totalDownload")}:
              </span>
              <span className="font-semibold text-foreground tabular-nums">
                {formatBytes(stats.totalDownload)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <BarChart3 className="w-3.5 h-3.5 text-muted-foreground" />
              <span className="text-muted-foreground">{t("totalUpload")}:</span>
              <span className="font-semibold text-foreground tabular-nums">
                {formatBytes(stats.totalUpload)}
              </span>
            </div>
            <div className="flex items-center gap-1.5 ml-auto">
              <span className="text-muted-foreground">{t("total")}:</span>
              <span className="font-bold tabular-nums">
                {formatBytes(stats.totalDownload + stats.totalUpload)}
              </span>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-0">
          <div className="relative h-[200px] w-full">
            {chartData.length === 0 ? (
              <div role="status" className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed px-4 text-center">
                <Activity className="mb-2 size-5 text-muted-foreground" />
                <p className="text-sm font-medium">{t("noData")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{emptyHint || t("noDataHint")}</p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <AreaChart
                  data={plotted}
                  margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient
                      id="colorDownload"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1">
                      <stop offset="5%" stopColor="var(--chart-1)" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="var(--chart-1)" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient
                      id="colorUpload"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1">
                      <stop offset="5%" stopColor="var(--chart-2)" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="var(--chart-2)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="var(--muted-foreground)"
                    strokeOpacity={0.2}
                  />
                  <XAxis
                    dataKey="timeLabel"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                    interval="preserveStartEnd"
                    minTickGap={30}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                    tickFormatter={(value) =>
                      mode === "speed"
                        ? `${formatBytes(value, 1).replace(" ", "")}/s`
                        : formatBytes(value, 1).replace(" ", "")
                    }
                    width={mode === "speed" ? 84 : 76}
                  />
                  <Tooltip
                    content={
                      <TrendTooltip
                        granularity={granularity}
                        formatValue={formatValue}
                        labels={{
                          download: chartT("download"),
                          upload: chartT("upload"),
                          total: t("total"),
                        }}
                      />
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="download"
                    stroke="var(--chart-1)"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#colorDownload)"
                    name={chartT("download")}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="upload"
                    stroke="var(--chart-2)"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#colorUpload)"
                    name={chartT("upload")}
                    isAnimationActive={false}
                  />
                  {baseline.length > 0 && <>
                    <Area type="linear" dataKey="priorDownload" stroke="var(--chart-1)" strokeDasharray="4 4"
                      strokeOpacity={0.65} fill="none" isAnimationActive={false} />
                    <Area type="linear" dataKey="priorUpload" stroke="var(--chart-2)" strokeDasharray="4 4"
                      strokeOpacity={0.65} fill="none" isAnimationActive={false} />
                  </>}
                  {interactive && <BucketPicker count={chartData.length} onPick={index => {
                    if (selecting === -1) { setSelecting(chartData[index].timestamp); return; }
                    const first = selecting === null ? index : chartData.findIndex(p => p.timestamp === selecting);
                    openBucket(index, undefined, first);
                    setSelecting(null);
                  }} />}
                </AreaChart>
              </ResponsiveContainer>
            )}

            {isLoading && chartData.length > 0 && (
              <div className="absolute inset-x-0 top-0 bottom-6 flex items-center justify-center bg-background/35 backdrop-blur-[1px] pointer-events-none">
                <div className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-background/90 px-3 py-1.5 shadow-sm">
                  <Loader2 className="w-4 h-4 animate-spin text-primary" />
                  <span className="text-xs font-medium">{t("loading")}</span>
                </div>
              </div>
            )}
          </div>
          {interactive && chartData.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center justify-end gap-1">
              <span className="mr-auto text-xs text-muted-foreground">
                {overview(selecting === -1 ? "chooseStart" : selecting !== null ? "chooseEnd"
                  : baseline.some(r => r.isError) ? "baselineError" : baseline.some(r => r.isPending) ? "loading"
                    : baseline.length && !comparison.size ? "baselineEmpty" : "pointHint")}
              </span>
              {previous && minutes > 0 && <>
                <Button variant={showBaseline ? "secondary" : "outline"} size="sm" aria-pressed={showBaseline}
                  onClick={() => setShowBaseline(!showBaseline)}>{overview("baseline")}</Button>
                <Button variant={selecting !== null ? "secondary" : "outline"} size="sm" aria-pressed={selecting !== null}
                  onClick={() => setSelecting(selecting === null ? -1 : null)}>{overview(selecting === null ? "interval" : "cancel")}</Button>
              </>}
              <Button variant="outline" size="sm" onClick={() => openPeak("download")}>{overview("peakDownload")}</Button>
              <Button variant="outline" size="sm" onClick={() => openPeak("upload")}>{overview("peakUpload")}</Button>
            </div>
          )}
          {peak && peak.ids === backendIds.join() && (
            <PeakDetail backendIds={backendIds} timeRange={{ start: peak.start, end: peak.end }}
              direction={peak.direction} onClose={() => setPeak(null)} />
          )}
        </CardContent>
      </Card>
    );
  },
);
