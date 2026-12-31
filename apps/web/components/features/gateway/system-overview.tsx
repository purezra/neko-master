"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TelemetryPoint, TelemetrySeries, WanReading } from "@neko-master/shared";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useAuthState } from "@/lib/auth-queries";
import { telemetryKeys } from "@/lib/stats-query-keys";
import { formatBytes, formatBytesPerSecond } from "@/lib/utils";
import { TelemetryBindingForm } from "./telemetry-binding";

type Props = { backendId?: number; timeRange: { start: string; end: string }; autoRefresh: boolean };
const gauges = ["cpu", "memory", "temperature", "conntrack"] as const;
type Metric = typeof gauges[number];
const rate = (n: number | null) => n === null ? "—" : formatBytesPerSecond(n);
const gauge = (n: number | null, metric: Metric) => n === null ? "—" : n.toFixed(1) + (metric === "temperature" ? " °C" : "%");
const stamp = (value: string, locale: string) => new Date(value).toLocaleString(locale);

function LinkRate({ link }: { link: WanReading }) {
  const t = useTranslations("telemetry");
  return (
    <div className="rounded-xl border p-3">
      <h4 className="mb-2 font-medium">{link.name}</h4>
      {(["download", "upload"] as const).map(d => {
        const value = d === "download" ? link.downloadRate : link.uploadRate;
        const limit = d === "download" ? link.downloadBps : link.uploadBps;
        const percent = limit && value !== null ? value * 800 / limit : null;
        return (
          <div key={d} className="mb-1 flex flex-wrap justify-between gap-x-4">
            <span className="text-muted-foreground">{t(d)}</span>
            <strong className="tabular-nums">{rate(value)} {percent !== null && " · " + percent.toFixed(1) + "%"}</strong>
            {percent !== null && percent > 100 && <p className="w-full text-destructive">{t("capacity")}</p>}
          </div>
        );
      })}
      {link.gaps.map(gap => <span key={gap} className="text-muted-foreground">{t(gap)} </span>)}
    </div>
  );
}

export function makeTrend(points: TelemetryPoint[], name: string, metric: Metric | "wan") {
  const rows: { time: number; main: number | null; extra: number | null }[] = [];
  let previousEnd: number | null = null;
  for (const point of points) {
    const time = Date.parse(point.at);
    if (previousEnd !== null && time > previousEnd) rows.push({ time: previousEnd, main: null, extra: null });
    const link = point.interfaces.find(i => i.name === name);
    rows.push({
      time,
      main: metric === "wan" ? link?.downloadRate ?? null : point.gauges[metric].average,
      extra: metric === "wan" ? link?.uploadRate ?? null : point.gauges[metric].peak,
    });
    previousEnd = time + point.seconds * 1000;
  }
  return rows;
}

function Trend({ series, points }: { series: TelemetrySeries; points: TelemetryPoint[] }) {
  const t = useTranslations("telemetry");
  const locale = useLocale();
  const [metric, setMetric] = useState<Metric | "wan">("wan");
  const [selected, setSelected] = useState("");
  const first = points[0];
  const name = first.interfaces.find(i => i.name === selected)?.name ?? first.interfaces[0].name;
  const links = points.map(p => p.interfaces.find(i => i.name === name)!);
  const rows = makeTrend(points, name, metric);
  const chartValue = (n: number) => metric === "wan" ? rate(n) : gauge(n, metric);
  const labels = metric === "wan" ? [t("download"), t("upload")] : [t("average"), t("peak")];
  const total = (dir: "download" | "upload") => {
    const sum = links.reduce((n, link) => n + (link[dir] ?? 0), 0);
    return links.some(i => i[dir] !== null) && Number.isSafeInteger(sum) ? formatBytes(sum) : "—";
  };
  const duration = links.reduce((n, i) => n + i.durationMs, 0);
  return (
    <section className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="break-all font-medium">{first.agentId} · {t(first.location)}</span>
        {first.interfaces.map(i => <Button key={i.name} size="sm" variant={name === i.name ? "secondary" : "ghost"}
          onClick={() => setSelected(i.name)}>{i.name}</Button>)}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {(["download", "upload"] as const).map(d => {
          const peak = links.reduce((max, i) => Math.max(max, (d === "download" ? i.peakDownloadRate : i.peakUploadRate) ?? -1), -1);
          return <div key={d} className="rounded-lg bg-muted/60 p-3">
            {t(d)} <strong className="text-base">{total(d)}</strong>
            <div className="text-muted-foreground">{t("peak")} · {rate(peak < 0 ? null : peak)}</div>
          </div>;
        })}
      </div>
      <div className="text-xs text-muted-foreground">{t("coverage", { seconds: Math.round(duration / 1000), expected: series.expectedMinutes * 60 })}</div>
      <div className="flex flex-wrap gap-1">
        {(["wan", ...gauges] as const).map(key => (
          <Button variant={metric === key ? "secondary" : "ghost"} size="sm" key={key} onClick={() => setMetric(key)}>{t(key)}</Button>
        ))}
      </div>
      {metric !== "wan" && (() => {
        const items = points.map(p => p.gauges[metric]);
        const ms = items.reduce((n, i) => n + i.durationMs, 0);
        const average = ms ? items.reduce((n, i) => n + (i.average ?? 0) * i.durationMs, 0) / ms : null;
        const peak = items.reduce<number | null>((n, i) => i.peak === null ? n : Math.max(n ?? i.peak, i.peak), null);
        return <p>{t("average")} {gauge(average, metric)} · {t("peak")} {gauge(peak, metric)} · {t("coverage", { seconds: Math.round(ms / 1000), expected: series.expectedMinutes * 60 })}</p>;
      })()}
      <div className="flex gap-4 text-xs">
        {labels.map((label, i) => <span key={label} className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ background: i ? "var(--chart-2)" : "var(--chart-1)" }} />{label}
        </span>)}
      </div>
      {rows.some(row => row.main !== null || row.extra !== null) ?
        <div className="h-52 min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 6, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis type="number" scale="time" dataKey="time" domain={["dataMin", "dataMax"]} minTickGap={36} tick={{ fontSize: 11, fill: "currentColor" }}
                tickFormatter={value => new Date(value).toLocaleString(locale, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} />
              <YAxis width={86} tick={{ fontSize: 11, fill: "currentColor" }} tickFormatter={chartValue} />
              <Tooltip labelFormatter={v => new Date(Number(v)).toLocaleString(locale)} formatter={n => chartValue(Number(n))}
                contentStyle={{ background: "var(--popover)", borderColor: "var(--border)", borderRadius: 10 }} />
              {["main", "extra"].map((key, i) => <Line key={key} dataKey={key} name={labels[i]} isAnimationActive={false}
                stroke={i ? "var(--chart-2)" : "var(--chart-1)"} strokeWidth={2} dot={rows.length < 80} />)}
            </LineChart>
          </ResponsiveContainer>
        </div> : <p className="text-muted-foreground">{t("no_samples")}</p>}
    </section>
  );
}

