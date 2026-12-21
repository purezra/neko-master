import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { buildExportCsv, buildExportCsvFiles } from "./csv";
import { buildExportDatasets } from "./dataset";
import { buildZipBytes } from "./zip";

const writerRequire = createRequire(createRequire(import.meta.url).resolve("write-excel-file/browser"));
const { unzipSync, strFromU8 } = writerRequire("fflate") as {
  unzipSync: (data: Uint8Array) => Record<string, Uint8Array>;
  strFromU8: (data: Uint8Array) => string;
};

describe("CSV bytes columns, metadata and split bundles", () => {
  const range = { start: "2026-10-18T02:00:00Z", end: "2026-10-18T04:00:00Z" };
  const datasets = buildExportDatasets({
    sources: {
      summary: { totalDownload: 1024 ** 3, totalUpload: 1024 ** 2, totalConnections: 12, totalDomains: 1, totalIPs: 1, totalProxies: 1, totalRules: 1, topDomains: [], topIPs: [], proxyStats: [], hourlyStats: [] },
      domains: [], ips: [], rules: [], countries: [], proxies: [], devices: [],
      deviceDetails: [
        { sourceIP: "192.168.1.2", domain: "a.test", ip: "203.0.113.1", rule: "Rule", matchedRule: "Rule", rulePayload: "", chain: "Node > Group", totalUpload: 100, totalDownload: 900, totalConnections: 2, lastSeen: "2026-10-18T03:00:00" },
      ],
    },
    enabled: { summary: true, deviceDetails: true },
    topN: 5, timeRange: range, backendName: "test", locale: "en",
  });
  const meta = {
    backendName: "test",
    start: range.start,
    end: range.end,
    endExclusive: true,
    requestedRange: { start: "2026-10-18T02:30:00Z", end: "2026-10-18T03:30:00Z" },
    topN: 5,
    exportedAt: new Date("2026-10-18T04:05:00Z"),
    deviceDetailLimit: 200,
  };

  it("exports raw byte sibling columns for summary and traffic tables", () => {
    const csv = buildExportCsv(datasets, meta, "en");
    expect(csv).toContain("Value(Byte)");
    expect(csv).toContain("Total Download,1.0000 GB,1073741824");
    expect(csv).toContain("Total Upload,1.00 MB,1048576");
    expect(csv).toContain("Total Traffic,1.0010 GB,1074790400");
    expect(csv).toContain("Total Traffic(Byte)");
    expect(csv).toContain("1000");
    expect(csv).toContain("Top 5 (device details: Top 200 per device)");
    expect(csv).toContain("Requested: 2026-10-18 10:30:00 ~ 2026-10-18 11:30:00 (UTC+08:00)");
    expect(csv).toContain("Range: [2026-10-18 10:00:00, 2026-10-18 12:00:00) (UTC+08:00)");
  });

  it("builds a valid zip bundle with one standalone table per dataset", () => {
    const files = buildExportCsvFiles(datasets, meta, "en");
    expect(files.map(file => file.name)).toEqual([
      "00-export-info.csv", "01-summary.csv", "02-deviceDetails.csv",
    ]);
    expect(files[1].content).toContain("Metric,Value,Value(Byte)");
    expect(files[2].content).toContain("Destination IP");
    expect(files[0].content).toContain("Range (actual)");
    const bytes = buildZipBytes(files, new Date("2026-10-18T04:05:00Z"));
    const unzipped = unzipSync(bytes);
    expect(Object.keys(unzipped).sort()).toEqual(files.map(file => file.name).sort());
    for (const file of files) {
      expect(strFromU8(unzipped[file.name])).toBe(file.content.replace(/^\uFEFF/, ""));
    }
  });
});
