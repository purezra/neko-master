import { afterEach, describe, expect, it, vi } from "vitest";
import { buildExportDatasets, type ExportSourceData } from "./dataset";
import { buildExportJsonPayload } from "./json";
import { buildExportCsv } from "./csv";

afterEach(() => vi.unstubAllEnvs());

describe("export timestamps", () => {
  it("exports all device details independently of Top N and retains IP-only visits and separate chains", () => {
    const range = { start: "2026-10-17T08:00:00Z", end: "2026-10-17T10:00:00Z" };
    const details = Array.from({ length: 12 }, (_, index) => ({
      sourceIP: `192.168.1.${index + 1}`, displayName: "Laptop", domain: index ? "sample.test" : "", ip: "203.0.113.1",
      rule: "Group", chain: index ? "Node > Group" : "DIRECT", totalUpload: 10, totalDownload: 30, totalConnections: 2, lastSeen: range.start,
    }));
    const datasets = buildExportDatasets({ sources: { devices: [], domains: [], ips: [], rules: [], countries: [], proxies: [], deviceDetails: details },
      enabled: { deviceDetails: true }, topN: 1, timeRange: range, backendName: "test", locale: "en" });
    expect(datasets[0].rows).toHaveLength(12);
    expect(datasets[0].rows[0]).toMatchObject({ domain: "", ip: "203.0.113.1", proxy: "DIRECT", policyGroup: "DIRECT", totalBytes: 40 });
    expect(datasets[0].rows[1]).toMatchObject({ displayName: "Laptop", policyGroup: "Group", proxy: "Node", chain: "Node > Group", rule: "Group" });
    const meta = { ...range, endExclusive: true, backendName: "test", topN: 1, exportedAt: new Date(range.end) };
    expect(buildExportJsonPayload(datasets, meta, "en").datasets.deviceDetails.rows).toHaveLength(12);
    expect(buildExportJsonPayload(datasets, meta, "en").datasets.deviceDetails.topN).toBeNull();
    expect(buildExportCsv(datasets, meta, "en")).toContain("Full Proxy Chain");
    expect(buildExportCsv(datasets, meta, "en")).toContain("all device details");
  });

  it.each(["Asia/Shanghai", "America/New_York"])("preserves instants while displaying Beijing time in %s", (zone) => {
    vi.stubEnv("TZ", zone);
    const raw = "2026-10-17T09:00:00";
    const stats = { totalUpload: 1, totalDownload: 2, totalConnections: 1, lastSeen: raw };
    const sources: ExportSourceData = {
      domains: [{ ...stats, domain: "example.test", ips: [], rules: [], chains: [] }],
      ips: [{ ...stats, ip: "203.0.113.1", domains: [], chains: [] }],
      rules: [{ ...stats, rule: "MATCH", finalProxy: "DIRECT" }],
      countries: [{ ...stats, country: "US", countryName: "US", continent: "NA" }],
      proxies: [{ ...stats, chain: "DIRECT" }],
      devices: [{ ...stats, sourceIP: "192.168.1.2" }],
    };
    const range = { start: "2026-10-17T08:00:00Z", end: "2026-10-17T10:00:00Z" };
    const datasets = buildExportDatasets({
      sources, enabled: { summary: false, domains: true, ips: true, rules: true, countries: true, proxies: true, devices: true },
      topN: 10, timeRange: range, backendName: "test", locale: "en",
    });
    const meta = { ...range, endExclusive: true, backendName: "test", topN: 10, exportedAt: new Date(range.end) };
    const json = buildExportJsonPayload(datasets, meta, "en");
    for (const dataset of Object.values(json.datasets)) {
      expect(dataset.rows[0].lastSeen).toBe("2026-10-17T17:00:00.000+08:00");
      expect(Date.parse(String(dataset.rows[0].lastSeen))).toBe(Date.parse(`${raw}Z`));
    }
    expect(json.meta.range.endExclusive).toBe(true);
    expect(buildExportCsv(datasets, meta, "en")).toContain("2026-10-17T17:00:00.000+08:00");
    expect(buildExportCsv(datasets, meta, "en")).toContain("[2026-10-17 16:00:00, 2026-10-17 18:00:00) (UTC+08:00)");
    // Dataset dates retain their instant; timezone conversion is serialization-only.
    expect((datasets[0].rows[0].lastSeen as Date).getTime()).toBe(Date.parse(`${raw}Z`));
  });
});


