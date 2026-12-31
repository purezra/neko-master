"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, History, RefreshCw } from "lucide-react";
import type { ProbeResult, QualityEvent, QualitySeverity } from "@neko-master/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { qualityKeys } from "@/lib/stats-query-keys";
import { cn, formatBytes } from "@/lib/utils";
import { QualityState, useQualityFormat, useQualityWindow, type QualityProps } from "./quality-common";

function Evidence({ item }: { item: QualityEvent }) {
  const { backendId, id } = item;
  const t = useTranslations("quality");
  const { date, ms } = useQualityFormat();
  const query = useQuery({ queryKey: qualityKeys.evidence(backendId, id),
    queryFn: ({ signal }) => api.getQualityEvidence(backendId, id, signal) });
  if (query.isError) return <QualityState retry={query.refetch} />;
  if (!query.data) return <QualityState />;
  const { start, end, transitions, logs, devices, samples } = query.data;
  return <div className="grid min-w-0 gap-3 rounded-lg bg-muted/50 p-3 text-xs">
    <ol className="space-y-2">
      {transitions.map((row, i) => <li key={i} className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">{date(row.at)}</span>
        <strong>{t(`change.${row.change}`)}</strong>{t(`severity.${row.severity}`)}
        {row.detail && <span className="break-all">{item.ruleId === "service" ? t(`result.${row.detail as ProbeResult}`) : row.detail}</span>}
      </li>)}
    </ol>
    <div className="border-t pt-3">
      <p className="font-medium">{date(start)} — {date(end)}</p>
      <p className="mt-1 text-muted-foreground">{t("correlation")}</p>
    </div>
    {samples.length > 0 && <div className="max-h-40 space-y-1 overflow-auto">
      {samples.map(s => <p key={s.runId}>{date(s.observedAt)} · {t(`result.${s.result}`)} {s.statusCode} · {ms(s.totalMs)}</p>)}
    </div>}
    <div className="grid gap-3 md:grid-cols-2">
      <div className="min-w-0 space-y-1">
        <strong>{t("logs")}</strong>
        {logs.length ? logs.map((log, i) => <p className="break-all" key={i}>{[date(log.at), log.kind, log.group, log.device].filter(Boolean).join(" · ")}</p>)
          : <p className="text-muted-foreground">{t("expired")}</p>}
      </div>
      <div className="min-w-0 space-y-1">
        <strong>{t("devices")}</strong>
        {devices.length ? devices.map(d => <p className="break-all" key={d.ip}>{d.ip} · ↑ {formatBytes(d.upload)} · ↓ {formatBytes(d.download)}</p>)
          : <p className="text-muted-foreground">{t("expired")}</p>}
      </div>
    </div>
  </div>;
}

function EventRow({ item, manage }: { item: QualityEvent; manage: boolean }) {
  const t = useTranslations("quality");
  const { date } = useQualityFormat();
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const ack = useMutation({
    mutationFn: () => api.acknowledgeQualityEvent(item.backendId, item.id),
    onSuccess: () => client.invalidateQueries({ queryKey: qualityKeys.all(item.backendId) }),
  });
  return <article className="relative min-w-0 space-y-2 border-l py-2 pl-4 text-sm">
    <span className={cn("absolute -left-1.5 top-4 size-3 rounded-full border-2 border-card",
      item.resolvedAt ? "bg-muted-foreground" : item.severity === "critical" ? "bg-destructive" : "bg-primary")} />
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs tabular-nums text-muted-foreground">{date(item.openedAt)}</span>
      <strong>{t(`rule.${item.ruleId}`)}</strong>
      <span className="rounded-md bg-muted px-2 py-1 text-xs">{t(`severity.${item.severity}`)}</span>
      {item.ruleId !== "selection" && <span className="text-xs">{t(`state.${item.state}`)} · {t("count", { count: item.count })}</span>}
      {item.uncertain && <span className="text-xs font-medium text-destructive">{t("uncertain")}</span>}
    </div>
    <p className="break-all">{item.subjectKey} · {item.pathId}
      {item.pathId === "collector.reference" && " · " + t("collector")}
      {item.pathId.startsWith("agent.") && " · " + t("agent")}</p>
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <Button size="sm" variant="outline" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ChevronDown className={open ? "rotate-180" : ""} />{t("evidence")}
      </Button>
      {item.acknowledgedAt ? <span>{t("acknowledged")} · {date(item.acknowledgedAt)}</span> :
        manage && item.ruleId !== "selection" && <Button size="sm" variant="secondary" disabled={ack.isPending} onClick={() => ack.mutate()}><Check />{t("ack")}</Button>}
      {ack.isError && <span role="alert">{t("ackError")}</span>}
      {item.ruleId !== "selection" && <span>{t(item.resolvedAt ? "recovered" : "latest")} · {date(item.resolvedAt ?? item.lastAt)}</span>}
    </div>
    {open && <Evidence item={item} />}
  </article>;
}

