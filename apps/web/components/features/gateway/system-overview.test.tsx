import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { TelemetryPoint } from "@neko-master/shared";
import { authKeys } from "@/lib/auth-queries";
import { telemetryKeys } from "@/lib/stats-query-keys";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";
import { makeTrend, SystemOverview } from "./system-overview";

const gauge = { current: null, average: null, peak: null, durationMs: 0 };
const point: TelemetryPoint = {
  agentId: "router-test", location: "router", bindingRevision: 1, samples: 3, seconds: 60,
  at: "2027-01-01T01:00:00Z", observedAt: "2027-01-01T01:00:20Z", uptimeSeconds: null,
  gauges: { cpu: gauge, temperature: gauge, memory: gauge, conntrack: gauge },
  interfaces: [{ name: "pppoe-wan", download: 0, upload: 123, downloadRate: 0, uploadRate: 110, uploadBps: 800,
    peakDownloadRate: 0, peakUploadRate: 110, minutes: 1, durationMs: 5000, gaps: [] }],
};

describe("SystemOverview", () => {
  it("keeps observed zero, absent sensors and missing intervals separate", () => {
    const points = [point, { ...point, at: "2027-01-01T01:02:00Z" }];
    expect(makeTrend(points, "pppoe-wan", "wan").map(r => r.main)).toEqual([0, null, 0]);
    expect(makeTrend(points, "pppoe-wan", "temperature").map(r => r.main)).toEqual([null, null, null]);
  });
  it.each([["en", en], ["zh", zh]] as const)("renders %s and flags utilization over 100%%", (locale, messages) => {
    const range = { start: point.at, end: "2027-01-01T01:01:00Z" };
    const cache = new QueryClient();
    cache.setQueryData(authKeys.state(), { enabled: false });
    cache.setQueryData(telemetryKeys.latest(1), { state: "ok", point, sync: { enabled: false } });
    cache.setQueryData(telemetryKeys.series(1, range), {
      points: [], source: "sqlite", retention: { minutesDays: 7, hoursDays: 30 }, reasons: ["no_samples"],
    });
    const html = renderToStaticMarkup(
      <NextIntlClientProvider messages={messages} locale={locale} timeZone="UTC">
        <QueryClientProvider client={cache}>
          <SystemOverview backendId={1} timeRange={range} autoRefresh={false} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    expect(html).toContain("110.0%");
    expect(html).toContain(messages.telemetry.capacity);
    expect(html).toContain(messages.telemetry.no_samples);
    expect(html).toContain("pppoe-wan");
    cache.clear();
  });
});
