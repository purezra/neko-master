"use client";

import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api, type Backend, type TimeRange } from "@/lib/api";
import { TrafficPair } from "./traffic-window";
import { rangeLabel } from "@/lib/investigation";
import { observationKeys } from "@/lib/stats-query-keys";
import { formatBytes } from "@/lib/utils";

const presets = ["selected", "7", "30", "90", "month"] as const;
const hour = 3_600_000;
const value = (n: number | null) => n === null ? "—" : formatBytes(n);

export function SourceComparison({ backends, range }: { backends: Backend[]; range: TimeRange }) {
  const t = useTranslations("observations");
  const locale = useLocale();
  const [preset, setPreset] = useState<typeof presets[number]>("7");
  const end = Math.floor(Date.parse(range.end) / hour) * hour;
  const start = new Date(preset === "selected" ? Date.parse(range.start) : end);
  if (preset === "month") {
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
  } else if (preset !== "selected") start.setDate(start.getDate() - Number(preset));
  const from = Math.ceil(start.getTime() / hour) * hour;
  const possible = end > from && end - from <= 92 * 24 * hour;
  const window = { start: new Date(from).toISOString(), end: new Date(end).toISOString() };
  const queries = useQueries({ queries: backends.map(b => ({
    queryKey: observationKeys.sources(b.id, window),
    queryFn: ({ signal }: { signal: AbortSignal }) => api.getReconciliation(b.id, window, signal),
    enabled: possible, staleTime: 60_000, retry: false,
  })) });
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle className="text-base">{t("sources")}</CardTitle>
      <div className="flex flex-wrap gap-1">
        {presets.map(id => <Button key={id} size="sm" variant={id === preset ? "secondary" : "ghost"}
          aria-pressed={id === preset} onClick={() => setPreset(id)}>{t(`range_${id}`)}</Button>)}
      </div>
    </CardHeader>
    <CardContent className="space-y-3">
      <p className="text-xs text-muted-foreground">{possible ? rangeLabel(window, locale) : t("noHours")}</p>
      {possible && queries.map((query, i) => {
        const data = query.data;
        const coverage = (v: number | null) => v === null ? "" : t("coverage", { value: (v * 100).toFixed(1) });
        return <section key={backends[i].id} className="rounded-lg border p-3">
          <h3 className="mb-2 truncate text-sm font-semibold">{backends[i].name}</h3>
          {query.isError ? <Button size="sm" variant="outline" onClick={() => void query.refetch()}>{t("retry")}</Button>
            : !data ? <p className="text-sm text-muted-foreground">{t("loading")}</p> :
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <div><dt className="text-xs text-muted-foreground">{t("connections")}</dt><dd>{value(data.connectionBytes)}</dd>
                {data.directions.connection && <dd><TrafficPair value={data.directions.connection} /></dd>}
                <dd className="text-xs text-muted-foreground">{t("observedOnly")}</dd>
                {data.connectionRange && data.connectionRange.start !== data.start &&
                  <dd className="text-xs text-muted-foreground">{rangeLabel(data.connectionRange, locale)}</dd>}
              </div>
              <div><dt className="text-xs text-muted-foreground">{t("outbound")}</dt><dd>{value(data.outboundBytes)}</dd>
                {data.outboundBytes !== null && data.directions.outbound && <dd><TrafficPair value={data.directions.outbound} /></dd>}
                <dd className="text-xs text-muted-foreground">{coverage(data.outboundCoverage)} {data.outboundPartial && data.outboundCoverage !== null && t("state_partial")}</dd>
              </div>
              <div><dt className="text-xs text-muted-foreground">WAN</dt><dd>{value(data.wanBytes)}</dd>
                {data.directions.wan && <dd><TrafficPair value={data.directions.wan} /></dd>}
                <dd className="text-xs text-muted-foreground">{coverage(data.wanCoverage)} {t(`state_${data.wanState}`)}</dd>
              </div>
              <div><dt className="text-xs text-muted-foreground">{t("ledger")}</dt>
                {!data.subscriptions.length && <dd>—</dd>}
                {data.subscriptions.map((s, index) => <dd key={index} className="break-all text-sm">{s.name} · {value(s.consumed)}</dd>)}
              </div>
            </dl>}
        </section>;
      })}
      <p className="text-xs leading-relaxed text-muted-foreground">{t("sourceHint")}</p>
    </CardContent>
  </Card>;
}
