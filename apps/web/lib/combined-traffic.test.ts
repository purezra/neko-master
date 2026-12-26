import { describe, expect, it } from "vitest";
import { parseBackendSelection, resolveSelectedBackends } from "./backend-selection";
import { mergeTrafficTrends, sumTraffic } from "./combined-traffic";

const backends = [
  { id: 1, listening: false, is_active: false },
  { id: 3, listening: true, is_active: true },
  { id: 4, listening: true, is_active: false },
];

describe("dashboard backend scope", () => {
  it("uses the configured default and supports all live or explicitly checked backends", () => {
    expect(resolveSelectedBackends(backends, null).map(({ id }) => id)).toEqual([3, 4]);
    expect(resolveSelectedBackends(backends, parseBackendSelection("all")).map(({ id }) => id)).toEqual([3, 4]);
    expect(resolveSelectedBackends(backends, parseBackendSelection("1,3")).map(({ id }) => id)).toEqual([1, 3]);
    expect(resolveSelectedBackends(backends, parseBackendSelection("4,4,99,junk")).map(({ id }) => id)).toEqual([4]);
    expect(resolveSelectedBackends(backends, parseBackendSelection("99")).map(({ id }) => id)).toEqual([3]);
  });

  it("merges explicit offsets and fractional UTC keys without dropping timestamped rows", () => {
    const points = ["2026-12-02T16:00:00+08:00", "2026-12-02T08:00:00.000", "2026-12-02 08:00:00"];
    expect(mergeTrafficTrends(points.map(time => [{ time, upload: 1, download: 2 }]))).toEqual([
      { time: "2026-12-02T08:00:00.000Z", upload: 3, download: 6 },
    ]);
  });

  it("rolls minutes into the coarsest backend bucket regardless of response order", () => {
    const minutes = [
      { time: "2026-12-02T08:00:00Z", upload: 1, download: 2 },
      { time: "2026-12-02T08:59:00Z", upload: 2, download: 3 },
    ];
    const hours = [{ time: "2026-12-02T08:00:00Z", upload: 4, download: 5, bucketMinutes: 60 }];
    for (const series of [[minutes, hours], [hours, minutes]]) {
      expect(mergeTrafficTrends(series)).toEqual([
        { time: "2026-12-02T08:00:00.000Z", upload: 7, download: 10, bucketMinutes: 60 },
      ]);
    }
  });

  it("adds totals and aligns UTC trend buckets before summing all sources", () => {
    expect(sumTraffic([
      { totalUpload: 1, totalDownload: 2, totalConnections: 3 },
      { totalUpload: 4, totalDownload: 5, totalConnections: 6 },
    ])).toEqual({ totalUpload: 5, totalDownload: 7, totalConnections: 9 });
    const points = [{ time: "2026-12-02T08:00:00", upload: 2, download: 3 }];
    expect(mergeTrafficTrends([points, [
      { time: "2026-12-02 08:00:00Z", upload: 5, download: 7 },
      { time: "2026-12-02T08:01:00Z", upload: 11, download: 13 },
    ]])).toEqual([
      { time: "2026-12-02T08:00:00.000Z", upload: 7, download: 10 },
      { time: "2026-12-02T08:01:00.000Z", upload: 11, download: 13 },
    ]);
    expect(points[0].upload).toBe(2);
  });
});
