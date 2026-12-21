"use client";

import { Fragment, useMemo, useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Activity, ArrowRight, ChevronDown, ChevronRight, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react";
import { getDiagnosticConnectionStatus } from "@neko-master/shared";
import type { DiagnosticConnection, HonkGroupDiagnostic, HonkProviderSnapshot, HonkUsageHistory, HonkUsageRow } from "@neko-master/shared";
import { api, type Backend } from "@/lib/api";
import { diagnosticKeys } from "@/lib/stats-query-keys";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn, formatBytes } from "@/lib/utils";

const RANGE_HOURS = { "1": 1, "6": 6, "24": 24, "168": 168, "720": 720 } as const;
type RangeKey = keyof typeof RANGE_HOURS;
type SourceFilter = "outboundGroups" | "outbound" | "connection" | "all";
type RefreshCadence = "500" | "1000" | "2000" | "paused";
type GroupMode = "none" | "device" | "policy";

interface LiveConnection extends DiagnosticConnection {
  backendId: number;
  backendName: string;
  sampledAt: number | null;
  updatedAt: number;
}

function searchTerm(value: string): string {
  try { return new URL(value).hostname; } catch { return value.trim(); }
}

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

function shortRouterName(name: string): string {
  return name.split("·")[0]?.trim() || name;
}

function AttributionBadge({ value }: { value: string }) {
  const t = useTranslations("diagnostics.honkOutbounds");
  const label = ["mapped", "partial", "unknown", "ambiguous", "builtin"].includes(value)
    ? t(value as "mapped" | "partial" | "unknown" | "ambiguous" | "builtin") : value;
  const tone = value === "mapped"
    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
    : value === "partial" || value === "unknown" || value === "ambiguous"
      ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300"
      : undefined;
  return <Badge variant={tone ? "secondary" : "outline"} className={tone}>{label}</Badge>;
}

/**
 * Deduplicate subscription quotas across routers that subscribe to the same airports
 * (e.g. ress1 & MT3600BE sharing Airport1/2/3), inspired by Doona's ProviderCards.
 */
function MergedQuotaCards({ histories }: { histories: Array<{ backend: Backend; data: HonkUsageHistory }> }) {
  const t = useTranslations("diagnostics.honkOutbounds");
  const locale = useLocale();
  const merged = useMemo(() => {
    const byName = new Map<string, {
      provider: string;
      latest: HonkProviderSnapshot;
      routers: string[];
    }>();
    for (const { backend, data } of histories) {
      for (const item of data.providers) {
        const latest = item.latest;
        if (!latest) continue;
        if (latest.totalBytes === null && latest.uploadBytes === null && latest.downloadBytes === null) continue;
        const existing = byName.get(item.provider);
        const routerLabel = shortRouterName(backend.name);
        if (!existing) {
          byName.set(item.provider, { provider: item.provider, latest, routers: [routerLabel] });
        } else {
          if (!existing.routers.includes(routerLabel)) existing.routers.push(routerLabel);
          if (latest.observedAt > existing.latest.observedAt) existing.latest = latest;
        }
      }
    }
    return [...byName.values()].sort((a, b) => a.provider.localeCompare(b.provider));
  }, [histories]);

  const time = (value: string | null | undefined) =>
    value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleDateString(locale) : "—";

  if (!merged.length) return <p className="text-sm text-muted-foreground">{t("quotaEmpty")}</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {merged.map(({ provider, latest, routers }) => {
        const used = latest.uploadBytes === null && latest.downloadBytes === null
          ? null : (latest.uploadBytes ?? 0) + (latest.downloadBytes ?? 0);
        const remaining = used !== null && latest.totalBytes !== null ? Math.max(0, latest.totalBytes - used) : null;
        const percent = used !== null && latest.totalBytes !== null && latest.totalBytes > 0
          ? Math.min(100, (used / latest.totalBytes) * 100) : null;
        const meterTone = percent === null
          ? "bg-primary"
          : percent >= 90
            ? "bg-rose-500 dark:bg-rose-400"
            : percent >= 70
              ? "bg-amber-500 dark:bg-amber-400"
              : "bg-emerald-500 dark:bg-emerald-400";
        return (
          <div key={provider} className="space-y-2.5 rounded-xl border border-border bg-card p-4 shadow-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="truncate text-base font-semibold">{provider}</h4>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {routers.map(name => (
                    <Badge key={name} variant="secondary" className="h-5 px-1.5 text-[11px] font-normal">{name}</Badge>
                  ))}
                  <span className="text-xs text-muted-foreground">{t("quotaNodes", { count: latest.nodeCount })}</span>
                </div>
              </div>
              {percent !== null && (
                <span className="shrink-0 text-sm font-semibold tabular-nums">{percent.toFixed(1)}%</span>
              )}
            </div>
            {percent !== null && (
              <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div className={cn("h-full rounded-full transition-all", meterTone)} style={{ width: `${percent}%` }} />
              </div>
            )}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <p className="text-muted-foreground">{t("quotaUsed")}</p>
                <p className="mt-0.5 font-medium tabular-nums">{used === null ? "—" : formatBytes(used)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">{t("quotaRemaining")}</p>
                <p className="mt-0.5 font-medium tabular-nums">{remaining === null ? "—" : formatBytes(remaining)}</p>
              </div>
              <div className="text-right">
                <p className="text-muted-foreground">{t("quotaTotal")}</p>
                <p className="mt-0.5 font-medium tabular-nums">{latest.totalBytes === null ? "—" : formatBytes(latest.totalBytes)}</p>
              </div>
            </div>
            <p className="border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
              {t("quotaExpires")}: {time(latest.expiresAt)}
            </p>
          </div>
        );
      })}
    </div>
  );
}

type SummaryStateKind = "provider" | "unknown" | "ambiguous" | "builtin";

interface AirportPeriodSummary {
  key: string;
  kind: SummaryStateKind;
  provider: string;
  upload: number;
  download: number;
  totalBytes: number;
  byRouter: Array<{ name: string; totalBytes: number }>;
  groups: Array<{ name: string; totalBytes: number }>;
}

interface FlowLink {
  source: string;
  target: string;
  value: number;
}

