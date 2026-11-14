"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { Activity, ArrowRight, ChevronRight, RefreshCw, X } from "lucide-react";
import { api } from "@/lib/api";
import { airportKeys } from "@/lib/stats-query-keys";
import { airportValue, getAirportDailyPoints, type AirportDailyPoint } from "@/lib/airport-usage";
import { cn, formatBytes } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Selection = { backendId: number; provider: string; from: AirportDailyPoint; to: AirportDailyPoint };
const PALETTES = { light: ["#be185d", "#0369a1"], dark: ["#f472b6", "#38bdf8"] };

function AirportUsageDialog({ selection, onClose }: { selection: Selection; onClose: () => void }) {
  const t = useTranslations("airportUsage");
  const locale = useLocale();
  const range = { start: selection.from.observedAt, end: selection.to.observedAt };
  const query = useQuery({ queryKey: airportKeys.usage(selection.backendId, selection.provider, range),
    queryFn: () => api.getAirportUsageDetail(selection.backendId, selection.provider, range), staleTime: 60_000 });
  const date = (value: string) => new Date(value).toLocaleString(locale, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const data = query.data;
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent showCloseButton={false} className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
      <DialogHeader className="pr-8 text-left">
        <DialogTitle>{t("detailTitle", { provider: selection.provider })}</DialogTitle>
        <DialogDescription>{date(range.start)} → {date(range.end)}</DialogDescription>
      </DialogHeader>
      <Button variant="ghost" size="icon" className="absolute right-3 top-3" aria-label={t("close")} onClick={onClose}><X className="h-4 w-4" /></Button>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-4"><p className="text-xs text-muted-foreground">{t("quotaConsumed")}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{selection.to.consumed === null ? t("unavailable") : formatBytes(selection.to.consumed)}</p></div>
        <div className="rounded-xl border border-border bg-muted/30 p-4"><p className="text-xs text-muted-foreground">{t("observedTraffic")}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{data ? formatBytes(data.totalBytes) : "—"}</p></div>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{t("attributionHint")}</p>
      {selection.to.breakBefore && <p className="text-xs text-amber-700 dark:text-amber-400">{t("resetHint")}</p>}
      {query.isError ? <div role="alert" className="space-y-3 rounded-xl border border-border p-5"><p className="text-sm text-destructive">{t("detailError")}</p><Button variant="outline" onClick={() => void query.refetch()}>{t("retry")}</Button></div>
        : !data ? <div className="h-48 animate-pulse rounded-xl bg-muted" aria-label={t("loading")} aria-busy="true" />
        : <>
          <p className="text-xs text-muted-foreground">{t("actualRange", { start: date(data.start), end: date(data.end) })}</p>
          {data.excludedNodes > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">{t("excludedNodes", { count: data.excludedNodes })}</p>}
          {!data.rows.length ? <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t("noDetails")}</p> : <div className="overflow-hidden rounded-xl border border-border">
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem] gap-3 bg-muted/40 px-4 py-3 text-xs text-muted-foreground sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]"><span>{t("domain")}</span><span>{t("device")}</span><span className="text-right">{t("traffic")}</span></div>
            <div className="divide-y divide-border">{data.rows.map(row => <div key={`${row.domain}:${row.sourceIP}`} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem] items-center gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]">
              <div className="min-w-0"><p className="break-all text-sm font-medium">{row.domain || t("unknownDomain")}</p><div className="mt-2 h-1 rounded-full bg-muted"><div className="h-full rounded-full bg-primary/65" style={{ width: `${row.bytes / Math.max(1, data.rows[0].bytes) * 100}%` }} /></div></div>
              <div className="min-w-0 break-all"><p className="text-sm">{row.displayName || row.sourceIP || t("unknownDevice")}</p>{row.displayName && <p className="mt-0.5 text-xs text-muted-foreground">{row.sourceIP}</p>}<p className="mt-1 text-xs text-muted-foreground">{row.groupName || t("unassigned")}</p></div>
              <div className="text-right tabular-nums"><p className="text-xs font-medium sm:text-sm">{formatBytes(row.bytes)}</p><p className="mt-1 text-xs text-muted-foreground">{data.totalBytes ? (row.bytes / data.totalBytes * 100).toFixed(1) : 0}%</p></div>
            </div>)}</div>
          </div>}
          <p className="text-xs leading-relaxed text-muted-foreground">{t("rankingHint")}</p>
        </>}
    </DialogContent>
  </Dialog>;
}

