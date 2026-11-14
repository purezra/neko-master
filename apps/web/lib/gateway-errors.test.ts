import { describe, expect, it } from "vitest";
import {
  GATEWAY_LOG_RANGE_DAYS,
  clampGatewayLogRange,
  fallbackGatewayLogFilename,
  formatGatewayLogTime,
  parseContentDispositionFilename,
  sharePercent,
} from "./gateway-errors";

describe("gateway-errors helpers", () => {
  it("clamps a range wider than 31 days to the most recent 31 days", () => {
    const start = "2026-07-01T00:00:00.000Z";
    const end = "2026-10-01T00:00:00.000Z";
    const result = clampGatewayLogRange({ start, end });

    expect(result.clamped).toBe(true);
    expect(result.range.end).toBe(end);
    expect(
      (Date.parse(end) - Date.parse(result.range.start)) / (24 * 60 * 60 * 1000),
    ).toBe(GATEWAY_LOG_RANGE_DAYS);
  });

  it("keeps a range that already fits", () => {
    const start = "2026-09-01T00:00:00.000Z";
    const end = "2026-09-30T00:00:00.000Z";
    expect(clampGatewayLogRange({ start, end })).toEqual({
      range: { start, end },
      clamped: false,
    });
  });

  it("formats same-day entries as a local clock and other days with MM-DD", () => {
    const now = new Date(2026, 9, 14, 12, 0, 0);
    const sameDay = new Date(2026, 9, 14, 9, 5, 3).toISOString();
    const otherDay = new Date(2026, 9, 12, 23, 59, 59).toISOString();

    expect(formatGatewayLogTime(sameDay, now).text).toBe("09:05:03");
    expect(formatGatewayLogTime(otherDay, now).text).toBe("10-12 23:59:59");
    expect(formatGatewayLogTime(sameDay, now).title).toBe(sameDay);
    expect(formatGatewayLogTime("not-a-date")).toEqual({
      text: "-",
      title: "not-a-date",
    });
  });

  it("parses plain and RFC 5987 Content-Disposition filenames", () => {
    expect(
      parseContentDispositionFilename('attachment; filename="openclash-logs-1-2.json"'),
    ).toBe("openclash-logs-1-2.json");
    expect(
      parseContentDispositionFilename(
        "attachment; filename*=UTF-8''openclash-logs-%E4%B8%AD.json",
      ),
    ).toBe("openclash-logs-中.json");
    expect(parseContentDispositionFilename(null)).toBeNull();
  });

  it("builds a fallback filename from UTC start/end stamps", () => {
    expect(
      fallbackGatewayLogFilename(
        { start: "2026-10-01T08:30:00.000Z", end: "2026-10-02T09:45:00.000Z" },
        "md",
      ),
    ).toBe("openclash-logs-20261001-0830-20261002-0945.md");
  });

  it("computes rounded shares safely", () => {
    expect(sharePercent(1, 3)).toBe(33);
    expect(sharePercent(0, 0)).toBe(0);
  });
});
