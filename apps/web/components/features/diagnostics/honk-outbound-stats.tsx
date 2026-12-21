"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { RefreshCw } from "lucide-react";
import type { HonkUsageRow } from "@neko-master/shared";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";
import { diagnosticKeys } from "@/lib/stats-query-keys";
import { cn, formatBytes } from "@/lib/utils";

const RANGE_HOURS = { "1": 1, "6": 6, "24": 24, "168": 168, "720": 720 } as const;
type RangeKey = keyof typeof RANGE_HOURS;
type SourceFilter = "outboundGroups" | "outbound" | "connection" | "all";

function rangeLabelKey(option: RangeKey) {
  switch (option) {
    case "1": return "range1h" as const;
    case "6": return "range6h" as const;
    case "24": return "range24h" as const;
    case "168": return "range7d" as const;
    case "720": return "range30d" as const;
  }
}

function kindLabelKey(kind: string) {
  switch (kind) {
    case "group": return "group" as const;
    case "node": return "node" as const;
    case "builtin": return "builtin" as const;
    default: return "kindRoute" as const;
  }
}

type SummaryStateKind = "provider" | "unknown" | "ambiguous" | "builtin";

interface AirportSummaryItem {
  key: string;
  kind: SummaryStateKind;
  provider: string;
  upload: number;
  download: number;
  totalBytes: number;
  groups: Array<{ name: string; totalBytes: number }>;
}

function summaryBaseRows(rows: HonkUsageRow[], sourceFilter: SourceFilter): HonkUsageRow[] {
  if (sourceFilter === "connection") return rows.filter(row => row.source === "connection");
  if (sourceFilter === "outbound" || sourceFilter === "all") {
    return rows.filter(row => row.source === "outbound" && row.kind !== "node");
  }
  return rows.filter(row => row.source === "outbound" && (row.kind === "group" || row.kind === "builtin"));
}