function UsageFlowDiagram({
  rows,
  backendLabel,
  providerLabel,
  groupLabel,
  otherGroupLabel,
  emptyLabel,
  detailTitle,
  detailHint,
  detailUpload,
  detailDownload,
  detailTotal,
  detailBackends,
  detailClose,
  onSelectGroup,
}: {
  rows: Array<{ backend: Backend; row: HonkUsageRow }>;
  backendLabel: string;
  providerLabel: string;
  groupLabel: string;
  otherGroupLabel: string;
  emptyLabel: string;
  detailTitle: string;
  detailHint: string;
  detailUpload: string;
  detailDownload: string;
  detailTotal: string;
  detailBackends: string;
  detailClose: string;
  onSelectGroup?: (group: string | null) => void;
}) {
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const pickGroup = (name: string | null) => {
    setSelectedGroup(name);
    onSelectGroup?.(name === otherGroupLabel ? null : name);
  };
  const flow = useMemo(() => {
    const groupTotals = new Map<string, number>();
    for (const { row } of rows) {
      if (row.totalBytes > 0) groupTotals.set(row.group || otherGroupLabel, (groupTotals.get(row.group || otherGroupLabel) ?? 0) + row.totalBytes);
    }
    const visibleGroups = new Set([...groupTotals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([name]) => name));
    const links = new Map<string, FlowLink>();
    const backendNames = new Set<string>();
    const providerNames = new Set<string>();
    const groupNames = new Set<string>();
    const add = (source: string, target: string, value: number) => {
      if (value <= 0) return;
      const key = `${source}\u0000${target}`;
      const current = links.get(key);
      links.set(key, current ? { ...current, value: current.value + value } : { source, target, value });
    };
    for (const { backend, row } of rows) {
      const provider = row.provider || otherGroupLabel;
      const group = row.group && visibleGroups.has(row.group) ? row.group : otherGroupLabel;
      const backendName = shortRouterName(backend.name);
      backendNames.add(backendName);
      providerNames.add(provider);
      groupNames.add(group);
      add(backendName, provider, row.totalBytes);
      add(provider, group, row.totalBytes);
    }
    const allLinks = [...links.values()].sort((a, b) => b.value - a.value);
    const backends = [...backendNames];
    const providers = [...providerNames];
    const groups = [...groupNames];
    const collapsedGroups = new Set([...groupTotals.keys()].filter(name => !visibleGroups.has(name)));
    return { links: allLinks, columns: [backends, providers, groups], collapsedGroups };
  }, [otherGroupLabel, rows]);

  const detail = useMemo(() => {
    if (!selectedGroup) return null;
    const matching = rows.filter(({ row }) => selectedGroup === otherGroupLabel
      ? (!row.group || flow.collapsedGroups.has(row.group))
      : (row.group || otherGroupLabel) === selectedGroup);
    if (!matching.length) return null;
    const upload = matching.reduce((sum, item) => sum + item.row.upload, 0);
    const download = matching.reduce((sum, item) => sum + item.row.download, 0);
    return {
      upload,
      download,
      total: upload + download,
      backends: [...new Set(matching.map(item => shortRouterName(item.backend.name)))],
    };
  }, [otherGroupLabel, rows, selectedGroup, flow.collapsedGroups]);

  if (!flow.links.length) return <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{emptyLabel}</p>;

  const width = 980;
  const rowHeight = 38;
  const height = Math.max(340, Math.max(...flow.columns.map(column => column.length)) * rowHeight + 70);
  const positions = new Map<string, { x: number; y: number; column: number }>();
  flow.columns.forEach((column, columnIndex) => {
    column.forEach((name, index) => positions.set(`${columnIndex}:${name}`, { x: [24, 366, 708][columnIndex], y: 38 + index * rowHeight, column: columnIndex }));
  });
  const maxValue = flow.links[0]?.value ?? 1;
  return (
    <div className="space-y-3">
    <div className="overflow-x-auto rounded-xl border border-border bg-muted/10 p-2">
      <svg viewBox={`0 0 ${width} ${height}`} className="min-w-[760px]" role="img" aria-label={`${backendLabel} → ${providerLabel} → ${groupLabel}`}>
        <text x="24" y="20" className="fill-muted-foreground text-[12px]">{backendLabel}</text>
        <text x="366" y="20" className="fill-muted-foreground text-[12px]">{providerLabel}</text>
        <text x="708" y="20" className="fill-muted-foreground text-[12px]">{groupLabel}</text>
        {flow.links.map(link => {
          const source = positions.get(`0:${link.source}`) ?? positions.get(`1:${link.source}`);
          const target = positions.get(`1:${link.target}`) ?? positions.get(`2:${link.target}`);
          if (!source || !target) return null;
          const x1 = source.x + 220;
          const x2 = target.x;
          const y1 = source.y + 13;
          const y2 = target.y + 13;
          const related = !selectedGroup || link.source === selectedGroup || link.target === selectedGroup;
          return <path key={`${link.source}-${link.target}`} d={`M ${x1} ${y1} C ${x1 + 90} ${y1}, ${x2 - 90} ${y2}, ${x2} ${y2}`} fill="none" stroke="var(--primary)" strokeOpacity={related ? 0.28 + 0.55 * (link.value / maxValue) : 0.06} strokeWidth={Math.max(2, 2 + 14 * (link.value / maxValue))} />;
        })}
        {flow.columns.flatMap((column, columnIndex) => column.map(name => {
          const position = positions.get(`${columnIndex}:${name}`)!;
          const total = flow.links.filter(link => link.source === name || link.target === name).reduce((sum, link) => sum + link.value, 0);
          const isGroup = columnIndex === 2;
          const isSelected = isGroup && selectedGroup === name;
          return <g key={`${columnIndex}:${name}`} role={isGroup ? "button" : undefined} tabIndex={isGroup ? 0 : undefined} aria-label={isGroup ? name : undefined} onClick={isGroup ? () => pickGroup(name) : undefined} onKeyDown={isGroup ? event => { if (event.key === "Enter" || event.key === " ") pickGroup(name); } : undefined} className={isGroup ? "cursor-pointer" : undefined}>
            <rect x={position.x} y={position.y} width="220" height="26" rx="6" fill="var(--card)" stroke={isSelected ? "var(--primary)" : "var(--border)"} strokeWidth={isSelected ? 2 : 1} />
            <text x={position.x + 8} y={position.y + 17} className="fill-foreground text-[11px]">{name}</text>
            <text x={position.x + 212} y={position.y + 17} textAnchor="end" className="fill-muted-foreground text-[10px]">{formatBytes(total)}</text>
          </g>;
        }))}
      </svg>
    </div>
    {detail && selectedGroup && <div className="rounded-xl border border-primary/30 bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h4 className="font-semibold">{detailTitle}: {selectedGroup}</h4><p className="text-xs text-muted-foreground">{detailHint}</p></div>
        <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => pickGroup(null)}>{detailClose}</button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        <div><p className="text-muted-foreground">{detailUpload}</p><p className="mt-1 font-semibold tabular-nums">{formatBytes(detail.upload)}</p></div>
        <div><p className="text-muted-foreground">{detailDownload}</p><p className="mt-1 font-semibold tabular-nums">{formatBytes(detail.download)}</p></div>
        <div><p className="text-muted-foreground">{detailTotal}</p><p className="mt-1 font-semibold tabular-nums">{formatBytes(detail.total)}</p></div>
        <div><p className="text-muted-foreground">{detailBackends}</p><p className="mt-1 truncate font-medium" title={detail.backends.join(", ")}>{detail.backends.join(", ")}</p></div>
      </div>
    </div>}
    </div>
  );
}

