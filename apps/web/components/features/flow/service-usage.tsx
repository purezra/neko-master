"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Boxes, ChevronDown } from "lucide-react";
import { SERVICE_VERSION, type DashboardRange, type UsageCategory, type UsageService } from "@neko-master/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PathEvidence, TrafficPair, TrafficWindow } from "@/components/overview/traffic-window";
import { api } from "@/lib/api";
import { useAuthState } from "@/lib/auth-queries";
import { useDashboardViewport } from "@/lib/hooks/use-dashboard-viewport";
import { trafficBytes } from "@/lib/investigation";
import { dashboardStatsKeys } from "@/lib/stats-query-keys";
import { cn, formatBytes } from "@/lib/utils";

type ServiceProps = { backendId?: number; timeRange: DashboardRange; autoRefresh: boolean };

function ServiceContribution({ backendId, timeRange, service, version, interval }: {
  backendId: number; timeRange: DashboardRange; service: UsageService; version: string; interval: number | false;
}) {
  const t = useTranslations("trafficWindow");
  const [deviceIP, setDeviceIP] = useState<string>();
  const query = useQuery({
    queryKey: dashboardStatsKeys.services(backendId, timeRange, version, service, deviceIP),
    queryFn: ({ signal }) => api.getServiceDetails(backendId, timeRange, service, deviceIP, signal),
    refetchInterval: interval, staleTime: 60_000, retry: false,
  });
  return (
    <div className="min-w-0 space-y-2 px-2 pb-4">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-medium">{t("leaders")}</h4>
        {deviceIP && <Button size="sm" variant="outline" onClick={() => setDeviceIP(undefined)}>{t("allDevices")}</Button>}
      </div>
      <TrafficWindow query={query}>{detail => detail.classificationVersion !== version ?
        <p>{t("ruleChange")}</p> : (
          <>
            {detail.devices.map(device => (
              <button key={device.sourceIP} type="button" disabled={!device.sourceIP}
                className="flex w-full flex-wrap items-center justify-between gap-1 rounded px-1 py-1 text-sm hover:bg-muted"
                aria-pressed={deviceIP === device.sourceIP}
                onClick={() => setDeviceIP(deviceIP === device.sourceIP ? undefined : device.sourceIP)}>
                <span className="text-primary [overflow-wrap:anywhere]">{device.displayName || device.sourceIP || t("unknown")}</span>
                <TrafficPair value={device} />
              </button>
            ))}
            <PathEvidence rows={detail.byPath} />
          </>
        )}</TrafficWindow>
    </div>
  );
}

export function ServiceUsage({ backendId, timeRange, autoRefresh }: ServiceProps) {
  const t = useTranslations("trafficWindow");
  const { data: auth } = useAuthState();
  const [selected, setSelected] = useState<UsageService | null>(null);
  const [category, setCategory] = useState<UsageCategory | null>(null);
  const { ref, interval } = useDashboardViewport(autoRefresh);
  const catalog = useQuery({
    queryKey: dashboardStatsKeys.version, queryFn: ({ signal }) => api.getServiceVersion(signal),
    enabled: !!backendId, staleTime: 30_000, refetchInterval: interval ? 60_000 : false,
  });
  const query = useQuery({
    queryKey: dashboardStatsKeys.services(backendId, timeRange, catalog.data?.version ?? SERVICE_VERSION),
    queryFn: ({ signal }) => api.getServiceUsage(backendId!, timeRange, signal),
    enabled: !!backendId && !!catalog.data, refetchInterval: interval ? 60_000 : false,
    staleTime: autoRefresh ? 30_000 : 300_000, retry: false,
  });
  return (
    <Card ref={ref}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Boxes className="size-4 text-primary" />{t("usage")}</CardTitle>
      </CardHeader>
      <CardContent>
        {!backendId ? <p className="text-sm text-muted-foreground">{t("selectGateway")}</p> :
          catalog.isError ? <Button variant="outline" onClick={() => void catalog.refetch()}>{t("error")} · {t("retry")}</Button> :
          <TrafficWindow query={query}>{data => {
            const total = trafficBytes(data.totals);
            const active = data.categories.some(item => item.category === category) ? category : null;
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-2xl tabular-nums">{formatBytes(total)}</strong>
                  <p className="text-xs text-muted-foreground">{t("version", { version: data.classificationVersion })}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {data.categories.map(item =>
                    <Button key={item.category} variant={active === item.category ? "default" : "outline"} size="sm"
                      className="h-auto min-h-8 max-w-full whitespace-normal py-1 text-center [overflow-wrap:anywhere]"
                      aria-pressed={active === item.category} onClick={() => setCategory(active === item.category ? null : item.category)}>
                      {t(`categories.${item.category}`)} · {formatBytes(trafficBytes(item))}
                    </Button>)}
                </div>
                <div className="divide-y">
                  {data.services.filter(item => !active || item.category === active).map(item => {
                    const open = !auth?.showcaseMode && selected === item.service;
                    const share = total ? 100 * trafficBytes(item) / total : 0;
                    return (
                      <div key={item.service}>
                        <button type="button" className="w-full rounded-lg px-2 py-3 text-left hover:bg-muted/50"
                          disabled={auth?.showcaseMode} aria-expanded={open} onClick={() => setSelected(open ? null : item.service)}>
                          <span className="flex flex-wrap items-center justify-between gap-2 text-sm">
                            <span className="flex items-center gap-2 font-medium">
                              {!auth?.showcaseMode && <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} />}
                              {t(`names.${item.service}`)}
                            </span>
                            <TrafficPair value={item} />
                            <span className="tabular-nums">{formatBytes(trafficBytes(item))} · {share.toFixed(1)}%</span>
                          </span>
                          <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-muted">
                            <span className="block h-full rounded-full bg-primary" style={{ width: share + "%" }} />
                          </span>
                        </button>
                        {open && <ServiceContribution backendId={backendId} timeRange={timeRange} service={item.service}
                          version={data.classificationVersion} interval={interval ? 60_000 : false} />}
                      </div>
                    );
                  })}
                </div>
              </>
            );
          }}</TrafficWindow>}
      </CardContent>
    </Card>
  );
}