export function AirportUsageTrend({ backendId, anchor, autoRefresh }: { backendId: number; anchor: string; autoRefresh: boolean }) {
  const t = useTranslations("airportUsage");
  const locale = useLocale();
  const { resolvedTheme } = useTheme();
  const colors = PALETTES[resolvedTheme === "dark" ? "dark" : "light"];
  const [mode, setMode] = useState<"remaining" | "used">("remaining");
  const [days, setDays] = useState(7);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const range = useMemo(() => {
    const timestamp = Date.parse(anchor);
    // A stable five-minute query window includes the observation fetched during this request.
    const end = Math.floor(timestamp / 300000) * 300000 + 299999;
    const start = new Date(end); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - days + 1);
    return { start: start.toISOString(), end: new Date(end).toISOString() };
  }, [anchor, days]);
  const query = useQuery({ queryKey: airportKeys.history(backendId, range), queryFn: () => api.getAirportUsageHistory(backendId, range),
    staleTime: 60_000, refetchInterval: autoRefresh ? 300_000 : false });
  const providers = useMemo(() => (query.data?.providers ?? []).map(provider => ({ ...provider,
    points: getAirportDailyPoints(provider.snapshots, new Date().getTimezoneOffset()) })), [query.data]);
  const defaults = [...providers].sort((a, b) => Number(/^airport[12]$/i.test(b.name)) - Number(/^airport[12]$/i.test(a.name))).slice(0, 2).map(provider => provider.name);
  const names = chosen === null ? defaults : chosen.filter(name => providers.some(provider => provider.name === name));
  const visible = names.flatMap(name => { const provider = providers.find(item => item.name === name); return provider ? [provider] : []; });
  const dateLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(locale, { month: "2-digit", day: "2-digit" });
  const open = (provider: string, points: AirportDailyPoint[], index: number) => setSelection({ backendId, provider, from: points[index - 1], to: points[index] });
  const allDays = [...new Set(visible.flatMap(provider => provider.points.map(point => point.day)))].sort();
  const values = visible.flatMap(provider => provider.points.map(point => airportValue(point, mode))).filter((value): value is number => value !== null);
  const max = Math.max(1, ...values) * 1.1;
  const x = (day: string) => 85 + (allDays.length < 2 ? 0.5 : allDays.indexOf(day) / (allDays.length - 1)) * 870;
  const y = (value: number) => 225 - value / max * 190;
  const hasValues = values.length > 0;

  return <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-xs">
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-4 py-5 sm:px-6">
      <div><h3 className="flex items-center gap-2 text-base font-semibold"><Activity className="h-4 w-4 text-primary" />{t("title")}</h3><p className="mt-2 max-w-2xl text-xs leading-relaxed text-muted-foreground">{t("description")}</p></div>
      <div className="flex flex-wrap gap-2">
        <Tabs value={String(days)} onValueChange={value => setDays(Number(value))}><TabsList><TabsTrigger value="7">{t("days", { count: 7 })}</TabsTrigger><TabsTrigger value="30">{t("days", { count: 30 })}</TabsTrigger></TabsList></Tabs>
        <Tabs value={mode} onValueChange={value => setMode(value as typeof mode)}><TabsList><TabsTrigger value="remaining">{t("remaining")}</TabsTrigger><TabsTrigger value="used">{t("used")}</TabsTrigger></TabsList></Tabs>
      </div>
    </div>
    <CardContent className="space-y-4 p-4 sm:p-6">
      {query.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-destructive">{t("error")}</p><Button variant="outline" onClick={() => void query.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{t("retry")}</Button></div>
        : !query.data ? <div className="h-72 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label={t("loading")} />
        : !query.data.supported ? <p className="py-8 text-center text-sm text-muted-foreground">{t("unsupported")}</p>
        : <>
          {query.data.refreshFailed && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-400"><p>{t("refreshFailed")}</p><Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t("retry")}</Button></div>}
          {!providers.length ? <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t("empty")}</p> : <>
            <div className="flex flex-wrap items-center gap-2" aria-label={t("chooseProviders")}>{providers.map(provider => {
              const index = names.indexOf(provider.name);
              return <Button key={provider.name} size="sm" variant={index >= 0 ? "secondary" : "outline"} aria-pressed={index >= 0}
                onClick={() => setChosen(index >= 0 ? names.filter(name => name !== provider.name) : [...names.slice(-1), provider.name])}>
                <span className="mr-2 h-2 w-2 rounded-full" style={{ backgroundColor: index >= 0 ? colors[index] : "var(--muted-foreground)" }} />{provider.name}
              </Button>;
            })}<span className="text-[11px] text-muted-foreground">{t("chooseHint")}</span></div>
            <div className="grid gap-3 sm:grid-cols-2">{visible.map((provider, index) => {
              const latest = provider.points.at(-1)!;
              const value = airportValue(latest, mode);
              return <div key={provider.name} className="rounded-xl border border-border bg-muted/20 p-4">
                <p className="flex items-center gap-2 text-sm font-medium"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: colors[index] }} />{provider.name}</p>
                <div className="mt-2 flex flex-wrap items-baseline gap-2"><span className="text-2xl font-semibold tabular-nums">{value === null ? t("unavailable") : formatBytes(value)}</span><span className="text-xs text-muted-foreground">{t(mode)}</span></div>
                <p className="mt-2 text-[11px] text-muted-foreground">{t("sampledAt", { time: new Date(latest.observedAt).toLocaleString(locale) })}</p>
                {value === null && <p className="mt-1 text-xs text-muted-foreground">{t("noQuota")}</p>}
              </div>;
            })}</div>
            {!visible.length ? <p className="py-8 text-center text-sm text-muted-foreground">{t("chooseProviders")}</p> : <>
              {hasValues ? <div className="overflow-x-auto rounded-xl border border-border/70 bg-muted/10">
                <svg viewBox="0 0 1000 270" className="w-full min-w-[600px]" role="group" aria-label={t("chartLabel", { mode: t(mode) })}>
                  {[0, 0.25, 0.5, 0.75, 1].map(fraction => <g key={fraction}><line x1="85" x2="955" y1={y(max * fraction)} y2={y(max * fraction)} stroke="var(--border)" strokeDasharray="4 5" /><text x="72" y={y(max * fraction) + 4} textAnchor="end" fill="var(--muted-foreground)" fontSize="11">{formatBytes(max * fraction)}</text></g>)}
                  {allDays.filter((_, index) => allDays.length <= 8 || index % Math.ceil(allDays.length / 7) === 0 || index === allDays.length - 1).map(day => <text key={day} x={x(day)} y="252" textAnchor="middle" fill="var(--muted-foreground)" fontSize="11">{dateLabel(day)}</text>)}
                  {visible.map((provider, providerIndex) => <g key={provider.name}>
                    {provider.points.map((point, index) => {
                      const current = airportValue(point, mode);
                      const previous = index ? airportValue(provider.points[index - 1], mode) : null;
                      const label = index ? t("segmentLabel", { provider: provider.name, start: dateLabel(provider.points[index - 1].day), end: dateLabel(point.day), traffic: point.consumed === null ? t("unavailable") : formatBytes(point.consumed) }) : provider.name;
                      return <g key={point.observedAt}>
                        {index > 0 && current !== null && previous !== null && <g role="button" tabIndex={0} aria-label={label} className="cursor-pointer outline-none focus-visible:opacity-60"
                          onClick={() => open(provider.name, provider.points, index)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(provider.name, provider.points, index); } }}>
                          <title>{label}</title>
                          {!point.breakBefore && <line x1={x(provider.points[index - 1].day)} y1={y(previous)} x2={x(point.day)} y2={y(current)} stroke={colors[providerIndex]} strokeWidth="3" />}
                          <line x1={x(provider.points[index - 1].day)} y1={y(previous)} x2={x(point.day)} y2={y(current)} stroke="transparent" strokeWidth="22" />
                        </g>}
                        {current !== null && <circle cx={x(point.day)} cy={y(current)} r="4" fill={colors[providerIndex]}><title>{provider.name} · {dateLabel(point.day)} · {formatBytes(current)}</title></circle>}
                      </g>;
                    })}
                  </g>)}
                </svg>
              </div> : <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">{t("noQuota")}</p>}
              <div className="grid gap-4 sm:grid-cols-2">{visible.map((provider, providerIndex) => {
                const peak = Math.max(0, ...provider.points.map(point => point.consumed ?? 0));
                return <div key={provider.name} className="min-w-0 space-y-2">
                <h4 className="text-xs font-semibold" style={{ color: colors[providerIndex] }}>{t("segments", { provider: provider.name })}</h4>
                {provider.points.length < 2 ? <p className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">{t("collecting")}</p> : <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">{provider.points.slice(1).map((point, index) => <button key={point.observedAt} type="button" className={cn("flex w-full items-center justify-between gap-2 rounded-lg border border-border px-3 py-2.5 text-left text-xs transition-colors hover:border-primary/40 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
                  aria-label={t("segmentLabel", { provider: provider.name, start: dateLabel(provider.points[index].day), end: dateLabel(point.day), traffic: point.consumed === null ? t("unavailable") : formatBytes(point.consumed) })}
                  onClick={() => open(provider.name, provider.points, index + 1)}>
                  <span className="inline-flex flex-wrap items-center gap-1.5 tabular-nums">{dateLabel(provider.points[index].day)}<ArrowRight className="h-3 w-3 text-muted-foreground" />{dateLabel(point.day)}</span>
                  <span className="inline-flex flex-wrap items-center justify-end gap-1 text-right font-medium tabular-nums">{point.consumed !== null && point.consumed > 0 && point.consumed === peak && <span className="mr-1 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">{t("peak")}</span>}{point.consumed === null ? <span className="text-muted-foreground">{t("discontinuous")}</span> : formatBytes(point.consumed)}<ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /></span>
                </button>)}</div>}
              </div>;
              })}</div>
            </>}
          </>}
          <p className="text-xs leading-relaxed text-muted-foreground">{t("historyHint")}</p>
        </>}
    </CardContent>
    {selection?.backendId === backendId && <AirportUsageDialog key={`${selection.provider}:${selection.from.observedAt}:${selection.to.observedAt}`} selection={selection} onClose={() => setSelection(null)} />}
  </Card>;
}