function Timeline({ backendId, timeRange, autoRefresh }: QualityProps & { backendId: number }) {
  const { authState, isAuthenticated } = useAuth();
  const t = useTranslations("quality");
  const { ref, refetchInterval } = useQualityWindow(autoRefresh);
  const [severity, setSeverity] = useState<QualitySeverity>();
  const [pages, setPages] = useState<string[]>([]);
  const cursor = pages.at(-1);
  const query = useQuery({
    queryKey: qualityKeys.events(backendId, timeRange, severity, cursor),
    queryFn: ({ signal }) => api.getQualityEvents(backendId, timeRange, severity, cursor, signal),
    refetchInterval: cursor ? false : refetchInterval,
  });
  const next = query.data?.nextCursor;
  const groups = new Map<number, QualityEvent[]>();
  for (const item of query.data?.items ?? []) {
    const key = Math.floor(Date.parse(item.openedAt) / 300_000);
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return <div ref={ref} className="grid min-w-0 gap-4">
    <Card className="gap-3 px-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><History className="size-4" />{t("history")}</h2>
        <Button variant="outline" size="icon-sm" aria-label={t("refresh")} onClick={() => void query.refetch()}><RefreshCw /></Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("ackHint")}</p>
      <div className="flex flex-wrap items-center gap-2">
        {([undefined, "critical", "warning", "info"] as const).map(level =>
          <Button key={level ?? "all"} variant={severity === level ? "default" : "outline"} size="sm" aria-pressed={severity === level}
            onClick={() => { setSeverity(level); setPages([]); }}>{level ? t(`severity.${level}`) : t("all")}</Button>)}
        {query.data && <span className="text-sm text-muted-foreground">{t("active", { count: query.data.active })}</span>}
      </div>
    </Card>
    {query.isError ? <QualityState retry={query.refetch} /> : !query.data ? <QualityState /> :
      !groups.size ? <QualityState empty={t("noEvents")} /> : Array.from(groups, ([key, items]) =>
        <Card key={key} className="gap-1 px-5">
          {items.length > 1 && <p className="pb-2 text-xs text-muted-foreground">{t("group", { count: items.length })}</p>}
          {items.map(item => <EventRow key={item.id} item={item} manage={!!authState?.enabled && isAuthenticated} />)}
        </Card>)}
    {(pages.length > 0 || next) && <div className="flex flex-wrap justify-center gap-2">
      <Button variant="outline" disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>{t("newer")}</Button>
      <Button variant="outline" disabled={!next} onClick={() => next && setPages([...pages, next])}>{t("older")}</Button>
    </div>}
  </div>;
}

export function EventTimeline(props: QualityProps) {
  const t = useTranslations("quality");
  const { authState } = useAuth();
  if (!props.backendId || authState?.showcaseMode) return <QualityState empty={t(authState?.showcaseMode ? "showcase" : "select")} />;
  return <Timeline key={props.backendId} {...props} backendId={props.backendId} />;
}