function summaryBaseRows(
  entries: Array<{ backend: Backend; row: HonkUsageRow }>,
  sourceFilter: SourceFilter,
): Array<{ backend: Backend; row: HonkUsageRow }> {
  if (sourceFilter === "connection") return entries.filter(({ row }) => row.source === "connection");
  // Node counters are nested inside policy groups and built-ins; never sum them twice.
  if (sourceFilter === "outbound" || sourceFilter === "all") {
    return entries.filter(({ row }) => row.source === "outbound" && row.kind !== "node");
  }
  return entries.filter(({ row }) => row.source === "outbound" && (row.kind === "group" || row.kind === "builtin"));
}

function summarizeAirports(
  entries: Array<{ backend: Backend; row: HonkUsageRow }>,
  sourceFilter: SourceFilter,
): AirportPeriodSummary[] {
  const byKey = new Map<string, {
    kind: SummaryStateKind;
    provider: string;
    upload: number;
    download: number;
    routers: Map<string, number>;
    groups: Map<string, number>;
  }>();
  for (const { backend, row } of summaryBaseRows(entries, sourceFilter)) {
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
    const entry = byKey.get(key) ?? {
      kind,
      provider,
      upload: 0,
      download: 0,
      routers: new Map<string, number>(),
      groups: new Map<string, number>(),
    };
    entry.upload += row.upload;
    entry.download += row.download;
    const routerName = shortRouterName(backend.name);
    entry.routers.set(routerName, (entry.routers.get(routerName) ?? 0) + row.totalBytes);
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
      byRouter: [...entry.routers.entries()]
        .map(([name, totalBytes]) => ({ name, totalBytes }))
        .sort((a, b) => b.totalBytes - a.totalBytes),
      groups: [...entry.groups.entries()]
        .map(([name, totalBytes]) => ({ name, totalBytes }))
        .sort((a, b) => b.totalBytes - a.totalBytes || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => rank[a.kind] - rank[b.kind] || b.totalBytes - a.totalBytes || a.key.localeCompare(b.key));
}

function GroupAttributionPanel({
  group,
  entries,
  onClose,
}: {
  group: string;
  entries: Array<{ backend: Backend; diagnostic: HonkGroupDiagnostic | null }>;
  onClose: () => void;
}) {
  const t = useTranslations("diagnostics.honkOutbounds");
  const tm = useTranslations("diagnostics.multi");
  const reasonKey = (diagnostic: HonkGroupDiagnostic) => {
    switch (diagnostic.reason) {
      case "direct-members": return "diagReasonDirectMembers" as const;
      case "direct-partial": return "diagReasonDirectPartial" as const;
      case "selected-node": return "diagReasonSelectedNode" as const;
      case "nested-selection": return "diagReasonNestedSelection" as const;
      case "mixed-providers": return "diagReasonMixedProviders" as const;
      case "no-provider-id": return "diagReasonNoProviderId" as const;
      case "no-selection": return "diagReasonNoSelection" as const;
      case "selection-unresolved": return "diagReasonSelectionUnresolved" as const;
      case "builtin-outbound": return "diagReasonBuiltinOutbound" as const;
      default: return "diagReasonGroupMissing" as const;
    }
  };
  return (
    <div className="rounded-xl border border-border bg-muted/15 p-4 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h5 className="text-sm font-semibold">{tm("diagTitle")}: {group}</h5>
          <p className="mt-0.5 text-muted-foreground">{tm("diagHint")}</p>
        </div>
        <button
          type="button"
          className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          onClick={onClose}
        >
          {tm("diagClose")}
        </button>
      </div>
      <div className="mt-3 space-y-3">
        {entries.map(({ backend, diagnostic }) => (
          <div key={backend.id} className="rounded-lg border border-border bg-card p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-normal">
                {shortRouterName(backend.name)}
              </Badge>
              <span className="font-semibold">{group}</span>
              {diagnostic && <AttributionBadge value={diagnostic.attribution} />}
              {diagnostic?.provider && (
                <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal">
                  {t("provider")}: {diagnostic.provider}
                </Badge>
              )}
            </div>
            {diagnostic ? (
              <>
                {diagnostic.path.length > 1 && (
                  <p className="mt-2 text-muted-foreground">
                    <span className="font-medium text-foreground">{tm("diagPath")}: </span>
                    <span className="font-mono break-all">{diagnostic.path.join(" → ")}</span>
                  </p>
                )}
                <p className="mt-2 text-muted-foreground">
                  <span className="font-medium text-foreground">{tm("diagReason")}: </span>
                  {tm(reasonKey(diagnostic))}
                </p>
                <div className="mt-2 space-y-1">
                  <p className="font-medium text-foreground">
                    {tm("diagNodes")} ({diagnostic.nodes.length})
                  </p>
                  {diagnostic.nodes.length ? (
                    diagnostic.nodes.map(node => (
                      <div
                        key={node.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/60 px-2 py-1"
                      >
                        <span className="min-w-0 flex-1 truncate font-medium" title={node.name}>{node.name}</span>
                        <span
                          className={node.provider ? "text-foreground" : "text-amber-700 dark:text-amber-400"}
                          title={node.providerId ?? undefined}
                        >
                          {node.provider || tm("diagNoProvider")}
                        </span>
                        <span className="text-muted-foreground">
                          {[node.selected ? tm("diagRoleSelected") : "", node.member ? tm("diagRoleMember") : ""]
                            .filter(Boolean)
                            .join(" / ") || "—"}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="text-muted-foreground">{tm("diagNoNodes")}</p>
                  )}
                </div>
              </>
            ) : (
              <p className="mt-2 text-muted-foreground">{tm("diagBackendNoData")}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function ConnectionRow({
  connection,
  activeDevice,
  activeGroup,
  onPickDevice,
  onPickGroup,
}: {
  connection: LiveConnection;
  activeDevice?: string;
  activeGroup?: string;
  onPickDevice: (ip: string) => void;
  onPickGroup: (name: string) => void;
}) {
  const t = useTranslations("diagnostics");
  const responseStatus = getDiagnosticConnectionStatus(connection, connection.sampledAt, connection.updatedAt);
  const policyGroup = connection.chains.at(-1);
  const exitNode = connection.chains.length > 1 ? connection.chains[0] : undefined;

  return (
    <TableRow className="text-xs">
      <TableCell className="max-w-[280px] py-2">
        <div className="flex items-start gap-2">
          <span
            className={cn(
              "mt-1.5 size-2 shrink-0 rounded-full",
              connection.active ? "bg-emerald-500 dark:bg-emerald-400" : "bg-muted-foreground/40",
            )}
            title={connection.active ? t("active") : t("ended")}
          />
          <div className="min-w-0">
            <p className="truncate font-medium text-foreground" title={connection.host || connection.destinationIP}>
              {connection.host || connection.destinationIP || t("unknownHost")}
              {connection.destinationPort && <span className="text-muted-foreground">:{connection.destinationPort}</span>}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {connection.network.toUpperCase()}
              {connection.process ? ` · ${connection.process}` : ""}
              {connection.host && connection.destinationIP ? ` · ${connection.destinationIP}` : ""}
            </p>
          </div>
        </div>
      </TableCell>
      <TableCell className="whitespace-nowrap py-2">
        <div className="flex flex-col gap-0.5">
          <button
            type="button"
            onClick={() => onPickDevice(connection.sourceIP)}
            className={cn(
              "w-fit font-mono text-xs underline-offset-2 hover:underline",
              activeDevice === connection.sourceIP ? "font-semibold text-primary" : "text-foreground",
            )}
          >
            {connection.sourceIP}
          </button>
          <span className="text-[11px] text-muted-foreground">{shortRouterName(connection.backendName)}</span>
        </div>
      </TableCell>
      <TableCell className="max-w-[260px] py-2">
        {policyGroup ? (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => onPickGroup(policyGroup)}
              className={cn(
                "inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium transition-colors",
                activeGroup === policyGroup
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-muted/40 hover:bg-muted",
              )}
            >
              {policyGroup}
            </button>
            {exitNode && exitNode !== policyGroup && (
              <>
                <ArrowRight className="size-3 shrink-0 text-muted-foreground" />
                <span className="max-w-[160px] truncate text-[11px] text-muted-foreground" title={exitNode}>
                  {exitNode}
                </span>
              </>
            )}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap py-2 text-right font-mono tabular-nums">
        <div className="text-foreground">↓ {formatBytes(connection.download)}</div>
        <div className="text-[11px] text-muted-foreground">↑ {formatBytes(connection.upload)}</div>
      </TableCell>
      <TableCell className="max-w-[200px] py-2">
        <div className="flex flex-col gap-0.5">
          <Badge
            variant="secondary"
            className={cn(
              "w-fit px-1.5 py-0 text-[10px]",
              responseStatus === "responded"
                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                : responseStatus === "rejected" || responseStatus === "suspectedTimeout" || responseStatus === "noResponse"
                  ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300"
                  : undefined,
            )}
          >
            {t(`response.${responseStatus}`)}
          </Badge>
          <span className="truncate text-[11px] text-muted-foreground" title={connection.rulePayload || connection.rule}>
            {connection.rulePayload || connection.rule || "—"}
          </span>
        </div>
      </TableCell>
      <TableCell className="whitespace-nowrap py-2 text-right tabular-nums text-muted-foreground">
        {new Date(connection.lastSeen).toLocaleTimeString()}
      </TableCell>
    </TableRow>
  );
}

function AllBackendConnections({ backends, autoRefresh }: { backends: Backend[]; autoRefresh: boolean }) {
  const t = useTranslations("diagnostics");
  const tm = useTranslations("diagnostics.multi");
  const locale = useLocale();
  const [minutes, setMinutes] = useState("3");
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<string>();
  const [device, setDevice] = useState<string>();
  const [selectedBackendId, setSelectedBackendId] = useState<number | "all">("all");
  const [activeOnly, setActiveOnly] = useState(false);
  const [cadence, setCadence] = useState<RefreshCadence>("1000");
  const [groupBy, setGroupBy] = useState<GroupMode>("device");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const minutesNumber = Number(minutes);
  const term = searchTerm(search);
  const querySearch = term || device || "";
  const refetchInterval = !autoRefresh || cadence === "paused" ? false : Number(cadence);
  const honkBackends = useMemo(() => backends.filter(backend => backend.type === "honk"), [backends]);

  const queries = useQueries({
    queries: backends.map(backend => ({
      queryKey: diagnosticKeys.connections(backend.id, minutesNumber, querySearch, 0, undefined, group),
      queryFn: () => api.getDiagnosticConnections(backend.id, minutesNumber, querySearch, 0, undefined, group),
      refetchInterval,
      retry: false,
    })),
  });

  const outboundQueries = useQueries({
    queries: honkBackends.map(backend => ({
      queryKey: diagnosticKeys.honkOutbounds(backend.id),
      queryFn: () => api.getHonkOutbounds(backend.id),
      refetchInterval: autoRefresh ? 15_000 : false,
      staleTime: 10_000,
      retry: false,
    })),
  });

  const all: LiveConnection[] = queries.flatMap((query, index) => {
    const backend = backends[index];
    return (query.data?.connections ?? []).map(connection => ({
      ...connection,
      backendId: backend.id,
      backendName: backend.name,
      sampledAt: query.data?.sampledAt ?? null,
      updatedAt: query.dataUpdatedAt,
    }));
  }).sort((a, b) => b.lastSeen - a.lastSeen || b.firstSeen - a.firstSeen || a.id.localeCompare(b.id));

  const groupScores = new Map<string, { active: number; bytes: number; seen: number }>();
  for (const query of outboundQueries) {
    for (const row of query.data?.outbounds ?? []) {
      if (row.kind !== "group" || !row.name) continue;
      const bytes = Number(row.upload_bytes) + Number(row.download_bytes);
      if (row.active_connections === 0 && bytes === 0) continue;
      const entry = groupScores.get(row.name) ?? { active: 0, bytes: 0, seen: 0 };
      entry.active += row.active_connections;
      entry.bytes += Number.isFinite(bytes) ? bytes : 0;
      groupScores.set(row.name, entry);
    }
  }
  for (const connection of all) {
    const name = connection.chains.at(-1);
    if (!name) continue;
    const entry = groupScores.get(name) ?? { active: 0, bytes: 0, seen: 0 };
    entry.seen += 1;
    groupScores.set(name, entry);
  }
  const topGroups = [...groupScores.entries()]
    .sort((a, b) => b[1].active - a[1].active || b[1].seen - a[1].seen || b[1].bytes - a[1].bytes || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([name]) => name);

  const lowerTerm = term.toLowerCase();
  const visible = all.filter(connection => {
    if (selectedBackendId !== "all" && connection.backendId !== selectedBackendId) return false;
    if (activeOnly && !connection.active) return false;
    if (group && connection.chains.at(-1) !== group) return false;
    if (device && connection.sourceIP !== device) return false;
    if (!lowerTerm) return true;
    return [connection.host, connection.destinationIP, connection.sourceIP, connection.process,
      connection.rule, connection.rulePayload, ...connection.chains]
      .some(value => value.toLowerCase().includes(lowerTerm));
  });

  const groupedSections = (() => {
    if (groupBy === "none") return null;
    const map = new Map<string, {
      key: string;
      label: string;
      routers: Set<string>;
      rows: LiveConnection[];
      active: number;
      upload: number;
      download: number;
    }>();
    for (const row of visible.slice(0, 200)) {
      const key = groupBy === "device" ? (row.sourceIP || "unknown") : (row.chains.at(-1) || "unknown");
      const entry = map.get(key) ?? {
        key,
        label: key,
        routers: new Set<string>(),
        rows: [],
        active: 0,
        upload: 0,
        download: 0,
      };
      entry.routers.add(shortRouterName(row.backendName));
      entry.rows.push(row);
      if (row.active) entry.active += 1;
      entry.upload += row.upload;
      entry.download += row.download;
      map.set(key, entry);
    }
    return [...map.values()].sort((a, b) => b.active - a.active || b.rows.length - a.rows.length || a.label.localeCompare(b.label));
  })();

  const hasFilters = Boolean(search || group || device || selectedBackendId !== "all" || activeOnly);
  const clearFilters = () => {
    setSearch("");
    setGroup(undefined);
    setDevice(undefined);
    setSelectedBackendId("all");
    setActiveOnly(false);
  };
  const toggleGroupCollapse = (key: string) => {
    setCollapsedGroups(prev => ({ ...prev, [key]: !prev[key] }));
  };
  const failed = backends.filter((_, index) => queries[index].isError);
  const waiting = queries.some(query => query.isPending && !query.data);
  const retryFailed = () => {
    queries.forEach((query, index) => { if (backends[index] && query.isError) void query.refetch(); });
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 pt-5">
          {/* Row 1: Search + Grouping + Cadence + Window + Active-only */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
              <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
              <Input
                className="h-9 pl-9"
                value={search}
                maxLength={200}
                onChange={event => setSearch(event.target.value)}
                placeholder={t("searchPlaceholder")}
                aria-label={t("searchPlaceholder")}
              />
            </div>

            <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5" role="group" aria-label={tm("groupBy")}>
              {(["device", "policy", "none"] as const).map(mode => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setGroupBy(mode)}
                  aria-pressed={groupBy === mode}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    groupBy === mode
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tm(mode === "device" ? "groupDevice" : mode === "policy" ? "groupPolicy" : "groupNone")}
                </button>
              ))}
            </div>

            <Button
              size="sm"
              variant={activeOnly ? "default" : "outline"}
              className="h-9 text-xs"
              aria-pressed={activeOnly}
              onClick={() => setActiveOnly(value => !value)}
            >
              {tm("activeOnly")}
            </Button>

            <Select value={autoRefresh ? cadence : "paused"} onValueChange={value => setCadence(value as RefreshCadence)} disabled={!autoRefresh}>
              <SelectTrigger className="h-9 w-32 text-xs" aria-label={tm("refreshCadence")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="500">{tm("cadence500ms")}</SelectItem>
                <SelectItem value="1000">{tm("cadence1s")}</SelectItem>
                <SelectItem value="2000">{tm("cadence2s")}</SelectItem>
                <SelectItem value="paused">{tm("cadencePaused")}</SelectItem>
              </SelectContent>
            </Select>

            <Select value={minutes} onValueChange={setMinutes}>
              <SelectTrigger className="h-9 w-28 text-xs" aria-label={t("minutes")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {(["1", "3", "5"] as const).map(value =>
                  <SelectItem key={value} value={value}>{tm("minutesValue", { count: value })}</SelectItem>)}
              </SelectContent>
            </Select>

            {hasFilters && (
              <Button size="sm" variant="ghost" className="h-9 text-xs" onClick={clearFilters}>
                <X className="size-3.5" />{tm("clearFilters")}
              </Button>
            )}
          </div>

          {/* Row 2: Common Policy Groups + Router quick filter */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div role="group" aria-label={tm("commonGroups")} className="flex flex-wrap items-center gap-1.5">
              <span className="mr-0.5 text-xs text-muted-foreground">{tm("commonGroups")}</span>
              <Button size="sm" variant={!group ? "default" : "outline"} className="h-6 rounded-full px-2.5 text-xs"
                aria-pressed={!group} onClick={() => setGroup(undefined)}>{tm("allGroups")}</Button>
              {topGroups.map(name => (
                <Button key={name} size="sm" variant={group === name ? "default" : "outline"}
                  className="h-6 rounded-full px-2.5 text-xs" aria-pressed={group === name}
                  onClick={() => setGroup(group === name ? undefined : name)}>{name}</Button>
              ))}
              {group && !topGroups.includes(group) && (
                <Button size="sm" variant="default" className="h-6 rounded-full px-2.5 text-xs" aria-pressed
                  onClick={() => setGroup(undefined)}>{group}</Button>
              )}
            </div>

            {backends.length > 1 && (
              <div role="group" aria-label={tm("backend")} className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant={selectedBackendId === "all" ? "secondary" : "outline"}
                  className="h-6 rounded-full px-2.5 text-xs" aria-pressed={selectedBackendId === "all"}
                  onClick={() => setSelectedBackendId("all")}>{tm("allBackends")}</Button>
                {backends.map((backend, index) => {
                  const query = queries[index];
                  const active = selectedBackendId === backend.id;
                  return (
                    <Button key={backend.id} size="sm" variant={active ? "secondary" : "outline"}
                      className="h-6 gap-1 rounded-full px-2.5 text-xs font-normal" aria-pressed={active}
                      onClick={() => setSelectedBackendId(active ? "all" : backend.id)}>
                      <span className="font-medium">{shortRouterName(backend.name)}</span>
                      <span className="tabular-nums opacity-75">
                        {query.isError ? "!" : query.data ? query.data.total : "…"}
                      </span>
                    </Button>
                  );
                })}
              </div>
            )}

            {device && (
              <Badge variant="secondary" className="gap-1 font-mono text-xs">
                {device}
                <button type="button" onClick={() => setDevice(undefined)} aria-label={tm("clearFilters")}>
                  <X className="size-3" />
                </button>
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{tm("connectionCoverage", { visible: visible.length, total: all.length })}</span>
            <span>
              {backends.map((backend, idx) => {
                const ts = queries[idx]?.data?.sampledAt;
                return `${shortRouterName(backend.name)} ${ts ? new Date(ts).toLocaleTimeString(locale) : "—"}`;
              }).join(" · ")}
            </span>
          </div>
        </CardContent>
      </Card>

      {failed.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 p-3 text-sm">
          <span>{tm("backendFailed", { names: failed.map(backend => backend.name).join("、") })}</span>
          <Button size="sm" variant="outline" onClick={retryFailed}>{t("retry")}</Button>
        </div>
      )}

      {waiting ? (
        <div className="h-64 animate-pulse rounded-xl bg-muted" aria-label={t("loading")} />
      ) : !visible.length ? (
        <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">{tm("noConnections")}</CardContent></Card>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <Table aria-label={tm("connectionsTab")}>
            <TableHeader>
              <TableRow className="bg-muted/30 text-xs">
                <TableHead>{tm("colTarget")}</TableHead>
                <TableHead>{tm("colDevice")}</TableHead>
                <TableHead>{tm("colRoute")}</TableHead>
                <TableHead className="text-right">{tm("colTraffic")}</TableHead>
                <TableHead>{tm("colStatus")}</TableHead>
                <TableHead className="text-right">{tm("colTime")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groupedSections ? groupedSections.map(section => {
                const collapsed = !!collapsedGroups[section.key];
                return (
                  <Fragment key={section.key}>
                    <TableRow
                      className="cursor-pointer bg-muted/40 hover:bg-muted/60"
                      onClick={() => toggleGroupCollapse(section.key)}
                    >
                      <TableCell colSpan={6} className="py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            {collapsed ? <ChevronRight className="size-4 text-muted-foreground" /> : <ChevronDown className="size-4 text-muted-foreground" />}
                            <span className={cn("font-semibold", groupBy === "device" && "font-mono")}>{section.label}</span>
                            <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                              {tm("groupMeta", { active: section.active, total: section.rows.length })}
                            </Badge>
                            {[...section.routers].map(name => (
                              <Badge key={name} variant="secondary" className="h-5 px-1.5 text-[10px] font-normal">{name}</Badge>
                            ))}
                          </div>
                          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            ↓ {formatBytes(section.download)} · ↑ {formatBytes(section.upload)}
                          </span>
                        </div>
                      </TableCell>
                    </TableRow>
                    {!collapsed && section.rows.map(connection => (
                      <ConnectionRow
                        key={`${connection.backendId}:${connection.id}`}
                        connection={connection}
                        activeDevice={device}
                        activeGroup={group}
                        onPickDevice={ip => setDevice(device === ip ? undefined : ip)}
                        onPickGroup={name => setGroup(group === name ? undefined : name)}
                      />
                    ))}
                  </Fragment>
                );
              }) : visible.slice(0, 200).map(connection => (
                <ConnectionRow
                  key={`${connection.backendId}:${connection.id}`}
                  connection={connection}
                  activeDevice={device}
                  activeGroup={group}
                  onPickDevice={ip => setDevice(device === ip ? undefined : ip)}
                  onPickGroup={name => setGroup(group === name ? undefined : name)}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function MultiHonkUsage({ backends, autoRefresh }: { backends: Backend[]; autoRefresh: boolean }) {
  const t = useTranslations("diagnostics.honkOutbounds");
  const tm = useTranslations("diagnostics.multi");
  const locale = useLocale();
  const [rangeKey, setRangeKey] = useState<RangeKey>("24");
  const [anchor, setAnchor] = useState(() => Date.now());
  const [provider, setProvider] = useState("all");
  const [group, setGroup] = useState("all");
  const [usageView, setUsageView] = useState<"table" | "flow">("table");
  const [source, setSource] = useState<SourceFilter>("outboundGroups");
  const [diagnosticGroup, setDiagnosticGroup] = useState<string | null>(null);
  const range = useMemo(() => ({
    start: new Date(anchor - RANGE_HOURS[rangeKey] * 3_600_000).toISOString(),
    end: new Date(anchor).toISOString(),
  }), [anchor, rangeKey]);
  const queries = useQueries({
    queries: backends.map(backend => ({
      queryKey: diagnosticKeys.honkUsage(backend.id, range),
      queryFn: () => api.getHonkUsage(backend.id, range),
      refetchInterval: autoRefresh ? 15_000 : false,
      retry: false,
    })),
  });
  const histories = backends.flatMap((backend, index) => {
    const data = queries[index]?.data;
    return data ? [{ backend, data }] : [];
  });
  const providerOptions = useMemo(() => [...new Set(histories.flatMap(({ data }) => [
    ...data.providers.map(item => item.provider),
    ...data.nodes.map(node => node.provider).filter(Boolean),
  ]))].sort(), [histories]);
  const groupOptions = useMemo(() => [...new Set(histories.flatMap(({ data }) =>
    data.rows.map(row => row.group).filter(Boolean)))].sort(), [histories]);

  const allEntries = useMemo(
    () => histories.flatMap(({ backend, data }) => data.rows.map(row => ({ backend, row }))),
    [histories],
  );
  const airportSummary = useMemo(() => summarizeAirports(allEntries, source), [allEntries, source]);
  const summaryTotals = useMemo(() => {
    const totals: Record<SummaryStateKind, number> = { provider: 0, unknown: 0, ambiguous: 0, builtin: 0 };
    for (const item of airportSummary) totals[item.kind] += item.totalBytes;
    return totals;
  }, [airportSummary]);
  const summaryLabel = (item: AirportPeriodSummary) => {
    if (item.kind === "provider") return item.provider;
    if (item.kind === "unknown") return t("unknownLabel");
    if (item.kind === "ambiguous") return t("ambiguousLabel");
    return t("builtinLabel");
  };

  const filteredRows: Array<{ backend: Backend; row: HonkUsageRow }> = allEntries
    .filter(({ row }) => {
      if (provider !== "all" && row.provider !== provider) return false;
      if (group !== "all" && row.group !== group) return false;
      if (source === "outboundGroups" && !(row.source === "outbound" && (row.kind === "group" || row.kind === "builtin"))) return false;
      if (source === "outbound" && row.source !== "outbound") return false;
      if (source === "connection" && row.source !== "connection") return false;
      return true;
    })
    .sort((a, b) => b.row.totalBytes - a.row.totalBytes || a.backend.name.localeCompare(b.backend.name));

  const time = (value: string | null | undefined) =>
    value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(locale) : "—";
  const failed = backends.filter((_, index) => queries[index]?.isError);
  const pending = queries.some(query => query.isPending && !query.data);
  const refresh = () => {
    setAnchor(Date.now());
    queries.forEach(query => { if (!query.isFetching) void query.refetch(); });
  };

  return (
    <div className="space-y-5">
      {failed.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 p-3 text-sm">
          <span>{tm("usageFailed", { names: failed.map(backend => backend.name).join("、") })}</span>
          <Button size="sm" variant="outline" onClick={refresh}>{t("retry")}</Button>
        </div>
      )}

      {pending && !histories.length ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label={t("historyLoading")} />
      ) : histories.length ? (
        <>
          {/* Section 1: Clean Deduplicated Subscription Quotas */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold">{tm("quotaOverviewTitle")}</h3>
                <p className="text-xs text-muted-foreground">{tm("quotaOverviewHint")}</p>
              </div>
              <Button variant="outline" size="sm" onClick={refresh}>
                <RefreshCw className="size-3.5" />{t("refresh")}
              </Button>
            </div>
            <MergedQuotaCards histories={histories} />
          </section>

          {/* Section 2: Period Airport x Policy Group Breakdown */}
          <Card>
            <CardHeader className="gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <CardTitle className="text-base">{t("periodSummaryTitle")}</CardTitle>
                  <CardDescription>{t("periodSummaryHint")}</CardDescription>
                </div>
                <div className="inline-flex flex-wrap rounded-lg border border-border bg-muted/30 p-0.5" role="group" aria-label={t("range24h")}>
                  {(["1", "6", "24", "168", "720"] as const).map(option => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => { setRangeKey(option); setAnchor(Date.now()); }}
                      aria-pressed={rangeKey === option}
                      className={cn(
                        "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                        rangeKey === option
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t(rangeLabelKey(option))}
                    </button>
                  ))}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              {airportSummary.length ? (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {airportSummary.map(item => (
                    <div
                      key={item.key}
                      className={cn(
                        "space-y-3 rounded-xl border p-4 text-sm",
                        item.kind === "provider"
                          ? "border-border bg-muted/15"
                          : "border-amber-300/60 bg-amber-50/40 dark:border-amber-800/50 dark:bg-amber-950/20",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          {item.kind === "provider" ? (
                            <button
                              type="button"
                              className="break-all text-left font-semibold underline-offset-2 hover:underline"
                              onClick={() => setProvider(provider === item.provider ? "all" : item.provider)}
                            >
                              {summaryLabel(item)}
                            </button>
                          ) : (
                            <span className="break-all font-semibold">{summaryLabel(item)}</span>
                          )}
                          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                            ↑ {formatBytes(item.upload)} · ↓ {formatBytes(item.download)}
                          </p>
                        </div>
                        <span className="shrink-0 text-base font-semibold tabular-nums">{formatBytes(item.totalBytes)}</span>
                      </div>

                      {item.byRouter.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                          {item.byRouter.map(router => (
                            <Badge key={router.name} variant="secondary" className="h-5 px-1.5 font-normal tabular-nums">
                              {router.name}: {formatBytes(router.totalBytes)}
                            </Badge>
                          ))}
                        </div>
                      )}

                      {item.groups.length > 0 && (
                        <div className="space-y-1.5 pt-1">
                          {item.groups.slice(0, 6).map(entry => {
                            const pct = item.totalBytes > 0 ? Math.min(100, (entry.totalBytes / item.totalBytes) * 100) : 0;
                            const isSelected = group === entry.name && (item.kind !== "provider" || provider === "all" || provider === item.provider);
                            return (
                              <button
                                key={entry.name}
                                type="button"
                                onClick={() => {
                                  if (item.kind === "provider") setProvider(item.provider);
                                  setGroup(group === entry.name ? "all" : entry.name);
                                }}
                                className={cn(
                                  "w-full rounded-md px-2 py-1 text-left transition-colors",
                                  isSelected ? "bg-primary/10 ring-1 ring-primary/40" : "hover:bg-muted/60",
                                )}
                              >
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="truncate font-medium">{entry.name}</span>
                                  <span className="shrink-0 tabular-nums text-muted-foreground">
                                    {formatBytes(entry.totalBytes)} · {pct.toFixed(0)}%
                                  </span>
                                </div>
                                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                                  <div className="h-full rounded-full bg-primary/70" style={{ width: `${Math.max(2, pct)}%` }} />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  {t("periodSummaryEmpty")}
                </p>
              )}

              {(summaryTotals.unknown > 0 || summaryTotals.ambiguous > 0 || summaryTotals.builtin > 0) && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg border border-amber-300/60 bg-amber-50/60 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
                  {summaryTotals.unknown > 0 && <span>{t("unknownTotals", { bytes: formatBytes(summaryTotals.unknown) })}</span>}
                  {summaryTotals.ambiguous > 0 && <span>{t("ambiguousTotals", { bytes: formatBytes(summaryTotals.ambiguous) })}</span>}
                  {summaryTotals.builtin > 0 && <span>{t("builtinTotals", { bytes: formatBytes(summaryTotals.builtin) })}</span>}
                </div>
              )}

              {/* Section 3: Clean Breakdown Table */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-semibold">{tm("detailsTitle")}</h4>
                    <span className="text-xs text-muted-foreground">{tm("rowsCount", { count: filteredRows.length })}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5" role="group" aria-label={tm("usageView")}>
                      <button type="button" aria-pressed={usageView === "table"} onClick={() => setUsageView("table")} className={cn("rounded px-2 py-1 text-xs", usageView === "table" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>{tm("tableView")}</button>
                      <button type="button" aria-pressed={usageView === "flow"} onClick={() => setUsageView("flow")} className={cn("rounded px-2 py-1 text-xs", usageView === "flow" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>{tm("flowView")}</button>
                    </div>
                    <Select value={provider} onValueChange={setProvider}>
                      <SelectTrigger className="h-8 w-36 text-xs" aria-label={t("providerFilter")}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t("allProviders")}</SelectItem>
                        {providerOptions.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Select value={group} onValueChange={setGroup}>
                      <SelectTrigger className="h-8 w-36 text-xs" aria-label={t("groupFilter")}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t("allGroups")}</SelectItem>
                        {groupOptions.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {(provider !== "all" || group !== "all") && (
                      <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => { setProvider("all"); setGroup("all"); }}>
                        <X className="size-3.5" />{tm("clearFilters")}
                      </Button>
                    )}
                  </div>
                </div>

                {usageView === "flow" ? (
                  <UsageFlowDiagram
                    rows={filteredRows}
                    backendLabel={tm("flowBackend")}
                    providerLabel={tm("flowProvider")}
                    groupLabel={tm("flowGroup")}
                    otherGroupLabel={tm("flowOther")}
                    emptyLabel={tm("flowEmpty")}
                    detailTitle={tm("flowDetailTitle")}
                    detailHint={tm("flowDetailHint")}
                    detailUpload={t("upload")}
                    detailDownload={t("download")}
                    detailTotal={t("totalUsage")}
                    detailBackends={tm("flowDetailBackends")}
                    detailClose={tm("flowDetailClose")}
                    onSelectGroup={setDiagnosticGroup}
                  />
                ) : filteredRows.length ? (
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <Table aria-label={tm("detailsTitle")}>
                      <TableHeader>
                        <TableRow className="bg-muted/30 text-xs">
                          <TableHead>{tm("backend")}</TableHead>
                          <TableHead>{t("provider")}</TableHead>
                          <TableHead>{t("group")}</TableHead>
                          <TableHead>{t("outboundKind")}</TableHead>
                          <TableHead className="text-right">{t("upload")}</TableHead>
                          <TableHead className="text-right">{t("download")}</TableHead>
                          <TableHead className="text-right">{t("totalUsage")}</TableHead>
                          <TableHead className="text-right">{t("sampledConnections")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredRows.slice(0, 400).map(({ backend, row }) => (
                          <TableRow key={[backend.id, row.source, row.provider, row.group, row.kind, row.attribution].join(":")} className="text-xs">
                            <TableCell className="whitespace-nowrap font-medium">{shortRouterName(backend.name)}</TableCell>
                            <TableCell className="whitespace-normal break-words font-medium">
                              {row.provider || <AttributionBadge value={row.attribution} />}
                            </TableCell>
                            <TableCell className="max-w-52 whitespace-normal break-words">
                              {row.group && row.kind !== "builtin" ? (
                                <button
                                  type="button"
                                  className="text-left underline-offset-2 hover:underline"
                                  onClick={() => setDiagnosticGroup(row.group)}
                                >
                                  {row.group}
                                </button>
                              ) : (row.group || "—")}
                            </TableCell>
                            <TableCell><Badge variant="outline" className="text-[11px]">{t(kindLabelKey(row.kind))}</Badge></TableCell>
                            <TableCell className="text-right tabular-nums">{formatBytes(row.upload)}</TableCell>
                            <TableCell className="text-right tabular-nums">{formatBytes(row.download)}</TableCell>
                            <TableCell className="text-right font-medium tabular-nums">{formatBytes(row.totalBytes)}</TableCell>
                            <TableCell className="text-right tabular-nums">{row.connections.toLocaleString(locale)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                    {t("historyEmpty")}
                  </p>
                )}
                {diagnosticGroup && (
                  <GroupAttributionPanel
                    group={diagnosticGroup}
                    entries={histories.map(({ backend, data }) => ({
                      backend,
                      diagnostic: (data.groupDiagnostics ?? []).find(item => item.group === diagnosticGroup) ?? null,
                    }))}
                    onClose={() => setDiagnosticGroup(null)}
                  />
                )}
              </div>

              {/* Section 4: Collapsible Technical Diagnostics & Advanced Source Switcher */}
              <details className="rounded-lg border border-border/70 bg-muted/15 px-4 py-3 text-xs">
                <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-muted-foreground hover:text-foreground">
                  <SlidersHorizontal className="size-3.5" />
                  {tm("advancedToggle")}
                </summary>
                <div className="mt-4 space-y-4 border-t border-border/60 pt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">{t("sourceFilter")}:</span>
                    <Select value={source} onValueChange={value => setSource(value as SourceFilter)}>
                      <SelectTrigger className="h-8 w-52 text-xs" aria-label={t("sourceFilter")}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="outboundGroups">{t("sourceOutboundGroups")}</SelectItem>
                        <SelectItem value="connection">{t("sourceConnection")}</SelectItem>
                        <SelectItem value="outbound">{t("sourceOutbound")}</SelectItem>
                        <SelectItem value="all">{t("allSources")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-3 lg:grid-cols-2">
                    {histories.map(({ backend, data }) => (
                      <div key={backend.id} className="space-y-2 rounded-lg border border-border bg-background p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">{backend.name}</span>
                          <Badge variant="secondary" className={data.coverage.complete
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                            : "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300"}>
                            {data.coverage.complete ? t("coverageComplete") : t("coveragePartial")}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground">
                          {t("coverageSummary", { covered: data.coverage.coveredMinutes, expected: data.coverage.expectedMinutes })} · {t("sampleCoverage", {
                            first: time(data.coverage.firstObservedAt), last: time(data.coverage.lastObservedAt),
                          })}
                        </p>
                        {data.refreshFailed && <p role="alert" className="text-amber-700 dark:text-amber-400">{t("refreshFailed")}</p>}
                        {(() => {
                          const base = summaryBaseRows(data.rows.map(row => ({ backend, row })), source);
                          const totals: Record<SummaryStateKind, number> = { provider: 0, unknown: 0, ambiguous: 0, builtin: 0 };
                          for (const { row } of base) {
                            if (row.provider) continue;
                            if (row.attribution === "builtin") totals.builtin += row.totalBytes;
                            else if (row.attribution === "ambiguous") totals.ambiguous += row.totalBytes;
                            else totals.unknown += row.totalBytes;
                          }
                          if (!totals.unknown && !totals.ambiguous && !totals.builtin) return null;
                          return (
                            <div className="flex flex-wrap gap-3 text-amber-700 dark:text-amber-400">
                              {totals.unknown > 0 && <span>{t("unknownTotals", { bytes: formatBytes(totals.unknown) })}</span>}
                              {totals.ambiguous > 0 && <span>{t("ambiguousTotals", { bytes: formatBytes(totals.ambiguous) })}</span>}
                              {totals.builtin > 0 && <span>{t("builtinTotals", { bytes: formatBytes(totals.builtin) })}</span>}
                            </div>
                          );
                        })()}
                        {data.partialReasons.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {data.partialReasons.map(reason => (
                              <Badge key={reason} variant="outline" className="font-mono text-[10px]">{reason}</Badge>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </details>
            </CardContent>
          </Card>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("historyEmpty")}</p>
      )}
    </div>
  );
}

export function MultiBackendDiagnostics({ backends, autoRefresh }: { backends: Backend[]; autoRefresh: boolean }) {
  const t = useTranslations("diagnostics");
  const tm = useTranslations("diagnostics.multi");
  const queryClient = useQueryClient();
  const [tab, setTab] = useState("connections");
  const honkBackends = backends.filter(backend => backend.type === "honk");
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ["gateway-diagnostics"] }); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <Activity className="size-5" />{tm("title")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{tm("description")}</p>
        </div>
        <Button variant="outline" size="sm" onClick={refresh}><RefreshCw className="size-3.5" />{t("refresh")}</Button>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="connections">{tm("connectionsTab")}</TabsTrigger>
          {honkBackends.length > 0 && <TabsTrigger value="usage">{tm("usageTab")}</TabsTrigger>}
        </TabsList>
        <TabsContent value="connections" className="mt-4">
          <AllBackendConnections backends={backends} autoRefresh={autoRefresh} />
        </TabsContent>
        {honkBackends.length > 0 && (
          <TabsContent value="usage" className="mt-4">
            <MultiHonkUsage backends={honkBackends} autoRefresh={autoRefresh} />
          </TabsContent>
        )}
      </Tabs>
      {!honkBackends.length && <p className="text-xs text-muted-foreground">{tm("noHonk")}</p>}
    </div>
  );
}
