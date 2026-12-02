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
  const buckets = new Map<number, TrafficTrendPoint>();
  for (const points of series) {
    for (const point of points) {
      const utc = point.time.replace(" ", "T");
      const time = Date.parse(utc.endsWith("Z") ? utc : `${utc}Z`);
      if (!Number.isFinite(time)) continue;
      const bucket = buckets.get(time);
      if (bucket) {
        bucket.upload += point.upload;
        bucket.download += point.download;
      } else {
        buckets.set(time, { ...point, time: new Date(time).toISOString() });
      }
    }
  }
  return [...buckets.entries()].sort(([a], [b]) => a - b).map(([, point]) => point);
}
