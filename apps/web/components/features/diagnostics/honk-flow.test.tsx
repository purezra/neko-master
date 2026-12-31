import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { diagnosticKeys } from "@/lib/stats-query-keys";
import zh from "@/messages/zh.json";
import en from "@/messages/en.json";
import { AirportUsageSummary } from "@/components/overview/airport-usage-summary";
import { honkBuiltin, honkTotals, type HonkUsageRow } from "@neko-master/shared";
import { buildHonkFlow, summarizeAirports } from "@/lib/honk-flow";
import { formatBytes } from "@/lib/utils";
import { MultiBackendDiagnostics, UsageFlowDiagram } from "./multi-backend-diagnostics";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const bytes = 1024 ** 3;
const labels = { other: "Other", unknown: "Unknown", ambiguous: "Ambiguous", builtin: "Built-in" };
function entry(id: number, overrides: Partial<HonkUsageRow> = {}) {
  const row: HonkUsageRow = {
    provider: "Same", group: "Same", source: "outbound", kind: "group", attribution: "mapped",
    upload: bytes, download: 0, totalBytes: bytes, connections: 1, resets: 0, ...overrides,
  };
  return { backend: { id, name: "Same" }, row };
}

describe("Honk flow accounting", () => {
  it("keeps each of the three rendered labels at one GiB despite nested and sampled counters", () => {
    const rows = [entry(1), entry(1, { kind: "node" }), entry(1, { source: "connection", totalBytes: 800 })];
    expect(honkTotals(rows.map(item => item.row))).toEqual({ outbound: bytes, connection: 800 });
    const html = renderToStaticMarkup(<UsageFlowDiagram rows={rows} source="outbound"
      backendLabel="Router" providerLabel="Provider" groupLabel="Group" otherGroupLabel="Other"
      emptyLabel="Empty" unknownLabel="Unknown" ambiguousLabel="Ambiguous" builtinLabel="Built-in"
      detailTitle="" detailHint="" detailUpload="" detailDownload="" detailTotal="" detailBackends="" detailClose="" />);
    expect(html.split(">" + formatBytes(bytes) + "</text>")).toHaveLength(4);
    expect(html.match(/<path /g)).toHaveLength(2);
    expect(buildHonkFlow(rows, "connection", labels).columns[1][0].value).toBe(800);
  });

  it("isolates same-named routers, columns and collapsed groups even when labels coincide", () => {
    const rows = [entry(1), entry(2), entry(1, { group: "Other" }), entry(1, { group: "gone", provider: "", attribution: "unknown" })];
    const airports = summarizeAirports(rows, "outbound");
    expect(airports.filter(row => row.kind === "provider").map(row => row.totalBytes)).toEqual([2 * bytes, bytes]);
    const flow = buildHonkFlow(rows, "outbound", labels, 3);
    expect(flow.columns.map(nodes => nodes.length)).toEqual([2, 3, 4]);
    expect(new Set(flow.columns.flat().map(node => node.id)).size).toBe(9);
    for (const middle of flow.columns[1]) {
      for (const side of ["source", "target"] as const) {
        expect(flow.links.filter(link => link[side] === middle.id).reduce((sum, link) => sum + link.value, 0)).toBe(middle.value);
      }
    }
    expect(buildHonkFlow([], "outbound", labels).links).toEqual([]);
  });

  it("separates blocked traffic and unrecognized built-ins from direct traffic", () => {
    expect(summarizeAirports([entry(1, { provider: "", group: "block", kind: "builtin",
      attribution: "builtin", totalBytes: 0, upload: 0, connections: 8 })], "outbound"))
      .toMatchObject([{ builtin: "REJECT", connections: 8, totalBytes: 0 }]);
    const actions = ["direct", "block", "reject", "drop", "REJECT-DROP", "other-action"];
    expect(actions.map(honkBuiltin)).toEqual(["DIRECT", "REJECT", "REJECT", "DROP", "DROP", "OTHER"]);
    const flow = buildHonkFlow(actions.map(group => entry(1, { group, provider: "", attribution: "builtin", kind: "builtin" })), "outbound", labels);
    expect(flow.columns[1].map(node => node.label)).toEqual(["DIRECT", "REJECT", "DROP", "Built-in"]);
  });
});

describe("Multi-backend snapshots", () => {
  it.each(["zh", "en"])("renders two independent pages and off-page leaders in %s", locale => {
    const client = new QueryClient();
    const backends = [1, 2].map(id => ({
      id, name: "Gateway " + id, url: "", token: "", listening: true, enabled: true,
      is_active: false, created_at: "", updated_at: "",
    }));
    const range = { start: "2027-01-01T00:00:00Z", end: "2027-01-01T01:00:00Z" };
    for (const backend of backends) {
      client.setQueryData(diagnosticKeys.connectionPage(backend.id, { minutes: 3, search: "", activeOnly: false }), {
        backendId: backend.id, active: 120, matched: 135, returned: 100, nextCursor: "id.100",
        rows: Array.from({ length: 100 }, (_, index) => ({
          id: String(index), sourceIP: "192.0.2.1", host: "page-one.test", chains: ["DIRECT"],
          active: true, network: "tcp", lastSeen: 1000, firstSeen: 1000, upload: 0, download: 0,
        })),
        devices: [{ sourceIP: "192.0.2.135", bytes }], groups: [], truncatedReasons: ["page_pending"],
      });
      client.setQueryData(diagnosticKeys.honkUsage(backend.id, range), {
        backendId: backend.id, rows: [entry(backend.id).row,
          entry(backend.id, { kind: "builtin", attribution: "builtin", group: "DROP", provider: "", connections: 4 }).row],
      });
    }
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale={locale} messages={locale === "zh" ? zh : en} timeZone="UTC">
        <QueryClientProvider client={client}>
          <MultiBackendDiagnostics backends={backends} autoRefresh={false} />
          <AirportUsageSummary backendIds={[1, 2]} timeRange={range} autoRefresh={false} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    expect(html.match(/192\.0\.2\.135/g)).toHaveLength(2);
    expect(html.match(/100 (?:of|条 \/ 匹配) 135/g)).toHaveLength(2);
    expect(html.match(/title="page-one.test"/g)).toHaveLength(200);
    expect(html).toContain("Same · #1");
    expect(html).toContain("Same · #2");
    expect(html).toContain(locale === "zh" ? "阻断 8 次" : "8 blocked");
    client.clear();
  });
});
