"use client";

import { useLocale, useTranslations } from "next-intl";
import type { QuotaForecast } from "@neko-master/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn, formatBytes } from "@/lib/utils";
import type { Backend } from "@/lib/api";

const bytes = (n: number | null) => n === null ? "—" : formatBytes(n);
const order = { exhausted: 0, early: 1, unknown: 2, within: 3 };

export function QuotaPanel({ rows, backends, pending, asOf }: {
  rows: QuotaForecast[]; backends: Backend[]; pending: boolean; asOf?: string;
}) {
  const t = useTranslations("observations");
  const locale = useLocale();
  const display = rows.filter(row => row.primary || row.reason === "conflict" ||
    !rows.some(p => p.accountId === row.accountId && p.primary)).sort((a, b) => order[a.risk] - order[b.risk]);
  const date = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  return <Card>
    <CardHeader className="gap-1">
      <CardTitle className="text-base">{t("quota")}</CardTitle>
      <p className="text-xs text-muted-foreground">{asOf ? t("asOf", { date: date(asOf) }) : t("quotaHint")}</p>
    </CardHeader>
    <CardContent className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-4">
      {!display.length && <p className="text-sm text-muted-foreground">{t(pending ? "loading" : "emptyQuota")}</p>}
      {display.map(row => {
        const peers = row.reason === "conflict" ? [row] : rows.filter(p => p.accountId === row.accountId);
        const names = peers.map(p => backends.find(b => b.id === p.backendId)?.name).filter(Boolean);
        const metrics = [
          ["remaining", bytes(row.remaining)], ["total", bytes(row.total)], ["budget", bytes(row.dailyBudget)],
          ["today", bytes(row.today)], ["yesterday", bytes(row.yesterday)],
          ["daysLeft", row.daysLeft === null ? "—" : t("days", { days: row.daysLeft.toFixed(1) })],
          ["weekAverage", bytes(row.daily7)], ["monthAverage", bytes(row.daily30)],
          ["validDays", `${row.validDays7}/7 · ${row.validDays30}/30`],
        ];
        return <section key={JSON.stringify([row.backendId, row.kind, row.localId])} className="min-w-0 space-y-3 rounded-xl border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="min-w-0 break-all text-sm font-semibold">{row.name}</h3>
            <span className={cn("rounded-full bg-muted px-2 py-1 text-xs",
              (row.risk === "early" || row.risk === "exhausted") && "bg-destructive/10 text-destructive")}>{t(`risk_${row.risk}`)}</span>
          </div>
          <p className="break-words text-xs text-muted-foreground">{names.join(" · ")} · {date(row.observedAt)}</p>
          {row.used !== null && row.total !== null && <div className="h-1.5 overflow-hidden rounded-full bg-muted" title={bytes(row.used)}>
            <div className={cn("h-full rounded-full bg-primary", row.risk === "early" && "bg-amber-600 dark:bg-amber-400",
              row.risk === "exhausted" && "bg-destructive")} style={{ width: `${Math.min(100, 100 * row.used / row.total)}%` }} />
          </div>}
          <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6rem),1fr))] gap-2">
            {metrics.map(([key, value]) => <div key={key}>
              <dt className="text-xs text-muted-foreground">{t(key)}</dt>
              <dd className="text-sm font-medium tabular-nums">{value}</dd>
            </div>)}
          </dl>
          <div className="space-y-1 text-xs text-muted-foreground">
            {row.resetAt && <p>{t("reset", { date: date(row.resetAt) })}</p>}
            {row.expiresAt && <p>{t("expiry", { date: date(row.expiresAt) })}</p>}
            {row.reason && <p>{t(`reason_${row.reason}`)}</p>}
          </div>
        </section>;
      })}
    </CardContent>
  </Card>;
}
