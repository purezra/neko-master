"use client";

import { createContext, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { AlertTriangle, Settings2 } from "lucide-react";
import { observationBoundary } from "@neko-master/shared";
import { ObservationSettings } from "@/components/features/backend/observation-scope";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api, type Backend, type TimeRange } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getComparisonWindows, getTrafficChange } from "@/lib/comparison";
import { periodBoundary } from "@/lib/gateway-health";
import { useStableTimeRange } from "@/lib/hooks/use-stable-time-range";
import { getComparisonQueryKey, observationKeys, qualityKeys } from "@/lib/stats-query-keys";
import { formatBytes } from "@/lib/utils";
import { DeviceLeaders, LiveSummary } from "./device-leaders";
import { EgressBreakdown } from "./egress-breakdown";
import { LayoutSettings, useOverviewLayout, type ModuleId } from "./overview-layout";
import { QuotaPanel } from "./quota-forecast";
import { SourceComparison } from "./source-comparison";

// undefined means the period is still loading. null is a settled, unverified boundary.
export const PeriodBoundaryContext = createContext<number[] | null | undefined>(null);
interface Props {
  backends: Backend[];
  selected: Backend[];
  timeRange: TimeRange;
  historical: boolean;
  autoRefresh: boolean;
  onNavigate: (tab: string, id?: number) => void;
  children: ReactNode;
}

export function DashboardOverview(props: Props) {
  const { authState } = useAuth();
  if (!props.selected.length || authState?.showcaseMode) return props.children;
  return <Overview {...props} />;
}