function SystemPanel({ backendId: id, timeRange, autoRefresh }: Required<Props>) {
  const t = useTranslations("telemetry");
  const locale = useLocale();
  const auth = useAuthState();
  const [preset, setPreset] = useState(0);
  const end = Date.parse(timeRange.end);
  const from = new Date(end);
  if (preset === -1) { from.setDate(1); from.setHours(0, 0, 0, 0); }
  else from.setDate(from.getDate() - preset);
  const range = preset && Number.isFinite(end) ? { start: from.toISOString(), end: new Date(end).toISOString() } : timeRange;
  const latest = useQuery({
    queryKey: telemetryKeys.latest(id), queryFn: ({ signal }) => api.getTelemetryLatest(id, signal),
    refetchInterval: autoRefresh ? 15000 : false, enabled: !auth.data?.showcaseMode,
  });
  const series = useQuery({
    queryKey: telemetryKeys.series(id, range), queryFn: ({ signal }) => api.getTelemetrySeries(id, range, signal),
    refetchInterval: autoRefresh ? 60000 : false, enabled: !auth.data?.showcaseMode,
  });
  const point = latest.data?.point;
  const data = series.data;
  const groups = new Map<number, TelemetryPoint[]>();
  for (const item of data?.points ?? []) {
    const batch = groups.get(item.bindingRevision) ?? [];
    batch.push(item);
    groups.set(item.bindingRevision, batch);
  }
  if (auth.data?.showcaseMode) return <p>{t("restricted")}</p>;
  return (
    <div className="grid min-w-0 gap-4">
      <Card>
        <CardHeader>
          <CardTitle>{t("now")} · {latest.data && t(latest.data.state)}</CardTitle>
          <CardDescription>{point && [t(point.location), point.agentId, stamp(point.observedAt, locale)].join(" · ")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {latest.isLoading ? <div role="status" className="h-28 animate-pulse rounded-xl bg-muted p-3">{t("loading")}</div> : latest.isError ?
            <Button variant="outline" onClick={() => latest.refetch()}>{t("retry")}</Button> : point ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">{point.interfaces.map(i => <LinkRate key={i.name} link={i} />)}</div>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {gauges.map(k => <div key={k}><p className="text-muted-foreground">{t(k)}</p>
                    <strong className="text-lg tabular-nums">{gauge(point.gauges[k].current, k)}</strong></div>)}
                </div>
                <p className="text-xs text-muted-foreground">{t("dropped", { count: latest.data?.dropped ?? 0 })}</p>
              </>
            ) : <p>{t("empty")}</p>}
          {latest.data?.sync.enabled && <p>{t("sync", { count: latest.data.sync.pending, at: latest.data.sync.syncedAt ? stamp(latest.data.sync.syncedAt, locale) : "—" })}</p>}
          {auth.data?.enabled ? <TelemetryBindingForm id={id} /> : <p className="text-muted-foreground">{t("enableLogin")}</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("history")}</CardTitle>
          <CardDescription>{t("sourceHint")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-1">
            {[0, 7, 30, 90, -1].map(days => <Button key={days} size="sm" variant={preset === days ? "secondary" : "ghost"}
              onClick={() => setPreset(days)}>
              {days === 0 ? t("selected") : days < 0 ? t("month") : t("days", { days })}
            </Button>)}
          </div>
          {series.isLoading ? <div role="status" className="h-64 animate-pulse rounded-xl bg-muted p-3">{t("loading")}</div> : series.isError ?
            <Button variant="outline" onClick={() => series.refetch()}>{t("retry")}</Button> : data && (
              <>
                <div className="space-y-1 text-xs text-muted-foreground">
                  <p>{t("retention", { ...data.retention })} · {t(data.source)}</p>
                  {data.effective && <p>{stamp(data.effective.start, locale)} – {stamp(data.effective.end, locale)}</p>}
                  {data.reasons.length > 0 && <p>{data.reasons.map(r => t(r)).join(" · ")}</p>}
                </div>
                {[...groups].map(([key, points]) => <Trend key={key} points={points} series={data} />)}
              </>
            )}
        </CardContent>
      </Card>
    </div>
  );
}

export function SystemOverview({ backendId, timeRange, autoRefresh }: Props) {
  const t = useTranslations("telemetry");
  if (!backendId) return <p className="p-4 text-muted-foreground">{t("chooseGateway")}</p>;
  return <SystemPanel key={backendId} backendId={backendId} timeRange={timeRange} autoRefresh={autoRefresh} />;
}
