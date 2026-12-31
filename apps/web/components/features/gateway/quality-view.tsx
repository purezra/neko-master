"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Activity, ChevronDown, RefreshCw } from "lucide-react";
import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { QualityMetrics, QualityTarget } from "@neko-master/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { qualityKeys } from "@/lib/stats-query-keys";
import { QualityState, useQualityFormat, useQualityWindow, type QualityProps } from "./quality-common";

function TargetEditor({ target, listening }: { target: QualityTarget; listening: boolean }) {
  const t = useTranslations("quality");
  const client = useQueryClient();
  const [draft, setDraft] = useState(target);
  const save = useMutation({
    mutationFn: api.saveQualityTarget,
    onSettled: () => client.invalidateQueries({ queryKey: qualityKeys.all(target.backendId) }),
  });
  const run = useMutation({
    mutationFn: api.runQualityCheck,
    onSuccess: () => {
      window.setTimeout(() => void client.invalidateQueries({ queryKey: qualityKeys.all(target.backendId) }), 5500);
    },
  });
  return <form className="grid min-w-0 gap-3 border-t py-3" onSubmit={e => { e.preventDefault(); save.mutate(draft); }}>
    <label className="flex min-w-0 items-center gap-2 font-medium">
      <input type="checkbox" checked={draft.enabled} onChange={e => setDraft({ ...draft, enabled: e.target.checked })} />
      <span className="min-w-0 break-all">{target.label} · {target.kind.toUpperCase()} · {target.targetId}</span>
    </label>
    <div className="grid gap-2 sm:grid-cols-3">
      {(["intervalSeconds", "expected", "latencyFloorMs"] as const).map(key => key === "expected" && target.kind === "dns" ? null :
        <label key={key} className="grid min-w-0 gap-1 text-xs text-muted-foreground">
          {t(key)}
          <Input required type="number" className="text-foreground" min={key === "expected" ? 200 : key === "intervalSeconds" ? 60 : 10}
            max={key === "expected" ? 599 : key === "intervalSeconds" ? 3600 : 60000}
            value={draft[key] || ""} onChange={e => setDraft({ ...draft, [key]: Number(e.target.value) })} />
        </label>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" disabled={save.isPending || run.isPending}>{t("save")}</Button>
      <Button type="button" size="sm" variant="outline" disabled={!listening || !target.enabled || run.isPending || save.isPending}
        onClick={() => run.mutate(target)}>{t("check")}</Button>
      <span role="status" className="text-xs text-muted-foreground">
        {save.isError ? t("saveError") : run.isError ? t("busy") : run.isSuccess ? t("accepted") : ""}
      </span>
    </div>
  </form>;
}

function Trend({ group, timeRange, autoRefresh }: QualityProps & { group: QualityMetrics }) {
  const t = useTranslations("quality");
  const { date } = useQualityFormat();
  const { backendId, pathId, targetId, revision } = group.last;
  const { ref, refetchInterval } = useQualityWindow(autoRefresh);
  const span = Date.parse(timeRange.end) - Date.parse(timeRange.start);
  const bucket = span <= 86_400_000 ? 900 : span <= 604_800_000 ? 3600 : 10800;
  const query = useQuery({
    queryKey: qualityKeys.series(backendId, timeRange, pathId, targetId, revision, bucket),
    queryFn: ({ signal }) => api.getQualitySeries(backendId, timeRange, pathId, targetId, revision, bucket, signal),
    refetchInterval,
  });
  if (query.isError) return <QualityState retry={query.refetch} />;
  if (!query.data) return <QualityState />;
  const { points, markers, errors } = query.data;
  if (!points.length) return <QualityState empty={t("empty")} />;
  const bins = new Map(points.map(p => [Date.parse(p.at), p.metrics]));
  const interval = bucket * 1000;
  const data = [];
  for (let at = Math.floor(Date.parse(timeRange.start) / interval) * interval; at < Date.parse(timeRange.end); at += interval) {
    const m = bins.get(at);
    data.push({ at, p95: m?.p95 ?? null, availability: m?.availability == null ? null : Math.round(m.availability * 1000) / 10 });
  }
  return <div ref={ref} className="grid min-w-0 gap-2 border-t pt-3 text-xs">
    <p>{t("trend")}</p>
    <div className="h-44 min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ left: -22, right: -22, top: 10 }}>
          <XAxis dataKey="at" type="number" domain={["dataMin", "dataMax"]} hide />
          <YAxis yAxisId="time" width={58} tick={{ fill: "currentColor" }} />
          <YAxis yAxisId="rate" width={58} orientation="right" domain={[0, 100]} tick={{ fill: "currentColor" }} />
          <Tooltip labelFormatter={v => date(new Date(Number(v)).toISOString())}
            contentStyle={{ background: "var(--popover)", borderColor: "var(--border)", borderRadius: 8 }} />
          {Array.from(new Set([...markers, ...errors].map(m => Math.floor(Date.parse(m.at) / interval) * interval))).map(at =>
            <ReferenceLine key={at} x={at}
            yAxisId="time" stroke="var(--destructive)" strokeDasharray="3 3" />)}
          <Line yAxisId="time" name={t("p95")} dataKey="p95" dot={{ r: 1.5 }} stroke="var(--chart-1)" isAnimationActive={false} />
          <Line yAxisId="rate" name={t("availability")} dataKey="availability" unit="%" dot={{ r: 1.5 }} stroke="var(--chart-2)" isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
    <div className="flex flex-wrap justify-between gap-2 text-muted-foreground"><span>{date(timeRange.start)}</span><span>{date(timeRange.end)}</span></div>
    {markers.length > 0 && <div className="max-h-32 overflow-auto">{markers.map((m, i) =>
      <p key={i}>{date(m.at)} · {t(`rule.${m.ruleId}`)} · {t(`change.${m.change}`)}</p>)}</div>}
    {errors.length > 0 && <div className="max-h-32 overflow-auto">{errors.map((m, i) =>
      <p key={i}>{date(m.at)} · {m.kind ?? t("result.unknown")}</p>)}</div>}
  </div>;
}

function GroupCard({ group, label, ...props }: QualityProps & { group: QualityMetrics; label?: string }) {
  const t = useTranslations("quality");
  const { date, percent, ms } = useQualityFormat();
  const [expanded, setExpanded] = useState(false);
  const { last, rtt } = group;
  const metrics = [
    [t("availability"), percent(group.availability)], [t("coverage"), percent(group.coverage)],
    [t("valid"), group.success + " / " + group.valid + " / " + group.planned],
    [t("latency"), ms(group.p50) + " / " + ms(group.p95)],
    [t("timeouts"), percent(group.valid ? group.timeouts / group.valid : null)],
    [t("restrictedSkipped"), group.restricted + " / " + group.skipped],
    [t("lastSuccess"), date(group.lastSuccess)], [t("lastFailure"), date(group.lastFailure)],
    [t("rtt"), rtt ? [ms(rtt.meanMs), percent(1 - rtt.received / rtt.sent), ms(rtt.jitterMs), rtt.received + "/" + rtt.sent].join(" · ") : t("unsupported")],
  ];
  return <Card className="gap-3 px-4 text-sm">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h3 className="break-all font-semibold">{label ? label + " · " : ""}{last.targetId}</h3>
        <p className="break-all text-xs text-muted-foreground">{t(last.vantage)} · {last.pathId} · {last.revision}</p>
      </div>
      <span className="rounded-full bg-muted px-3 py-1 text-xs">{t(`result.${last.result}`)} {last.statusCode}</span>
    </header>
    <p className="text-xs text-muted-foreground">{date(group.firstAt)} — {date(last.observedAt)}</p>
    <dl className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 md:grid-cols-3">
      {metrics.map(([label, value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="font-medium tabular-nums">{value}</dd></div>)}
    </dl>
    <p className="text-xs text-muted-foreground">{t("segments")} · {[last.dnsMs, last.tcpMs, last.tlsMs, last.ttfbMs, last.totalMs].map(ms).join(" / ")}</p>
    <Button className="self-start" variant="outline" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <ChevronDown className={expanded ? "rotate-180" : ""} />{t("details")}
    </Button>
    {expanded && <Trend group={group} {...props} />}
  </Card>;
}

function QualityPanel(props: QualityProps & { backendId: number }) {
  const t = useTranslations("quality");
  const { date } = useQualityFormat();
  const { backendId, timeRange, autoRefresh } = props;
  const { ref, refetchInterval } = useQualityWindow(autoRefresh);
  const query = useQuery({
    queryKey: qualityKeys.summary(backendId, timeRange),
    queryFn: ({ signal }) => api.getQualitySummary(backendId, timeRange, signal),
    refetchInterval,
  });
  const targets = useQuery({ queryKey: qualityKeys.targets(backendId),
    queryFn: ({ signal }) => api.getQualityTargets(backendId, signal), enabled: query.data?.canManage === true });
  if (query.isError) return <QualityState retry={query.refetch} />;
  if (!query.data) return <QualityState />;
  const { groups, passive, listening, canManage, pending, lastSyncedAt, source } = query.data;
  return <div ref={ref} className="grid min-w-0 gap-4">
    <Card className="gap-2 px-4 text-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-semibold"><Activity className="size-4" />{t("title")}</h2>
        <Button variant="outline" size="icon-sm" aria-label={t("refresh")} onClick={() => void query.refetch()}><RefreshCw /></Button>
      </div>
      <p className="text-muted-foreground">{t("scope")}</p>
      {!listening && <p>{t("paused")}</p>}
      <div className="flex flex-wrap items-baseline gap-2">
        <strong className="text-2xl tabular-nums">{passive.errors}</strong>{t("passive")}
        <span className="text-xs text-muted-foreground">{date(passive.lastAt)}</span>
      </div>
      <div className="flex flex-wrap gap-2">{passive.kinds.map(k => <span key={k.kind} className="rounded-md bg-muted px-2 py-1 text-xs">{k.kind} · {k.count}</span>)}</div>
      <p className="text-xs text-muted-foreground">{t(`source.${source}`)}{(pending > 0 || lastSyncedAt) && " · " + t("sync", { pending, at: date(lastSyncedAt) })}</p>
    </Card>
    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
      {groups.map(group => <GroupCard key={JSON.stringify([group.last.pathId, group.last.targetId, group.last.revision])}
        label={targets.data?.find(target => target.pathId === group.last.pathId && target.targetId === group.last.targetId
          && target.revision === group.last.revision)?.label} group={group} {...props} />)}
    </div>
    {!groups.length && <QualityState empty={t("empty")} />}
    <Card className="gap-2 px-4 text-sm">
      <h3 className="font-semibold">{t("targets")}</h3>
      <p className="text-muted-foreground">{t(canManage ? "allow" : "login")}</p>
      {canManage && (targets.isError ? <QualityState retry={targets.refetch} /> : !targets.data ? <QualityState /> :
        targets.data.length ? targets.data.map(target => <TargetEditor key={target.targetId + target.revision} target={target} listening={listening} />)
        : <p>{t("noTargets")}</p>)}
    </Card>
  </div>;
}

export function QualityView(props: QualityProps) {
  const t = useTranslations("quality");
  const { authState } = useAuth();
  if (!props.backendId || authState?.showcaseMode) return <QualityState empty={t(authState?.showcaseMode ? "showcase" : "select")} />;
  return <QualityPanel key={props.backendId} {...props} backendId={props.backendId} />;
}
