"use client";

import {
  Fragment,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Download, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { isAgentBackendUrl } from "@neko-master/shared";
import type { GatewayLogEntry, GatewayLogSummary } from "@neko-master/shared";
import {
  api,
  exportGatewayLogs,
  fetchGatewayLogs,
  type GatewayLogFilters,
  type TimeRange,
} from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import { useAuth } from "@/lib/auth";
import { downloadBlob } from "@/lib/export/file";
import {
  GATEWAY_LOG_DEFAULT_LIMIT,
  GATEWAY_LOG_EXPORT_LIMIT,
  GATEWAY_LOG_KINDS,
  GATEWAY_LOG_PAGE_SIZES,
  clampGatewayLogRange,
  formatGatewayLogTime,
  sharePercent,
  type GatewayLogKind,
} from "@/lib/gateway-errors";
import { useStableTimeRange } from "@/lib/hooks/use-stable-time-range";
import { QUERY_CONFIG } from "@/lib/query-config";
import { gatewayLogKeys, getBackendsQueryKey } from "@/lib/stats-query-keys";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type LevelFilter = "all" | "warning" | "error";
type KindFilter = "all" | GatewayLogKind;
type ExportFormat = "json" | "md";

const EMPTY_RANGE: TimeRange = { start: "", end: "" };

function Panel({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <Card className="min-w-0">
      <CardContent className="space-y-3 p-4">
        <div>
          <h3 className="text-sm font-medium">{title}</h3>
          {hint ? (
            <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>
          ) : null}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

function EmptyCard({ title, hint }: { title: string; hint: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-2 py-16 text-center">
        <ShieldAlert className="h-6 w-6 text-muted-foreground" />
        <p className="text-sm font-medium">{title}</p>
        <p className="max-w-md text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}

/**
 * Error-log sub-page. The global dashboard range is reused (never a local time
 * picker); ranges wider than the API's 31-day cap are clamped and disclosed.
 */
export function ErrorLogPanel({
  timeRange,
  backendId,
}: {
  timeRange: TimeRange;
  backendId?: number;
}) {
  const t = useTranslations("gatewayErrors");
  const tTabs = useTranslations("tabs.gateway");
  const { authState } = useAuth();
  const isShowcase = authState?.showcaseMode ?? false;

  const stableRange = useStableTimeRange(timeRange);
  const clamped = useMemo(
    () => (stableRange ? clampGatewayLogRange(stableRange) : null),
    [stableRange],
  );
  const range = clamped?.range;
  const rangeKey = range ?? EMPTY_RANGE;

  const backendsQuery = useQuery({
    queryKey: getBackendsQueryKey(),
    queryFn: () => api.getBackends(),
    staleTime: QUERY_CONFIG.STALE_TIME.STATIC,
  });
  const backend = backendsQuery.data?.find((item) => item.id === backendId);
  const unsupportedBackend =
    backend !== undefined &&
    (backend.type === "surge" || isAgentBackendUrl(backend.url));

  const [level, setLevel] = useState<LevelFilter>("all");
  const [kind, setKind] = useState<KindFilter>("all");
  const [group, setGroup] = useState("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [pageSize, setPageSize] = useState<number>(GATEWAY_LOG_DEFAULT_LIMIT);
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Every filter change starts from the first page; scrolling to an offset that
  // no longer exists in the filtered result set would show a blank table.
  const updateLevel = (value: LevelFilter) => {
    setLevel(value);
    setOffset(0);
  };
  const updateKind = (value: KindFilter) => {
    setKind(value);
    setOffset(0);
  };
  const updateGroup = (value: string) => {
    setGroup(value);
    setOffset(0);
  };
  const updatePageSize = (value: number) => {
    setPageSize(value);
    setOffset(0);
  };

  const filters = useMemo<GatewayLogFilters>(
    () => ({
      level: level === "all" ? undefined : level,
      kind: kind === "all" ? undefined : kind,
      group: group === "all" ? undefined : group,
      q: debouncedSearch.trim() || undefined,
    }),
    [level, kind, group, debouncedSearch],
  );
  const facetFilters = useMemo(
    () => ({ level: filters.level, kind: filters.kind, q: filters.q }),
    [filters.level, filters.kind, filters.q],
  );

  const canQuery = !!backendId && !!range && !isShowcase && !unsupportedBackend;

  // Group options deliberately ignore the group filter, otherwise the current
  // selection would hide every other option and trap the user. This query is also
  // the offset-independent source of `total`, which lets the page offset be clamped
  // without waiting for the list query itself.
  const groupOptionsQuery = useQuery({
    queryKey: gatewayLogKeys.summary(backendId, rangeKey, facetFilters),
    queryFn: () =>
      fetchGatewayLogs({
        backendId: backendId!,
        start: range!.start,
        end: range!.end,
        ...facetFilters,
        limit: 1,
        offset: 0,
      }),
    enabled: canQuery,
    staleTime: QUERY_CONFIG.STALE_TIME.DETAIL,
    retry: false,
  });

  // The dashboard refreshes on a rolling window, so `total` shrinks while the user
  // sits on a later page. Clamp the offset instead of remounting the panel: search,
  // filters, page size and expanded rows have to survive an auto-refresh.
  // The summary query ignores the group filter (it also feeds the facets), so it is
  // only an upper bound; this offset-independent count is keyed by the exact filter
  // set, so switching back to a cached filter never reuses another filter's total.
  const totalQuery = useQuery({
    queryKey: gatewayLogKeys.total(backendId, rangeKey, filters),
    queryFn: async () =>
      (
        await fetchGatewayLogs({
          backendId: backendId!,
          start: range!.start,
          end: range!.end,
          ...filters,
          limit: 1,
          offset: 0,
        })
      ).total,
    enabled: canQuery,
    staleTime: QUERY_CONFIG.STALE_TIME.DETAIL,
    retry: false,
  });

  const boundTotal = Math.min(
    groupOptionsQuery.data?.total ?? Number.MAX_SAFE_INTEGER,
    totalQuery.data ?? Number.MAX_SAFE_INTEGER,
  );
  const knownTotal = Number.isFinite(boundTotal) ? boundTotal : 0;
  const maxOffset =
    knownTotal === 0 ? 0 : Math.floor((knownTotal - 1) / pageSize) * pageSize;
  const pageOffset = Math.max(0, Math.min(offset, maxOffset));

  const logsQuery = useQuery({
    queryKey: gatewayLogKeys.list(
      backendId,
      rangeKey,
      filters,
      pageSize,
      pageOffset,
    ),
    queryFn: () =>
      fetchGatewayLogs({
        backendId: backendId!,
        start: range!.start,
        end: range!.end,
        ...filters,
        limit: pageSize,
        offset: pageOffset,
      }),
    enabled: canQuery,
    staleTime: QUERY_CONFIG.STALE_TIME.DETAIL,
    placeholderData: keepPreviousData,
    retry: false,
  });

  const forbidden =
    logsQuery.error instanceof ApiError && logsQuery.error.status === 403;
  const summary: GatewayLogSummary | undefined = logsQuery.data?.summary;
  const total = logsQuery.data?.total ?? 0;
  const entries = logsQuery.data?.entries ?? [];
  const groupOptions = groupOptionsQuery.data?.summary.byGroup ?? [];
  const from = total === 0 ? 0 : pageOffset + 1;
  const to = Math.min(pageOffset + pageSize, total);

  const kindLabel = (value: string | null) => {
    if (!value) return "-";
    return (GATEWAY_LOG_KINDS as readonly string[]).includes(value)
      ? t(`kinds.${value}`)
      : value;
  };
  const levelLabel = (value: string) =>
    value === "warning" || value === "error" ? t(`levels.${value}`) : value;

  const refresh = async () => {
    if (!canQuery) return;
    setRefreshing(true);
    try {
      await Promise.all([logsQuery.refetch(), groupOptionsQuery.refetch()]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleExport = async (format: ExportFormat) => {
    if (!backendId || !range) return;
    setExporting(format);
    try {
      const result = await exportGatewayLogs({
        backendId,
        start: range.start,
        end: range.end,
        ...filters,
        format,
        limit: GATEWAY_LOG_EXPORT_LIMIT,
      });
      downloadBlob(result.filename, result.blob);
    } catch {
      toast.error(t("exportFailed"));
    } finally {
      setExporting(null);
    }
  };

  const toggleRow = (entry: GatewayLogEntry) => {
    const key = `${entry.ts}|${entry.message}`;
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  if (isShowcase || forbidden) {
    return <EmptyCard title={t("showcaseTitle")} hint={t("showcaseHint")} />;
  }
  if (unsupportedBackend) {
    return <EmptyCard title={t("unsupportedTitle")} hint={t("unsupportedHint")} />;
  }
  if (!backendId || !range) {
    return (
      <EmptyCard title={tTabs("errorsEmpty")} hint={tTabs("errorsEmptyHint")} />
    );
  }

  const maxGroupCount = summary?.byGroup[0]?.count ?? 0;

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t("filters.level")}
              <Select value={level} onValueChange={(value) => updateLevel(value as LevelFilter)}>
                <SelectTrigger className="h-8 w-32" aria-label={t("filters.level")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("filters.allLevels")}</SelectItem>
                  <SelectItem value="warning">{t("levels.warning")}</SelectItem>
                  <SelectItem value="error">{t("levels.error")}</SelectItem>
                </SelectContent>
              </Select>
            </label>

            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t("filters.kind")}
              <Select value={kind} onValueChange={(value) => updateKind(value as KindFilter)}>
                <SelectTrigger className="h-8 w-40" aria-label={t("filters.kind")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("filters.allKinds")}</SelectItem>
                  {GATEWAY_LOG_KINDS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {t(`kinds.${value}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t("filters.group")}
              <Select value={group} onValueChange={updateGroup}>
                <SelectTrigger className="h-8 w-52" aria-label={t("filters.group")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("filters.allGroups")}</SelectItem>
                  {groupOptions.map((option) => (
                    <SelectItem key={option.name} value={option.name}>
                      {option.name} ({option.count})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            <label className="flex min-w-52 flex-1 flex-col gap-1 text-xs text-muted-foreground">
              {t("filters.keyword")}
              <span className="relative block">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t("filters.keywordPlaceholder")}
                  className="h-8 pl-7"
                />
              </span>
            </label>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refresh()}
                disabled={refreshing || logsQuery.isFetching}>
                <RefreshCw className={cn("mr-1 h-3.5 w-3.5", refreshing && "animate-spin")} />
                {t("filters.refresh")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleExport("json")}
                disabled={exporting !== null || total === 0}>
                <Download className="mr-1 h-3.5 w-3.5" />
                {exporting === "json" ? t("exporting") : t("filters.exportJson")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleExport("md")}
                disabled={exporting !== null || total === 0}>
                <Download className="mr-1 h-3.5 w-3.5" />
                {exporting === "md" ? t("exporting") : t("filters.exportMarkdown")}
              </Button>
            </div>
          </div>

          {clamped?.clamped ? (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              {t("rangeClamped")}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {logsQuery.isError ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-2 p-4 text-sm">
            <p>{t("loadFailed")}</p>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              {t("retry")}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-3">
            <Panel title={t("overview.byGroup")}>
              {summary && summary.byGroup.length > 0 ? (
                <div className="space-y-2">
                  {summary.byGroup.slice(0, 8).map((row) => (
                    <div key={row.name} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="min-w-0 truncate font-medium" title={row.name}>
                          {row.name}
                        </span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {t("overview.count", { count: row.count })} ·{" "}
                          {sharePercent(row.count, total)}%
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted dark:bg-muted/60">
                        <div
                          className="h-full rounded-full bg-primary/70 dark:bg-primary/60"
                          style={{
                            width: `${Math.max(2, Math.round((row.count / Math.max(1, maxGroupCount)) * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t("overview.noData")}</p>
              )}
            </Panel>

            <Panel title={t("overview.byKind")}>
              {summary && summary.byKind.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {summary.byKind.map((row) => (
                    <Badge
                      key={row.kind}
                      variant="outline"
                      className="gap-1 bg-muted/40 text-[11px] dark:bg-muted/30">
                      {kindLabel(row.kind)}
                      <span className="tabular-nums text-muted-foreground">{row.count}</span>
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t("overview.noData")}</p>
              )}
            </Panel>

            <Panel title={t("overview.byOwner")} hint={t("overview.ownerHint")}>
              {summary && summary.byOwner.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {summary.byOwner.map((row) => (
                    <Badge
                      key={row.owner}
                      variant="outline"
                      className="gap-1 bg-muted/40 text-[11px] dark:bg-muted/30">
                      {t(`owners.${row.owner}`)}
                      <span className="tabular-nums text-muted-foreground">{row.count}</span>
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t("overview.noData")}</p>
              )}
              <div className="border-t pt-2">
                <p className="mb-1 text-[11px] text-muted-foreground">
                  {t("overview.byDevice")}
                </p>
                {summary && summary.byDevice.length > 0 ? (
                  <ul className="space-y-1 text-xs">
                    {summary.byDevice.slice(0, 5).map((row) => (
                      <li key={row.ip} className="flex items-baseline justify-between gap-2">
                        <span className="truncate tabular-nums">{row.ip}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {t("overview.count", { count: row.count })}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">{t("overview.noData")}</p>
                )}
              </div>
            </Panel>
          </div>

          <Card>
            <CardContent className="space-y-3 p-0">
              {entries.length === 0 && !logsQuery.isPending ? (
                <div className="flex flex-col items-center gap-2 px-4 py-16 text-center">
                  <p className="text-sm font-medium">{tTabs("errorsEmpty")}</p>
                  <p className="max-w-md text-xs text-muted-foreground">
                    {tTabs("errorsEmptyHint")}
                  </p>
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-24">{t("table.time")}</TableHead>
                      <TableHead className="w-20">{t("table.level")}</TableHead>
                      <TableHead className="min-w-32">{t("table.group")}</TableHead>
                      <TableHead className="min-w-32">{t("table.rule")}</TableHead>
                      <TableHead className="min-w-28">{t("table.device")}</TableHead>
                      <TableHead className="min-w-40">{t("table.target")}</TableHead>
                      <TableHead className="w-24">{t("table.kind")}</TableHead>
                      <TableHead className="min-w-56">{t("table.message")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logsQuery.isPending
                      ? Array.from({ length: 6 }, (_, index) => (
                          <TableRow key={`skeleton-${index}`}>
                            <TableCell colSpan={8}>
                              <div className="h-5 animate-pulse rounded bg-muted" />
                            </TableCell>
                          </TableRow>
                        ))
                      : entries.map((entry) => {
                          const rowKey = `${entry.ts}|${entry.message}`;
                          const isExpanded = expanded.has(rowKey);
                          const when = formatGatewayLogTime(entry.ts);
                          return (
                            <Fragment key={rowKey}>
                            <TableRow
                              className={cn(
                                "cursor-pointer align-top",
                                isExpanded && "bg-muted/60 hover:bg-muted/60",
                              )}
                              onClick={() => toggleRow(entry)}
                              aria-expanded={isExpanded}
                              title={t("table.expandHint")}>
                              <TableCell
                                className="whitespace-nowrap tabular-nums text-xs"
                                title={when.title}>
                                {when.text}
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "text-[11px]",
                                    entry.level === "error"
                                      ? "border-destructive/40 bg-destructive/10 text-destructive dark:border-destructive/50 dark:bg-destructive/20"
                                      : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-300",
                                  )}>
                                  {levelLabel(entry.level)}
                                </Badge>
                              </TableCell>
                              <TableCell className="max-w-48 truncate text-xs" title={entry.groupName ?? undefined}>
                                {entry.groupName ?? "-"}
                              </TableCell>
                              <TableCell className="max-w-48 truncate text-xs" title={entry.matchRule ?? undefined}>
                                {entry.matchRule ?? "-"}
                              </TableCell>
                              <TableCell className="max-w-36 truncate text-xs tabular-nums">
                                {entry.deviceIp ?? "-"}
                              </TableCell>
                              <TableCell className="max-w-56 truncate text-xs" title={entry.target ?? undefined}>
                                {entry.target ?? "-"}
                              </TableCell>
                              <TableCell className="text-xs">{kindLabel(entry.errorKind)}</TableCell>
                              <TableCell className="max-w-72 text-xs">
                                <span className="block truncate">{entry.message}</span>
                              </TableCell>
                            </TableRow>
                            {isExpanded ? (
                              <TableRow className="bg-muted/40 hover:bg-muted/40">
                                <TableCell
                                  colSpan={8}
                                  className="whitespace-pre-wrap break-all text-xs text-muted-foreground">
                                  {entry.message}
                                </TableCell>
                              </TableRow>
                            ) : null}
                            </Fragment>
                          );
                        })}
                  </TableBody>
                </Table>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  {t("pagination.showing", { from, to, total })}
                </span>
                <div className="flex items-center gap-2">
                  <Select
                    value={String(pageSize)}
                    onValueChange={(value) => updatePageSize(Number(value))}>
                    <SelectTrigger className="h-8 w-auto gap-1 text-xs" aria-label={t("pagination.pageSize", { size: pageSize })}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {GATEWAY_LOG_PAGE_SIZES.map((size) => (
                        <SelectItem key={size} value={String(size)}>
                          {t("pagination.pageSize", { size })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pageOffset === 0 || logsQuery.isFetching}
                    onClick={() => setOffset(Math.max(0, pageOffset - pageSize))}>
                    {t("pagination.previous")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pageOffset + pageSize >= total || logsQuery.isFetching}
                    onClick={() => setOffset(pageOffset + pageSize)}>
                    {t("pagination.next")}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