function summarizeAirports(rows: HonkUsageRow[], sourceFilter: SourceFilter): AirportSummaryItem[] {
  const byKey = new Map<string, {
    kind: SummaryStateKind;
    provider: string;
    upload: number;
    download: number;
    groups: Map<string, number>;
  }>();
  for (const row of summaryBaseRows(rows, sourceFilter)) {
    if (row.totalBytes <= 0) continue;
    let key: string;
    let kind: SummaryStateKind;
    let provider = "";
    if (row.provider) {
      key = `provider:${row.provider}`;
      kind = "provider";
      provider = row.provider;
    } else if (row.attribution === "builtin") {
      key = "builtin";
      kind = "builtin";
    } else if (row.attribution === "ambiguous") {
      key = "ambiguous";
      kind = "ambiguous";
    } else {
      key = "unknown";
      kind = "unknown";
    }
    const entry = byKey.get(key) ?? { kind, provider, upload: 0, download: 0, groups: new Map<string, number>() };
    entry.upload += row.upload;
    entry.download += row.download;
    if (row.group) entry.groups.set(row.group, (entry.groups.get(row.group) ?? 0) + row.totalBytes);
    byKey.set(key, entry);
  }
  const rank: Record<SummaryStateKind, number> = { provider: 0, unknown: 1, ambiguous: 2, builtin: 3 };
  return [...byKey.entries()]
    .map(([key, entry]) => ({
      key,
      kind: entry.kind,
      provider: entry.provider,
      upload: entry.upload,
      download: entry.download,
      totalBytes: entry.upload + entry.download,
      groups: [...entry.groups.entries()]
        .map(([name, totalBytes]) => ({ name, totalBytes }))
        .sort((a, b) => b.totalBytes - a.totalBytes || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => rank[a.kind] - rank[b.kind] || b.totalBytes - a.totalBytes || a.key.localeCompare(b.key));
}

function AttributionBadge({ value }: { value: string }) {
  const t = useTranslations("diagnostics.honkOutbounds");
  const label = ["mapped", "partial", "unknown", "ambiguous", "builtin"].includes(value) ? t(value as "mapped" | "partial" | "unknown" | "ambiguous" | "builtin") : value;
  const tone = value === "mapped"
    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
    : value === "partial" || value === "unknown" || value === "ambiguous"
      ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300"
      : undefined;
  return <Badge variant={tone ? "secondary" : "outline"} className={tone}>{label}</Badge>;
}

export function HonkOutboundStats({ backendId, autoRefresh, onSelectOutbound }: {
  backendId: number;
  autoRefresh: boolean;
  onSelectOutbound: (name: string) => void;
}) {
  const t = useTranslations("diagnostics.honkOutbounds");
  const locale = useLocale();
  const [rangeKey, setRangeKey] = useState<RangeKey>("24");
  const [anchor, setAnchor] = useState(() => Date.now());
  const [provider, setProvider] = useState("all");
  const [group, setGroup] = useState("all");
  const [source, setSource] = useState<SourceFilter>("outboundGroups");
  const range = useMemo(() => ({
    start: new Date(anchor - RANGE_HOURS[rangeKey] * 3_600_000).toISOString(),
    end: new Date(anchor).toISOString(),
  }), [anchor, rangeKey]);

  const liveQuery = useQuery({
    queryKey: diagnosticKeys.honkOutbounds(backendId),
    queryFn: () => api.getHonkOutbounds(backendId),
    refetchInterval: autoRefresh ? 5000 : false,
    retry: false,
  });
  const historyQuery = useQuery({
    queryKey: diagnosticKeys.honkUsage(backendId, range),
    queryFn: () => api.getHonkUsage(backendId, range),
    refetchInterval: autoRefresh ? 15_000 : false,
    retry: false,
  });
  const [kind, setKind] = useState("all");
  const rows = liveQuery.data?.outbounds
    .filter(row => kind === "all" || row.kind === kind)
    .sort((a, b) => Number(b.upload_bytes) + Number(b.download_bytes) - Number(a.upload_bytes) - Number(a.download_bytes));
  const counterSince = liveQuery.data?.counter_since ? new Date(liveQuery.data.counter_since) : null;
  const formatter = new Intl.NumberFormat(locale);
  const time = (value: string | null | undefined) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(locale) : "—";
  const data = historyQuery.data;
  const providerOptions = useMemo(() => [...new Set([
    ...(data?.providers.map(item => item.provider) ?? []),
    ...(data?.nodes.map(node => node.provider).filter(Boolean) ?? []),
  ])].sort(), [data]);
  const groupOptions = useMemo(() => [...new Set((data?.rows.map(row => row.group) ?? []).filter(Boolean))].sort(), [data]);
  const airportSummary = useMemo(() => summarizeAirports(data?.rows ?? [], source), [data, source]);
  const summaryTotals = useMemo(() => {
    const totals: Record<SummaryStateKind, number> = { provider: 0, unknown: 0, ambiguous: 0, builtin: 0 };
    for (const item of airportSummary) totals[item.kind] += item.totalBytes;
    return totals;
  }, [airportSummary]);
  const summaryLabel = (item: AirportSummaryItem) => {
    if (item.kind === "provider") return item.provider;
    if (item.kind === "unknown") return t("unknownLabel");
    if (item.kind === "ambiguous") return t("ambiguousLabel");
    return t("builtinLabel");
  };
  const filteredHistoryRows = useMemo(() => (data?.rows ?? []).filter(row => {
    if (provider !== "all" && row.provider !== provider) return false;
    if (group !== "all" && row.group !== group) return false;
    if (source === "outboundGroups" && !(row.source === "outbound" && (row.kind === "group" || row.kind === "builtin"))) return false;
    if (source === "outbound" && row.source !== "outbound") return false;
    if (source === "connection" && row.source !== "connection") return false;
    return true;
  }), [data, provider, group, source]);
  const quotaProviders = data?.providers.filter(item => item.latest &&
    (item.latest.totalBytes !== null || item.latest.uploadBytes !== null || item.latest.downloadBytes !== null)) ?? [];
  const dailyBuckets = data?.daily.slice(-14) ?? [];
  const refresh = () => {
    const now = Date.now();
    setAnchor(now);
    void liveQuery.refetch();
    void historyQuery.refetch();
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <CardTitle>{t("title")}</CardTitle>
            <CardDescription>{t("coverage")}</CardDescription>
            {counterSince && Number.isFinite(counterSince.getTime()) && (
              <p className="text-xs text-muted-foreground">
                {t("counterSince", { time: counterSince.toLocaleString(locale) })}
              </p>
            )}
          </div>
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger className="w-32" aria-label={t("kind")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {(["all", "group", "builtin", "node"] as const).map(option =>
                <SelectItem key={option} value={option}>{t(option)}</SelectItem>)}
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent>
          {liveQuery.isError ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
              <span>{t("error")}</span>
              <Button variant="outline" size="sm" onClick={() => void liveQuery.refetch()}>{t("retry")}</Button>
            </div>
          ) : liveQuery.isPending ? (
            <div className="h-20 animate-pulse rounded-md bg-muted" aria-busy="true" />
          ) : rows?.length ? (
            <Table aria-label={t("title")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("name")}</TableHead>
                  <TableHead>{t("kind")}</TableHead>
                  <TableHead className="text-right">{t("upload")}</TableHead>
                  <TableHead className="text-right">{t("download")}</TableHead>
                  <TableHead className="text-right">{t("active")}</TableHead>
                  <TableHead className="text-right">{t("total")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(row => (
                  <TableRow key={JSON.stringify([row.kind, row.name])}>
                    <TableCell className="max-w-52 whitespace-normal break-words font-medium">
                      {row.kind === "node" ? row.name : (
                        <Button variant="link" size="sm" className="h-auto px-0 text-left whitespace-normal"
                          aria-label={t("openConnections", { name: row.name })}
                          onClick={() => onSelectOutbound(row.kind === "builtin"
                            ? (row.name === "direct" ? "DIRECT" : row.name === "block" ? "REJECT" : row.name)
                            : row.name)}>
                          {row.name}
                        </Button>
                      )}
                    </TableCell>
                    <TableCell>{t(row.kind)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatBytes(Number(row.upload_bytes))}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatBytes(Number(row.download_bytes))}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatter.format(row.active_connections)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatter.format(BigInt(row.total_connections))}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">{t("empty")}</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5">
              <CardTitle>{t("historyTitle")}</CardTitle>
              <CardDescription>{t("historyDescription")}</CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={refresh}>
              <RefreshCw className="size-4" />{t("refresh")}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={rangeKey} onValueChange={value => { setRangeKey(value as RangeKey); setAnchor(Date.now()); }}>
              <SelectTrigger className="w-32" aria-label={t("range24h")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {(["1", "6", "24", "168", "720"] as const).map(option =>
                  <SelectItem key={option} value={option}>{t(rangeLabelKey(option))}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={provider} onValueChange={setProvider}>
              <SelectTrigger className="w-40" aria-label={t("providerFilter")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("allProviders")}</SelectItem>
                {providerOptions.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={group} onValueChange={setGroup}>
              <SelectTrigger className="w-40" aria-label={t("groupFilter")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("allGroups")}</SelectItem>
                {groupOptions.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={source} onValueChange={value => setSource(value as SourceFilter)}>
              <SelectTrigger className="w-48" aria-label={t("sourceFilter")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="outboundGroups">{t("sourceOutboundGroups")}</SelectItem>
                <SelectItem value="connection">{t("sourceConnection")}</SelectItem>
                <SelectItem value="outbound">{t("sourceOutbound")}</SelectItem>
                <SelectItem value="all">{t("allSources")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {historyQuery.isError ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
              <span>{t("historyError")}</span>
              <Button variant="outline" size="sm" onClick={() => void historyQuery.refetch()}>{t("retry")}</Button>
            </div>
          ) : historyQuery.isPending || !data ? (
            <div className="h-32 animate-pulse rounded-md bg-muted" aria-busy="true" aria-label={t("historyLoading")} />
          ) : (
            <>
              {data.refreshFailed && (
                <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
                  <span>{t("refreshFailed")}</span>
                  <Button variant="outline" size="sm" onClick={() => void historyQuery.refetch()}>{t("retry")}</Button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="secondary" className={data.coverage.complete
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                  : "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300"}>
                  {data.coverage.complete ? t("coverageComplete") : t("coveragePartial")}
                </Badge>
                <span>{t("coverageSummary", { covered: data.coverage.coveredMinutes, expected: data.coverage.expectedMinutes })}</span>
                {data.reset && (
                  <Badge variant="secondary" className="bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300">
                    {t("resetDetected")}
                  </Badge>
                )}
                {data.partial && <Badge variant="outline">{t("partial")}</Badge>}
                <span>{t("sampleCoverage", { first: time(data.coverage.firstObservedAt), last: time(data.coverage.lastObservedAt) })}</span>
              </div>
              {data.partialReasons.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span>{t("partialReasons")}:</span>
                  {data.partialReasons.map(reason => <Badge key={reason} variant="outline" className="font-mono text-[11px]">{reason}</Badge>)}
                </div>
              )}
              {(summaryTotals.unknown > 0 || summaryTotals.ambiguous > 0 || summaryTotals.builtin > 0) && (
                <div className="flex flex-wrap gap-3 text-xs text-amber-700 dark:text-amber-400">
                  {summaryTotals.unknown > 0 && (
                    <span>{t("unknownTotals", { bytes: formatBytes(summaryTotals.unknown) })}</span>
                  )}
                  {summaryTotals.ambiguous > 0 && (
                    <span>{t("ambiguousTotals", { bytes: formatBytes(summaryTotals.ambiguous) })}</span>
                  )}
                  {summaryTotals.builtin > 0 && (
                    <span>{t("builtinTotals", { bytes: formatBytes(summaryTotals.builtin) })}</span>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <div>
                  <h4 className="text-sm font-semibold">{t("periodSummaryTitle")}</h4>
                  <p className="text-xs text-muted-foreground">{t("periodSummaryHint")}</p>
                </div>
                {airportSummary.length ? (
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {airportSummary.map(item => (
                      <div
                        key={item.key}
                        className={cn(
                          "space-y-2 rounded-lg border p-3 text-sm",
                          item.kind === "provider"
                            ? "border-border bg-muted/20"
                            : "border-amber-300/60 bg-amber-50/40 dark:border-amber-800/50 dark:bg-amber-950/20",
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {item.kind === "provider" ? (
                            <button type="button" className="break-all font-semibold underline-offset-2 hover:underline"
                              onClick={() => setProvider(provider === item.provider ? "all" : item.provider)}>
                              {summaryLabel(item)}
                            </button>
                          ) : (
                            <span className="break-all font-semibold">{summaryLabel(item)}</span>
                          )}
                          <span className="font-semibold tabular-nums">{formatBytes(item.totalBytes)}</span>
                        </div>
                        <p className="text-xs tabular-nums text-muted-foreground">
                          ↑ {formatBytes(item.upload)} · ↓ {formatBytes(item.download)}
                        </p>
                        {item.groups.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {item.groups.slice(0, 5).map(entry => (
                              <Button key={entry.name} size="sm"
                                variant={group === entry.name && (item.kind !== "provider" || provider === "all" || provider === item.provider) ? "default" : "outline"}
                                className="h-6 rounded-full px-2 text-[11px]"
                                onClick={() => {
                                  if (item.kind === "provider") setProvider(item.provider);
                                  setGroup(group === entry.name ? "all" : entry.name);
                                }}>
                                {entry.name} · {formatBytes(entry.totalBytes)}
                              </Button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : <p className="text-sm text-muted-foreground">{t("periodSummaryEmpty")}</p>}
              </div>

              {filteredHistoryRows.length ? (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <Table aria-label={t("historyTitle")}>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("provider")}</TableHead>
                        <TableHead>{t("group")}</TableHead>
                        <TableHead>{t("outboundKind")}</TableHead>
                        <TableHead>{t("source")}</TableHead>
                        <TableHead>{t("attribution")}</TableHead>
                        <TableHead className="text-right">{t("upload")}</TableHead>
                        <TableHead className="text-right">{t("download")}</TableHead>
                        <TableHead className="text-right">{t("totalUsage")}</TableHead>
                        <TableHead className="text-right">{t("connections")}</TableHead>
                        <TableHead className="text-right">{t("resets")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredHistoryRows.map(row => (
                        <TableRow key={[row.source, row.provider, row.group, row.kind, row.attribution].join(":")}>
                          <TableCell className="whitespace-normal break-words font-medium">
                            {row.provider || <AttributionBadge value={row.attribution} />}
                          </TableCell>
                          <TableCell className="max-w-52 whitespace-normal break-words">{row.group}</TableCell>
                          <TableCell><Badge variant="outline" className="text-xs">{t(kindLabelKey(row.kind))}</Badge></TableCell>
                          <TableCell>{row.source === "connection" ? t("sourceConnection") : t("sourceOutbound")}</TableCell>
                          <TableCell><AttributionBadge value={row.attribution} /></TableCell>
                          <TableCell className="text-right tabular-nums">{formatBytes(row.upload)}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatBytes(row.download)}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatBytes(row.totalBytes)}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatter.format(row.connections)}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatter.format(row.resets)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t("historyEmpty")}</p>
              )}

              <div className="space-y-2">
                <h4 className="text-sm font-semibold">{t("quotaTitle")}</h4>
                {quotaProviders.length ? (
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {quotaProviders.map(item => {
                      const latest = item.latest!;
                      const used = latest.uploadBytes === null && latest.downloadBytes === null
                        ? null : (latest.uploadBytes ?? 0) + (latest.downloadBytes ?? 0);
                      const remaining = used !== null && latest.totalBytes !== null ? Math.max(0, latest.totalBytes - used) : null;
                      const percent = used !== null && latest.totalBytes !== null && latest.totalBytes > 0
                        ? Math.min(100, used / latest.totalBytes * 100) : null;
                      return (
                        <div key={`${item.providerId}:${item.provider}`} className="space-y-1.5 rounded-lg border border-border bg-muted/20 p-3 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="break-all font-medium">{item.provider}</span>
                            <span className="text-xs text-muted-foreground">{t("quotaNodes", { count: latest.nodeCount })}</span>
                          </div>
                          {percent !== null && <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} /></div>}
                          <p className="text-xs text-muted-foreground">
                            {t("quotaUsed")}: {used === null ? "—" : formatBytes(used)} · {t("quotaTotal")}: {latest.totalBytes === null ? "—" : formatBytes(latest.totalBytes)}
                            {remaining !== null && ` · ${t("quotaRemaining")}: ${formatBytes(remaining)}`}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {t("quotaExpires")}: {latest.expiresAt ? time(latest.expiresAt) : "—"} · {time(latest.observedAt)}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                ) : <p className="text-sm text-muted-foreground">{t("quotaEmpty")}</p>}
              </div>

              <div className="space-y-2">
                <div className="space-y-1">
                  <h4 className="text-sm font-semibold">{t("dailyTitle")}</h4>
                  <p className="text-xs text-muted-foreground">{t("dailyHint")}</p>
                </div>
                {dailyBuckets.length ? (
                  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                    {dailyBuckets.map(bucket => (
                      <div key={bucket.day} className="rounded-lg border border-border p-2 text-xs">
                        <p className="font-medium">{bucket.day}</p>
                        <p className="mt-1 tabular-nums text-muted-foreground">↑ {formatBytes(bucket.upload)} · ↓ {formatBytes(bucket.download)}</p>
                        <p className="mt-0.5 font-medium tabular-nums">{formatBytes(bucket.totalBytes)}</p>
                      </div>
                    ))}
                  </div>
                ) : <p className="text-sm text-muted-foreground">{t("dailyEmpty")}</p>}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
