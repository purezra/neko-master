import { parseApiTimestamp } from "@/lib/utils";
import type { TrafficTrendPoint } from "@neko-master/shared";

export interface TrafficTotals {
  totalUpload: number;
  totalDownload: number;
  totalConnections: number;
}

export function sumTraffic(rows: readonly TrafficTotals[]): TrafficTotals {
  return rows.reduce((total, row) => ({
    totalUpload: total.totalUpload + row.totalUpload,
    totalDownload: total.totalDownload + row.totalDownload,
    totalConnections: total.totalConnections + row.totalConnections,
  }), { totalUpload: 0, totalDownload: 0, totalConnections: 0 });
}

export function mergeTrafficTrends(series: readonly TrafficTrendPoint[][]): TrafficTrendPoint[] {
  // SQLite can return hourly rollups while another backend still has the
  // requested minute samples. Roll both up before computing the combined rate.
  const bucketMinutes = series.reduce((largest, points) =>
    points.reduce((size, point) => Math.max(size, point.bucketMinutes ?? 0), largest), 0);
  const span = bucketMinutes * 60_000;
  const buckets = new Map<number, TrafficTrendPoint>();
  for (const points of series) {
    for (const point of points) {
      const instant = parseApiTimestamp(point.time).getTime();
      const time = span ? Math.floor(instant / span) * span : instant;
      if (!Number.isFinite(time)) continue;
      const bucket = buckets.get(time);
      if (bucket) {
        bucket.upload += point.upload;
        bucket.download += point.download;
      } else {
        buckets.set(time, {
          ...point,
          time: new Date(time).toISOString(),
          ...(bucketMinutes ? { bucketMinutes } : {}),
        });
      }
    }
  }
  return [...buckets.entries()].sort(([a], [b]) => a - b).map(([, point]) => point);
}