const severity = { critical: 0, warning: 1, info: 2 };
function Overview({ backends, selected, timeRange, historical, autoRefresh, onNavigate, children }: Props) {
  const t = useTranslations("observations");
  const q = useTranslations("quality");
  const layout = useOverviewLayout();
  const [editing, setEditing] = useState(false);
  const classic = layout.layout.classic;
  const ids = selected.map(b => b.id);
  const stable = useStableTimeRange(timeRange, { roundToMinute: !historical });
  const range = stable && stable.start < stable.end ? stable : timeRange;
  const asOf = historical ? range.end : undefined;
  const refresh = autoRefresh && !historical;
  const interval = refresh ? 30_000 : false as const;
  const scope = useQuery({
    queryKey: observationKeys.scope(range), queryFn: ({ signal }) => api.getObservations(range, signal),
    staleTime: 30_000, refetchInterval: autoRefresh ? 60_000 : false, retry: false,
  });
  const scopes = scope.isError ? [] : scope.data?.scopes ?? [];
  const boundary = observationBoundary(ids, scopes);
  const historicalIds = scope.isPending ? undefined
    : periodBoundary(ids, !scope.isError && scope.data ? scope.data.topology : [], Date.parse(range.start));
  const current = useQueries({ queries: ids.map(id => ({
    queryKey: observationKeys.live(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.getLive(id, signal), enabled: !classic,
    refetchInterval: autoRefresh ? 2000 : false as const, retry: false, gcTime: 60_000,
  })) });
  const live = current.map(r => r.isError ? undefined : r.data);
  const quotas = useQueries({ queries: ids.map(id => ({
    queryKey: observationKeys.quotas(id, asOf), queryFn: ({ signal }: { signal: AbortSignal }) => api.getQuotas(id, asOf, signal), enabled: !classic,
    staleTime: 60_000,
    refetchInterval: refresh && layout.visible.includes("quota") ? 300_000 : false as const, retry: false,
  })) });
  const forecasts = quotas.flatMap(r => r.isError ? [] : r.data ?? []);
  const qualityRange = {
    start: new Date(Math.max(Date.parse(range.start), Date.parse(range.end) - 31 * 86400_000)).toISOString(), end: range.end,
  };
  const events = useQueries({ queries: ids.map(id => ({
    queryKey: qualityKeys.events(id, qualityRange),
    queryFn: ({ signal }: { signal: AbortSignal }) => api.getQualityEvents(id, qualityRange, undefined, undefined, signal),
    enabled: !classic, refetchInterval: interval, retry: false,
  })) });
  const quality = useQueries({ queries: ids.map(id => ({
    queryKey: qualityKeys.summary(id, qualityRange),
    queryFn: ({ signal }: { signal: AbortSignal }) => api.getQualitySummary(id, qualityRange, signal),
    enabled: !classic && layout.visible.includes("quality"), refetchInterval: interval, retry: false,
  })) });
  if (classic) return <div className="space-y-4">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-sm font-medium">{t("classic")}</h2>
      <LayoutSettings {...layout} />
    </div>
    {!scope.isPending && !historicalIds && <p className="text-xs text-muted-foreground">{t("changed")}</p>}
    <PeriodBoundaryContext.Provider value={historicalIds}>{children}</PeriodBoundaryContext.Provider>
  </div>;
  const active = events.flatMap(r => r.isError ? [] : r.data?.items.filter(e => e.notify && !e.resolvedAt && !e.acknowledgedAt) ?? [])
    .sort((a, b) => severity[a.severity] - severity[b.severity] || b.lastAt.localeCompare(a.lastAt));
  const failed = [scope, ...current, ...events, ...quotas, ...quality].filter(r => r.isError);
  const modules: Record<ModuleId, ReactNode> = {
    history: <PeriodBoundaryContext.Provider value={historicalIds}>
      <h2 className="mb-3 text-sm font-medium text-muted-foreground">{t("history")}</h2>
      {children}
    </PeriodBoundaryContext.Provider>,
    leaders: <DeviceLeaders backends={selected} live={live} pending={current.some(r => r.isPending)} onNavigate={onNavigate} />,
    egress: <EgressBreakdown backendIds={ids} timeRange={range} autoRefresh={refresh} />,
    quota: <QuotaPanel rows={forecasts} backends={selected} pending={quotas.some(r => r.isPending)} asOf={asOf} />,
    sources: <SourceComparison backends={selected} range={range} />,
    quality: <Card>
      <CardHeader><CardTitle className="text-base">{t("quality")}</CardTitle></CardHeader>
      <CardContent className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4">
        {selected.map((b, i) => {
          const info = quality[i];
          const page = events[i];
          return <div key={b.id} className="min-w-0 space-y-2 rounded-lg border p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate font-medium">{b.name}</h3>
              <Button size="sm" variant="outline" onClick={() => onNavigate("quality", b.id)}>{t("details")}</Button>
            </div>
            {info.isError || !info.data ? <p>{t(info.isError ? "error" : "loading")}</p>
              : !info.data.groups.length ? <p className="text-xs text-muted-foreground">{q("empty")}</p>
              : info.data.groups.slice(0, 4).map(group => <div key={JSON.stringify([group.last.targetId, group.last.pathId, group.last.revision])}
                className="flex flex-wrap justify-between gap-1 text-xs">
                <span className="break-all">{group.last.targetId} · {q(group.last.vantage)}</span>
                <span>{q("availability")} {group.availability === null ? "—" : `${(100 * group.availability).toFixed(1)}%`} · {q("p95")} {group.p95?.toFixed(0) ?? "—"}</span>
              </div>)}
            <button className="block text-left text-xs text-primary hover:underline" onClick={() => onNavigate("events", b.id)}>
              {q("history")} · {page.isError || !page.data ? t(page.isError ? "error" : "loading") : q("active", { count: page.data.active })}
            </button>
            {!page.isError && page.data?.items.slice(0, 3).map(e => <p key={e.id} className="text-xs text-muted-foreground">
              {q(`rule.${e.ruleId}`)} · {q(`state.${e.state}`)} · {new Date(e.lastAt).toLocaleString()}
            </p>)}
          </div>;
        })}
      </CardContent>
    </Card>,
  };
  return <div className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-auto text-base font-semibold max-[420px]:w-full">{t(autoRefresh ? "live" : "frozen")}</h2>
      <Button size="sm" variant="outline" disabled={!scopes.length || quotas.some(r => r.isLoading)} onClick={() => setEditing(true)}><Settings2 />{t("settings")}</Button>
      <LayoutSettings {...layout} />
    </div>
    <LiveSummary backends={selected} live={live} ids={boundary.ids} onNavigate={onNavigate} />
    {!historical && <TodayComparison backends={selected} range={range} onNavigate={onNavigate} />}
    {!scope.isPending && (boundary.unverified || !historicalIds) && <p className="text-xs text-muted-foreground">
      {t(boundary.unverified ? "overlap" : "changed")}
    </p>}
    {!!failed.length && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 p-3 text-sm" role="alert">
      <span>{t("failed", { count: failed.length })}</span>
      <Button size="sm" variant="outline" onClick={() => failed.forEach(r => void r.refetch())}>{t("retry")}</Button>
    </div>}
    {active.length > 0 && <section className="rounded-xl border border-amber-500/50 bg-amber-500/5 px-4 py-3 text-sm dark:border-amber-400/40 dark:bg-amber-400/5">
      <h2 className="mb-1 flex items-center gap-2 font-medium"><AlertTriangle className="size-4" />{t("attention", { count: active.length })}</h2>
      {active.slice(0, 3).map((event, i) => <button key={event.id}
        className={`w-full break-all py-1 text-left hover:underline ${i ? "hidden sm:block" : "block"}`}
        onClick={() => onNavigate("events", event.backendId)}>
        {q(`severity.${event.severity}`)} · {selected.find(b => b.id === event.backendId)?.name} · {q(`rule.${event.ruleId}`)}
        {event.uncertain ? ` · ${q("uncertain")}` : ""}
      </button>)}
    </section>}
    <div className="grid min-w-0 gap-4 md:grid-cols-2">
      {layout.visible.map(id => <div key={id} className={layout.visible.includes("leaders") && layout.visible.includes("egress")
        && (id === "leaders" || id === "egress") && Math.abs(layout.visible.indexOf("leaders") - layout.visible.indexOf("egress")) === 1
        ? "min-w-0 [&>div]:h-full" : "min-w-0 md:col-span-2"}>{modules[id]}</div>)}
    </div>
    {editing && <ObservationSettings scopes={scopes} backends={backends} selectedIds={ids} forecasts={forecasts} close={() => setEditing(false)} />}
  </div>;
}

function TodayComparison({ backends, range, onNavigate }: Pick<Props, "backends" | "onNavigate"> & { range: TimeRange }) {
  const t = useTranslations("observations");
  const windows = getComparisonWindows("today", range, Date.parse(range.end));
  const queries = useQueries({ queries: backends.map(b => ({
    queryKey: getComparisonQueryKey(b.id, windows?.current, windows?.baseline),
    queryFn: () => api.getTrafficComparison(b.id, windows!.current, windows!.baseline),
    enabled: !!windows, staleTime: 60_000, retry: false,
  })) });
  if (!windows) return null;
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
    <span>{t("comparison", { time: new Date(windows.current.end).toLocaleTimeString() })}</span>
    {queries.map(({ data, isError }, index) => {
      const b = backends[index];
      const now = data && data.current.totalDownload + data.current.totalUpload;
      const before = data && data.baseline.totalDownload + data.baseline.totalUpload;
      const change = now != null && before != null ? getTrafficChange(now, before).percent : null;
      return <button key={b.id} className="max-w-full truncate hover:underline" onClick={() => onNavigate("comparison", b.id)}>
        {b.name} · {isError || now == null ? "—" : formatBytes(now)} {isError || change == null ? "" : `${change > 0 ? "+" : ""}${change.toFixed(1)}%`}
      </button>;
    })}
  </div>;
}
