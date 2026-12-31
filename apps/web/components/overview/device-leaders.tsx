"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { LiveDevice, LiveOverview } from "@neko-master/shared";
import { ArrowDownLeft, ArrowUpRight, Laptop, Network, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatBytes, formatBytesPerSecond } from "@/lib/utils";
import { controlStatus, liveTotals } from "@/lib/gateway-health";
import type { Backend } from "@/lib/api";

type Sources = { backends: Backend[]; live: (LiveOverview | undefined)[] };
const speed = (n: number | null | undefined) => n == null ? "—" : formatBytesPerSecond(n);
const sorts = ["downloadBps", "uploadBps", "active", "bytes5m", "growth5m"] as const;
type Sort = typeof sorts[number];

export function LiveSummary({ backends, live, ids, onNavigate }: Sources & { ids: number[]; onNavigate: (id: string) => void }) {
  const t = useTranslations("observations");
  const totals = liveTotals(ids, live);
  const metrics = [
    { label: "downloadBps", value: speed(totals.downloadBps), Icon: ArrowDownLeft },
    { label: "uploadBps", value: speed(totals.uploadBps), Icon: ArrowUpRight },
    { label: "active", value: totals.activeConnections ?? "—", Icon: Network },
    { label: "devices", value: totals.activeDevices ?? "—", Icon: Laptop },
  ] as const;
  return <Card className="gap-3 py-4">
    <CardContent className="grid grid-cols-2 gap-3 px-4 sm:grid-cols-4 sm:px-6">
      {metrics.map(({ label, value, Icon }) => <div key={label} className="min-w-0">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon className="size-4 text-primary" />{t(label)}</div>
        <div className="mt-1 text-lg font-semibold tracking-tight tabular-nums sm:text-2xl">{value}</div>
      </div>)}
    </CardContent>
    <div className="mx-4 space-y-2 border-t pt-3 sm:mx-6">
      {backends.map((b, i) => {
        const sample = live[i];
        const state = sample?.state ?? "unknown";
        return <div key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
          <span className="flex max-w-full items-center gap-1.5 font-medium">
            <Radio className={state === "ok" ? "size-4 shrink-0 text-emerald-600 dark:text-emerald-400" : "size-4 shrink-0 text-amber-600 dark:text-amber-400"} />
            <span className="truncate">{b.name}</span>
            {!ids.includes(b.id) && <span className="shrink-0 text-muted-foreground">{t("role_reference")}</span>}
          </span>
          <button className="hover:underline" onClick={() => onNavigate("health")}>{t("control")} · {t(controlStatus([b]))}</button>
          <button className="hover:underline" onClick={() => onNavigate("diagnostics")}>{t("collection")} · {t(`state_${state}`)}</button>
          <span className="text-muted-foreground">↓ {speed(sample?.downloadBps)}　↑ {speed(sample?.uploadBps)}</span>
          <span className="text-muted-foreground">{t("counts", { connections: sample?.activeConnections ?? "—", devices: sample?.activeDevices ?? "—" })}</span>
          {sample?.sampledAt != null && <time className="text-muted-foreground sm:ml-auto">{new Date(sample.sampledAt).toLocaleTimeString()}</time>}
        </div>;
      })}
      {totals.partial && <p className="text-xs text-muted-foreground">{t("partialHint")}</p>}
    </div>
  </Card>;
}

function metric(row: LiveDevice, sort: Sort) {
  const value = row[sort];
  if (value === null) return "—";
  if (sort === "active") return value;
  if (sort === "uploadBps" || sort === "downloadBps") return speed(value);
  return (value < 0 ? "−" : "") + formatBytes(Math.abs(value));
}

export function DeviceLeaders({ backends, live, pending, onNavigate }: Sources & { pending: boolean; onNavigate: (id: string) => void }) {
  const t = useTranslations("observations");
  const [sort, setSort] = useState<Sort>("downloadBps");
  const rows = live.flatMap((sample, index) => sample && ["ok", "partial"].includes(sample.state)
    ? sample.devices.map(device => ({ ...device, backend: backends[index] })) : [])
    .filter(row => row[sort] !== null)
    .sort((a, b) => (b[sort] ?? 0) - (a[sort] ?? 0)).slice(0, 5);
  return <Card className="min-w-0">
    <CardHeader className="gap-3">
      <CardTitle className="flex items-center justify-between text-base">
        {t("leaders")}<Button size="sm" variant="ghost" onClick={() => onNavigate("devices")}>{t("details")}</Button>
      </CardTitle>
      <div className="flex flex-wrap gap-1">
        {sorts.map(key => <Button key={key} size="sm" className="h-7 px-2 text-xs" variant={key === sort ? "secondary" : "ghost"}
          aria-pressed={sort === key} onClick={() => setSort(key)}>{t(key)}</Button>)}
      </div>
    </CardHeader>
    <CardContent className="divide-y">
      {!rows.length && <p className="text-sm text-muted-foreground">{t(pending ? "loading" : "emptyLive")}</p>}
      {rows.map((row, index) => <div key={JSON.stringify([row.backend.id, row.sourceIP])} className="flex items-center gap-3 py-2.5 text-sm">
        <span className="text-xs text-muted-foreground">{index + 1}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium" title={row.sourceIP}>{row.sourceIP}</p>
          <p className="truncate text-xs text-muted-foreground">{[row.backend.name, row.leadingHost, row.outbound].filter(Boolean).join(" · ")}</p>
        </div>
        <span className="font-semibold tabular-nums">{metric(row, sort)}</span>
      </div>)}
    </CardContent>
  </Card>;
}
