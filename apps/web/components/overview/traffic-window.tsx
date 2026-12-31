"use client";

import { useLocale, useTranslations } from "next-intl";
import type { DashboardWindow, TrafficAmount, TrafficPath } from "@neko-master/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { rangeLabel } from "@/lib/investigation";
import { formatBytes } from "@/lib/utils";

export function TrafficWindow<T>({ query, children }: {
  query: UseQueryResult<DashboardWindow<T>>;
  children: (data: T) => ReactNode;
}) {
  const t = useTranslations("trafficWindow");
  const locale = useLocale();
  if (query.isError) return (
    <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
      {t("error")}<Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t("retry")}</Button>
    </div>
  );
  if (!query.data) return <div className="h-28 animate-pulse rounded-lg bg-muted" aria-busy aria-label={t("loading")} />;
  const { effective, coverage, data } = query.data;
  const [status] = coverage;
  if (status.state === "unsupported") return <p className="text-sm text-muted-foreground">{t("unsupported")}</p>;
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {effective && <span>{rangeLabel(effective, locale)}</span>}
        {status.reasons.includes("collecting") && <span>{t("collecting")}</span>}
        {(status.reasons.includes("minutes_expired") || status.reasons.includes("hours_expired")) && <span>{t("expired")}</span>}
        {status.source === "connection" && <span>{t("observedOnly")}</span>}
        {status.source === "outbound" && status.expected !== null && (
          <span>{t("coverage", { observed: status.observed ?? 0, expected: status.expected })}</span>
        )}
        {status.reasons.includes("counter_reset") && <span>{t("reset")}</span>}
        {status.reasons.includes("partial_sample") && <span>{t("partial")}</span>}
      </div>
      {data ? children(data) : <p className="text-sm text-muted-foreground">{t(effective ? "empty" : "tooShort")}</p>}
    </div>
  );
}

export function TrafficPair({ value }: { value: TrafficAmount }) {
  const t = useTranslations("trafficWindow");
  return <span className="text-xs tabular-nums text-muted-foreground">
    {t("pair", { upload: formatBytes(value.upload), download: formatBytes(value.download) })}
  </span>;
}

export function PathEvidence({ rows }: { rows: TrafficPath[] }) {
  const t = useTranslations("trafficWindow");
  const o = useTranslations("observations");
  return (
    <div className="min-w-0 space-y-2">
      <h4 className="text-sm font-medium">{t("paths")}</h4>
      {rows.map((item, index) => (
        <div key={index} className="space-y-1 rounded-lg bg-muted/50 px-3 py-2 text-xs [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="font-medium">{item.sourceIP || t("unknown")} → {item.domain || item.ip || t("unknown")}</span>
            <TrafficPair value={item} />
          </div>
          <p>{t("rule")} {item.matchedRule || t("unknown")} {item.rulePayload} · {t("group")} {item.group || t("unknown")}</p>
          <p className="text-muted-foreground">
            {t("node")} {item.leaf || t("unknown")} · {t("provider")} {item.attribution === "builtin" ? t("builtin")
              : item.attribution === "ambiguous" ? o("ambiguous") : item.provider || t("unconfirmed")}
          </p>
          {"reason" in item && <p>{t("evidence")} {t(`reasons.${item.reason}`)}</p>}
        </div>
      ))}
    </div>
  );
}
