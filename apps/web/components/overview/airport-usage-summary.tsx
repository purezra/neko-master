"use client";

import { useQueries } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, Network, Route, Server } from "lucide-react";
import { countsTowardTotal, honkBuiltin, type HonkUsageHistory } from "@neko-master/shared";
import { api } from "@/lib/api";
import { diagnosticKeys } from "@/lib/stats-query-keys";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn, formatBytes } from "@/lib/utils";

interface TrafficBucket {
  upload: number;
  download: number;
  totalBytes: number;
  connections: number;
}

function emptyBucket(): TrafficBucket {
  return { upload: 0, download: 0, totalBytes: 0, connections: 0 };
}

function addToBucket(bucket: TrafficBucket, upload: number, download: number): void {
  bucket.upload += upload;
  bucket.download += download;
  bucket.totalBytes += upload + download;
}

function SummaryMetric({
  label,
  bucket,
  sub,
  icon: Icon,
  tone,
  value,
}: {
  label: string;
  bucket: TrafficBucket;
  sub: string;
  icon: React.ElementType;
  tone: string;
  value?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-muted/15 p-3.5">
      <div className="flex items-center gap-2 text-muted-foreground">
        <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-md", tone)}>
          <Icon className="size-3.5" />
        </span>
        <span className="truncate text-xs font-medium tracking-wide">{label}</span>
      </div>
      <p
        className="mt-2.5 truncate text-lg font-semibold leading-none tabular-nums"
        title={value ?? formatBytes(bucket.totalBytes)}
      >
        {value ?? formatBytes(bucket.totalBytes)}
      </p>
      <p className="mt-1.5 truncate text-xs tabular-nums text-muted-foreground" title={sub}>{sub}</p>
    </div>
  );
}

export function AirportUsageSummary({
  backendIds,
  timeRange,
  autoRefresh = true,
}: {
  backendIds: number[];
  timeRange: { start: string; end: string };
  autoRefresh?: boolean;
}) {
  const t = useTranslations("airportSummary");
  const locale = useLocale();
  const queries = useQueries({
    queries: backendIds.map(backendId => ({
      queryKey: diagnosticKeys.honkUsage(backendId, timeRange),
      queryFn: () => api.getHonkUsage(backendId, timeRange),
      refetchInterval: autoRefresh ? 30_000 : false,
      staleTime: 15_000,
      retry: false,
    })),
  });

  if (!backendIds.length) return null;

  const histories = queries
    .map(query => query.data)
    .filter((data): data is HonkUsageHistory => Boolean(data));
  const failed = backendIds.filter((_, index) => queries[index]?.isError);
  const pending = queries.some(query => query.isPending && !query.data);

  const proxy = emptyBucket();
  const builtins = { DIRECT: emptyBucket(), REJECT: emptyBucket(), DROP: emptyBucket(), OTHER: emptyBucket() };
  const unattributed = emptyBucket();
  const providerBuckets = new Map<string, { label: string; bucket: TrafficBucket }>();

  for (const data of histories) {
    for (const row of data.rows ?? []) {
      if (!countsTowardTotal(row, "outbound")) continue;
      if (row.kind === "group") {
        addToBucket(proxy, row.upload, row.download);
        if (row.provider) {
          const key = JSON.stringify([data.backendId, row.provider]);
          const bucket = providerBuckets.get(key)?.bucket ?? emptyBucket();
          addToBucket(bucket, row.upload, row.download);
          const label = backendIds.length > 1 ? `${row.provider} · #${data.backendId}` : row.provider;
          providerBuckets.set(key, { label, bucket });
        } else {
          addToBucket(unattributed, row.upload, row.download);
        }
      } else if (row.kind === "builtin") {
        const bucket = builtins[honkBuiltin(row.group)];
        addToBucket(bucket, row.upload, row.download);
        bucket.connections += row.connections;
      }
    }
  }

  const providers = [...providerBuckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]));
  const hasData = proxy.totalBytes > 0 || Object.values(builtins).some(item => item.totalBytes || item.connections);
  const coverage = histories.map(data => data.coverage).filter(Boolean);
  const coverageIncomplete = coverage.some(item => !item.complete);
  const earliestObserved = coverage
    .map(item => item.firstObservedAt)
    .filter((value): value is string => Boolean(value))
    .sort()[0];
  const split = (bucket: TrafficBucket) =>
    t("uploadDownload", { upload: formatBytes(bucket.upload), download: formatBytes(bucket.download) });

  const retry = () => {
    queries.forEach(query => { if (query.isError || !query.data) void query.refetch(); });
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <Network className="size-4 text-primary" />
            {t("title")}
          </CardTitle>
          <p className="text-sm text-muted-foreground">{t("hint")}</p>
          {coverageIncomplete && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {t("coverageNote", {
                first: earliestObserved ? new Date(earliestObserved).toLocaleString(locale) : "—",
              })}
            </p>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {failed.length > 0 && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/60 bg-amber-50/60 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <span>{t("partialError", { count: failed.length })}</span>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={retry}>{t("retry")}</Button>
          </div>
        )}
        {pending && !histories.length ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" aria-busy="true" aria-label={t("loading")}>
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="h-[88px] animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : !histories.length && failed.length > 0 ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 p-4 text-sm">
            <span>{t("error")}</span>
            <Button size="sm" variant="outline" onClick={retry}>{t("retry")}</Button>
          </div>
        ) : !hasData ? (
          <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            {t("empty")}
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <SummaryMetric
              label={t("proxyTotal")}
              bucket={proxy}
              sub={split(proxy)}
              icon={Network}
              tone="bg-primary/10 text-primary"
            />
            {providers.map(([provider, { label, bucket }]) => (
              <SummaryMetric
                key={provider}
                label={label}
                bucket={bucket}
                sub={split(bucket)}
                icon={Server}
                tone="bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300"
              />
            ))}
            {unattributed.totalBytes > 0 && (
              <SummaryMetric
                label={t("unattributed")}
                bucket={unattributed}
                sub={split(unattributed)}
                icon={AlertTriangle}
                tone="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
              />
            )}
            {(["DIRECT", "REJECT", "DROP", "OTHER"] as const).map(kind => {
              const bucket = builtins[kind];
              if (kind !== "DIRECT" && !bucket.totalBytes && !bucket.connections) return null;
              const blocked = kind === "REJECT" || kind === "DROP";
              return <SummaryMetric
                key={kind}
                label={kind === "DIRECT" ? t("direct") : kind === "OTHER" ? t("otherBuiltin") : kind}
                bucket={bucket}
                value={blocked ? t("blockedCount", { count: bucket.connections }) : undefined}
                sub={split(bucket)}
                icon={blocked ? AlertTriangle : Route}
                tone={blocked ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"}
              />;
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