describe("export optimisations", () => {
  const range = { start: "2026-10-17T08:00:00Z", end: "2026-10-17T10:00:00Z" };
  const baseStats = { totalUpload: 1, totalDownload: 2, totalConnections: 1, lastSeen: "2026-10-17T09:00:00" };

  it("uses the dominant breakdown chain and splits full chains into dedicated datasets", () => {
    const datasets = buildExportDatasets({
      sources: {
        domains: [{ ...baseStats, domain: "sample.test", ips: [], rules: ["Group"], chains: ["short"] }],
        ips: [{ ...baseStats, ip: "203.0.113.1", domains: ["sample.test", "b.test", "c.test", "d.test", "e.test", "f.test"], chains: ["short"] }],
        rules: [{ ...baseStats, rule: "Group", finalProxy: "lexicographic max" }],
        countries: [], proxies: [], devices: [], deviceDetails: [],
        domainChains: [
          { entity: "sample.test", chain: "Node A > Group", totalUpload: 10, totalDownload: 90, totalConnections: 2 },
          { entity: "sample.test", chain: "Node B > Group", totalUpload: 5, totalDownload: 20, totalConnections: 1 },
        ],
        ipChains: [{ entity: "203.0.113.1", chain: "Node A > Group", totalUpload: 5, totalDownload: 15, totalConnections: 1 }],
        ruleChains: [
          { entity: "Group", chain: "Node A > Group", totalUpload: 4, totalDownload: 20, totalConnections: 1 },
          { entity: "Group", chain: "Node B > Group", totalUpload: 1, totalDownload: 4, totalConnections: 1 },
        ],
      },
      enabled: { domains: true, ips: true, domainChains: true, ipChains: true, rules: true },
      topN: 10, timeRange: range, backendName: "test", locale: "en",
    });
    const byId = Object.fromEntries(datasets.map(dataset => [dataset.id, dataset]));
    expect(byId.domains.rows[0]).toMatchObject({ mainChain: "Node A > Group", chainCount: 2 });
    expect(byId.domains.columns.map(column => column.key)).not.toContain("chains");
    expect(byId.ips.rows[0]).toMatchObject({ mainChain: "Node A > Group", chainCount: 1 });
    expect(String(byId.ips.rows[0].domains)).toContain("… (+1)");
    expect(byId.rules.rows[0]).toMatchObject({ mainChain: "Node A > Group", chainCount: 2 });
    expect(byId.domainChains.rows).toHaveLength(2);
    expect(byId.domainChains.rows[0]).toMatchObject({ domain: "sample.test", chain: "Node A > Group", totalBytes: 100 });
    expect(byId.ipChains.rows).toHaveLength(1);
  });

  it("sorts device details by traffic, applies the per-device limit and clears the Honk kernel pseudo-rule", () => {
    const details = [
      { sourceIP: "192.168.1.2", domain: "low.test", ip: "203.0.113.2", rule: "honk(domain(a))", matchedRule: "honk", rulePayload: "domain(a)", chain: "Node > Group", totalUpload: 1, totalDownload: 1, totalConnections: 1, lastSeen: "2026-10-17T09:00:00" },
      { sourceIP: "192.168.1.2", domain: "high.test", ip: "203.0.113.1", rule: "honk(domain(b))", matchedRule: "honk", rulePayload: "domain(b)", chain: "Node > Group", totalUpload: 10, totalDownload: 90, totalConnections: 2, lastSeen: "2026-10-17T09:00:00" },
      { sourceIP: "192.168.1.3", domain: "other.test", ip: "203.0.113.3", rule: "RuleSet", matchedRule: "RuleSet", rulePayload: "ai", chain: "DIRECT", totalUpload: 2, totalDownload: 8, totalConnections: 1, lastSeen: "2026-10-17T09:00:00" },
    ];
    const datasets = buildExportDatasets({
      sources: { domains: [], ips: [], rules: [], countries: [], proxies: [], devices: [], deviceDetails: details },
      enabled: { deviceDetails: true }, topN: 10, timeRange: range, backendName: "test", locale: "en",
      deviceDetailLimit: 1,
    });
    const dataset = datasets[0];
    expect(dataset.rows).toHaveLength(2);
    expect(dataset.rows[0]).toMatchObject({ sourceIP: "192.168.1.2", domain: "high.test", policyGroup: "Group", matchedRule: "domain(b)" });
    expect(dataset.rows[1]).toMatchObject({ sourceIP: "192.168.1.3", policyGroup: "DIRECT", matchedRule: "RuleSet" });
    expect(dataset.columns.map(column => column.key)).not.toContain("displayName");
    expect(dataset.columns.map(column => column.key)).not.toContain("groupName");
  });

  it("adds total traffic and Top N coverage metrics to the summary", () => {
    const datasets = buildExportDatasets({
      sources: {
        summary: { totalDownload: 70, totalUpload: 30, totalConnections: 1, totalDomains: 5, totalIPs: 5, totalProxies: 3, totalRules: 2, topDomains: [], topIPs: [], proxyStats: [], hourlyStats: [] },
        domains: [1, 2, 3, 4, 5].map((index) => ({ ...baseStats, domain: `d${index}.test`, totalUpload: 2, totalDownload: 8 - index, ips: [], rules: [], chains: [] })),
        ips: [], rules: [], countries: [], proxies: [], devices: [], deviceDetails: [],
      },
      enabled: { summary: true }, topN: 2, timeRange: range, backendName: "test", locale: "en",
    });
    const values = Object.fromEntries(datasets[0].rows.map(row => [row.metric, row.value]));
    expect(values["Total Traffic"]).toBe(100);
    expect(values["Domains Top 2 Sum"]).toBe(17);
    expect(values["Domains Top 2 Share"]).toBe("17.0%");
    expect(values["IPs Top 2 Sum"]).toBeUndefined();
  });
});
