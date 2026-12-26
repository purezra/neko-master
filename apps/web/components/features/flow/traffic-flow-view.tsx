"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { BarChart3, Link2 } from "lucide-react";
import { StatsQueryError } from "@/components/features/stats/stats-query-error";
import { TopDomainsChart } from "@/components/features/stats";
import { DomainsTable, IPsTable } from "@/components/features/stats/table";
import {
  CountryTrafficList,
  WorldTrafficMap,
} from "@/components/features/countries";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { TimeRange } from "@/lib/api";
import type { FlowView } from "@/lib/types/dashboard";
import type { PageSize } from "@/lib/stats-utils";
import type { CountryStats } from "@neko-master/shared";

interface TrafficFlowViewProps {
  view: FlowView;
  countryData: CountryStats[];
  countriesError: boolean;
  countriesLoading?: boolean;
  onRetryCountries: () => void;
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
  countryData,
  countriesLoading,
  countriesError,
  onRetryCountries,
  activeBackendId,
  timeRange,
  autoRefresh,
}: TrafficFlowViewProps) {
  const countriesT = useTranslations("countries");
  const [sharedPageSize, setSharedPageSize] = useState<PageSize>(10);
  const [sortBy, setSortBy] = useState<"traffic" | "connections">("traffic");

  if (view === "domains") {
    return (
      <div className="space-y-5">
        <TopDomainsChart
          activeBackendId={activeBackendId}
          timeRange={timeRange}
        />
        <div className="min-w-0">
          <DomainsTable
            activeBackendId={activeBackendId}
            timeRange={timeRange}
            autoRefresh={autoRefresh}
            pageSize={sharedPageSize}
            onPageSizeChange={setSharedPageSize}
          />
        </div>
      </div>
    );
  }

  if (view === "ip") {
    return (
      <div className="min-w-0">
        <IPsTable
          activeBackendId={activeBackendId}
          timeRange={timeRange}
          autoRefresh={autoRefresh}
          pageSize={sharedPageSize}
          onPageSizeChange={setSharedPageSize}
        />
      </div>
    );
  }

  if (countriesError) {
    return <StatsQueryError title={countriesT("details")} onRetry={onRetryCountries} />;
  }
  if (countriesLoading) return <div className="h-72 animate-pulse rounded-2xl bg-muted" aria-busy="true" />;

  return (
    <div className="space-y-5">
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
    </div>
  );
}
