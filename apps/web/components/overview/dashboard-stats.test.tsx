import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { SERVICE_CATEGORIES, SERVICE_VERSION, type DashboardWindow, type EgressData, type ServiceData } from "@neko-master/shared";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";
import { policyBucket, previousLocalDay } from "@/lib/investigation";
import { dashboardStatsKeys } from "@/lib/stats-query-keys";
import { ServiceUsage } from "@/components/features/flow/service-usage";
import { buildHourlyTop5Series, hourlyChartData } from "@/components/features/stats/charts/hourly-policy-groups-chart";
import { EgressBreakdown } from "./egress-breakdown";
import { PathEvidence } from "./traffic-window";

const range = { start: "2026-10-09T15:58:00.000Z", end: "2026-10-09T16:03:00.000Z" };
const amount = { upload: 1024, download: 1024 };
const zero = { upload: 0, download: 0 };
function sample<T>(data: T): DashboardWindow<T> {
  return { backendId: 1, requested: range, effective: range, bucketSeconds: 300, persistedThrough: null,
    coverage: [{ backendId: 1, source: "connection", state: "partial", observedAt: null, lastSuccessAt: null,
      unit: null, observed: null, expected: null, reasons: ["coverage_unknown"] }], data };
}

describe("dashboard window UI", () => {
  it("uses real keys beyond 24 hours, separates gateway names and leaves holes without reported traffic", () => {
    const hours = Array.from({ length: 72 }, (_, i) => new Date(Date.parse(range.start) + i * 3600000).toISOString());
    const responses = ["A", "B"].map(scope => ({ ...range, end: new Date(Date.parse(hours[71]) + 3600000).toISOString(), scope, hours, open: [hours[71]],
      rows: [0, 71].map(i => ({ hour: hours[i], group: "Group", ...amount })) }));
    const series = buildHourlyTop5Series(responses, { proxyOnly: true, mode: "bytes" });
    expect(series.entries).toHaveLength(72);
    expect(series.seriesKeys).toEqual(["A · Group", "B · Group"]);
    expect(series.totalsByGroup.get("A · Group")).toBe(2048);
    expect(hourlyChartData(series.entries, series.seriesKeys)[1].series).toEqual([null, null]);
    expect(series.entries[71].isOpen).toBe(true);
  });

  it("keeps narrow and long ranges within the 180-bucket API budget and keys every identity", () => {
    expect(policyBucket(range)).toBe(60);
    expect(previousLocalDay(range)?.start).toBe("2026-10-08T15:58:00.000Z");
    for (const days of [1, 7, 30, 90]) {
      const end = new Date(Date.parse(range.start) + days * 86400000).toISOString();
      const step = policyBucket({ ...range, end }, 48) * 1000;
      expect(Math.ceil(Date.parse(end) / step) - Math.floor(Date.parse(range.start) / step)).toBeLessThanOrEqual(180);
    }
    expect(dashboardStatsKeys.services(1, range, "v1")).not.toEqual(dashboardStatsKeys.services(1, range, "v2"));
    expect(dashboardStatsKeys.egress(1, range, "outbound")).not.toEqual(dashboardStatsKeys.egress(2, range, "outbound"));
    expect(dashboardStatsKeys.peak(1, range, "upload")).not.toEqual(dashboardStatsKeys.peak(1, range, "download"));
  });

  it.each([["zh", zh], ["en", en]] as const)("renders %s service, evidence and egress views", (locale, messages) => {
    const client = new QueryClient();
    const result: ServiceData = { classificationVersion: SERVICE_VERSION, totals: amount, unknown: zero,
      services: [{ service: "chatgpt", category: "ai", ...amount }], categories: [{ category: "ai", ...amount }] };
    const egress: EgressData = { direct: amount, proxy: zero, other: zero, unknown: zero, blocked: zero, blockedCount: 3 };
    client.setQueryData(dashboardStatsKeys.version, { version: SERVICE_VERSION });
    client.setQueryData(dashboardStatsKeys.services(1, range, SERVICE_VERSION), sample(result));
    client.setQueryData(dashboardStatsKeys.egress(1, range, "connection"), sample(egress));
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
        <QueryClientProvider client={client}>
          <ServiceUsage backendId={1} timeRange={range} autoRefresh={false} />
          <EgressBreakdown backendIds={[1]} timeRange={range} autoRefresh={false} />
          <PathEvidence rows={[{ ...amount, sourceIP: "192.0.2.1", domain: "api.openai.com", ip: "", rule: "A",
            matchedRule: "RuleSet", rulePayload: "AI", group: "A", leaf: null, provider: null, attribution: "unknown" }]} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    expect(html).toContain("ChatGPT");
    expect(html).toContain("2 KB");
    expect(html).toContain("RuleSet");
    expect(html).toContain(messages.trafficWindow.unconfirmed);
    expect(html).toContain(messages.trafficWindow.direct);
    expect(Object.keys(messages.trafficWindow.names).sort()).toEqual(Object.keys(SERVICE_CATEGORIES).sort());
    client.clear();
  });
});
