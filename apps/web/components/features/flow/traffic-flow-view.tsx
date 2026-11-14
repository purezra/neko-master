"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { BarChart3, Globe, Link2 } from "lucide-react";
import { TopDomainsChart } from "@/components/features/stats";
import { DomainsTable, IPsTable } from "@/components/features/stats/table";
import {
  CountryTrafficList,
  WorldTrafficMap,
} from "@/components/features/countries";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import type { TimeRange } from "@/lib/api";
import type { FlowView } from "@/lib/types/dashboard";
import type { PageSize } from "@/lib/stats-utils";
import type { CountryStats } from "@neko-master/shared";

interface TrafficFlowViewProps {
  view: FlowView;
  onViewChange: (view: FlowView) => void;
  countryData: CountryStats[];
  activeBackendId?: number;
  timeRange: TimeRange;
  autoRefresh: boolean;
}

/**
 * Merged "flow" tab: domains / IPs / regions share one backend + range, and
 * only the active view mounts (so the underlying query keys stay untouched).
 */
export function TrafficFlowView({
  view,
  onViewChange,
  countryData,
  activeBackendId,
  timeRange,
  autoRefresh,
}: TrafficFlowViewProps) {
  const t = useTranslations("tabs.flow");
  const countriesT = useTranslations("countries");
  const [sharedPageSize, setSharedPageSize] = useState<PageSize>(10);
  const [sortBy, setSortBy] = useState<"traffic" | "connections">("traffic");

  return (
    <Tabs
      value={view}
      onValueChange={(value) => onViewChange(value as FlowView)}
      className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Globe className="h-5 w-5" />
            {t("title")}
          </h2>
          <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">
            {t("description")}
          </p>
        </div>
        <TabsList className="glass">
          <TabsTrigger value="domains">{t("domains")}</TabsTrigger>
          <TabsTrigger value="ip">{t("ip")}</TabsTrigger>
          <TabsTrigger value="regions">{t("regions")}</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="domains" className="space-y-6">
        <TopDomainsChart
          activeBackendId={activeBackendId}
          timeRange={timeRange}
        />
        <div className="overflow-hidden">
          <DomainsTable
            activeBackendId={activeBackendId}
            timeRange={timeRange}
            autoRefresh={autoRefresh}
            pageSize={sharedPageSize}
            onPageSizeChange={setSharedPageSize}
          />
        </div>
      </TabsContent>

      <TabsContent value="ip" className="overflow-hidden">
        <IPsTable
          activeBackendId={activeBackendId}
          timeRange={timeRange}
          autoRefresh={autoRefresh}
          pageSize={sharedPageSize}
          onPageSizeChange={setSharedPageSize}
        />
      </TabsContent>

      <TabsContent value="regions" className="space-y-6">
        {/* The map is the only spatial view — always expanded, never collapsed. */}
        <WorldTrafficMap data={countryData} />
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-3">
              <CardTitle className="text-lg font-semibold">
                {countriesT("details")}
              </CardTitle>
              <div className="flex items-center gap-0.5 rounded-lg bg-muted/50 p-0.5">
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "h-7 w-7 rounded-md transition-all",
                    sortBy === "traffic"
                      ? "bg-background shadow-sm text-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => setSortBy("traffic")}
                  title={countriesT("sortByTraffic")}
                  aria-label={countriesT("sortByTraffic")}>
                  <BarChart3 className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "h-7 w-7 rounded-md transition-all",
                    sortBy === "connections"
                      ? "bg-background shadow-sm text-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => setSortBy("connections")}
                  title={countriesT("sortByConnections")}
                  aria-label={countriesT("sortByConnections")}>
                  <Link2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <CountryTrafficList data={countryData} sortBy={sortBy} />
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  );
}
