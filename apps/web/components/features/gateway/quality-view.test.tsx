import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import type { QualitySummary, QualityEventsPage } from "@neko-master/shared";
import zh from "@/messages/zh.json";
import en from "@/messages/en.json";
import { qualityKeys } from "@/lib/stats-query-keys";
import { QualityView } from "./quality-view";
import { EventTimeline } from "./event-timeline";

vi.mock("@/lib/auth", () => ({ useAuth: () => ({ isAuthenticated: true, authState: { enabled: true } }) }));
const range = { start: "2026-12-30T00:00:00Z", end: "2026-12-31T00:00:00Z" };
const props = { backendId: 9, timeRange: range, autoRefresh: false };
const summary: QualitySummary = {
  source: "sqlite", canManage: false, pending: 0, lastSyncedAt: null, listening: true,
  passive: { errors: 2, lastAt: range.start, kinds: [{ kind: "dns", count: 2 }] },
  groups: [{
    availability: null, coverage: 0, valid: 0, success: 0, restricted: 1, skipped: 0, timeouts: 0, planned: 1,
    p50: null, p95: null, rtt: null, firstAt: range.start, lastSuccess: null, lastFailure: null,
    last: { backendId: 9, targetId: "service-a", revision: "v1", pathId: "collector.reference",
      vantage: "collector", routeEvidence: "reference", result: "restricted", runId: "check",
      observedAt: range.start, scheduledAt: range.start, statusCode: 403, totalMs: 98, ttfbMs: 98,
      dnsMs: 2, tcpMs: null, tlsMs: null },
  }],
};
const events: QualityEventsPage = { active: 1, nextCursor: null, items: [{
  backendId: 9, id: "event", state: "recovering", ruleId: "collector", pathId: "gateway", revision: "",
  severity: "critical", subjectKey: "home", openedAt: range.start, lastAt: range.start,
  resolvedAt: null, acknowledgedAt: range.start, count: 3, uncertain: true, notify: true,
}] };

describe.each([["zh", zh], ["en", en]] as const)("quality views in %s", (locale, messages) => {
  it("renders restricted reference checks and keeps acknowledgement independent of recovery", () => {
    const client = new QueryClient();
    const t = messages.quality;
    client.setQueryData(qualityKeys.summary(9, range), summary);
    client.setQueryData(qualityKeys.events(9, range), events);
    const html = renderToStaticMarkup(
      <NextIntlClientProvider messages={messages} locale={locale} timeZone="UTC">
        <QueryClientProvider client={client}>
          <QualityView {...props} />
          <EventTimeline {...props} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    for (const text of [t.collector, t.result.restricted, t.unsupported, t.acknowledged, t.state.recovering, t.uncertain]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain(t.state.resolved + " · ");
    expect(html).not.toContain(t.check);
    expect(html).not.toContain("quality.rule.");
  });
  it("does not leak cached quality or events to another gateway", () => {
    const client = new QueryClient();
    client.setQueryData(qualityKeys.summary(9, range), summary);
    client.setQueryData(qualityKeys.events(9, range), events);
    const html = renderToStaticMarkup(
      <NextIntlClientProvider messages={messages} locale={locale} timeZone="UTC">
        <QueryClientProvider client={client}>
          <QualityView {...props} backendId={10} />
          <EventTimeline {...props} backendId={10} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    expect(html).toContain(messages.quality.loading);
    expect(html).not.toContain("service-a");
    expect(html).not.toContain("home");
  });
});
