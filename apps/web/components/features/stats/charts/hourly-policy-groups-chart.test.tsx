import { describe, expect, it } from "vitest";
import { buildHourlyTop5Series } from "./hourly-policy-groups-chart";

describe("buildHourlyTop5Series", () => {
  const hours = Array.from({ length: 24 }, (_, idx) => {
    const ms = Date.parse("2026-12-19T09:00:00.000Z") + idx * 3_600_000;
    return new Date(ms).toISOString();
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
    expect(last.values.__other__).toBe(70);

    const proxyOnlyPct = buildHourlyTop5Series([r1, r2], { proxyOnly: true, mode: "percent" });
    const lastProxy = proxyOnlyPct.entries[23];
    expect(lastProxy.ranked.map(x => x.group)).toEqual(["github", "proxy", "openai", "cursor", "gemini"]);
    expect(lastProxy.otherBytes).toBe(30); // telegram only
    const sumPct = Object.values(lastProxy.values).reduce((a, b) => a + b, 0);
    expect(sumPct).toBeCloseTo(100, 1);
  });
});
