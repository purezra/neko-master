import { describe, expect, it } from "vitest";
import { buildHourlyTop5Series, hourlyChartData } from "./hourly-policy-groups-chart";

describe("buildHourlyTop5Series", () => {
  const hours = Array.from({ length: 24 }, (_, idx) => {
    const ms = Date.parse("2026-12-19T09:00:00.000Z") + idx * 3_600_000;
    return new Date(ms).toISOString();
  });

  it("keeps real policy names separate from chart metadata and the Other bucket", () => {
    const groups = ["label", "ranked", "__other__", "__proto__", "a.b", "tail"];
    const result = buildHourlyTop5Series([{
      start: hours[0], end: hours[1], hours: [hours[0]],
      rows: groups.map((group, i) => ({ hour: hours[0], group, upload: 0, download: 6 - i })),
    }], { proxyOnly: false, mode: "bytes" });
    expect(result.entries[0].otherValue).toBe(1);
    expect(result.entries[0].values.__other__).toBe(4);
    expect(result.entries[0].values.__proto__).toBe(3);
    expect(result.entries[0].values["a.b"]).toBe(2);
    expect(result.entries[0].ranked).toHaveLength(5);
    const [point] = hourlyChartData(result.entries, result.seriesKeys);
    expect(point).not.toHaveProperty("values");
    expect(point.series).toEqual([6, 5, 4, 3, 2]);
    expect(point.ranked).toHaveLength(5);
  });

  it("merges multiple routers before picking Top 5 per hour and folding rank 6+ into Other", () => {
    const h = hours[23];
    const r1 = {
      start: hours[0],
      end: "2026-12-20T09:00:00.000Z",
      hours,
      rows: [
        { hour: h, group: "proxy", upload: 10, download: 90 },
        { hour: h, group: "openai", upload: 10, download: 50 },
        { hour: h, group: "cursor", upload: 5, download: 45 },
        { hour: h, group: "gemini", upload: 5, download: 35 },
        { hour: h, group: "telegram", upload: 5, download: 25 },
        { hour: h, group: "github", upload: 5, download: 15 },
        { hour: h, group: "DIRECT", upload: 20, download: 180 },
      ],
    };
    const r2 = {
      start: hours[0],
      end: "2026-12-20T09:00:00.000Z",
      hours,
      rows: [
        { hour: h, group: "github", upload: 10, download: 70 }, // boosts github to 100 total!
      ],
    };

    const bytes = buildHourlyTop5Series([r1, r2], { proxyOnly: false, mode: "bytes" });
    expect(bytes.entries).toHaveLength(24);
    const last = bytes.entries[23];
    expect(last.ranked.map(x => x.group)).toEqual(["DIRECT", "github", "proxy", "openai", "cursor"]);
    expect(last.otherBytes).toBe(70); // gemini (40) + telegram (30)
    expect(last.otherValue).toBe(70);

    const proxyOnlyPct = buildHourlyTop5Series([r1, r2], { proxyOnly: true, mode: "percent" });
    const lastProxy = proxyOnlyPct.entries[23];
    expect(lastProxy.ranked.map(x => x.group)).toEqual(["github", "proxy", "openai", "cursor", "gemini"]);
    expect(lastProxy.otherBytes).toBe(30); // telegram only
    const sumPct = lastProxy.otherValue + Object.values(lastProxy.values).reduce((a, b) => a + b, 0);
    expect(sumPct).toBeCloseTo(100, 1);
  });
});
