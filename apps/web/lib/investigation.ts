import type { DashboardRange, TrafficAmount } from "@neko-master/shared";

export const trafficBytes = (row: TrafficAmount) => row.upload + row.download;

export function policyBucket(range: DashboardRange, target = 180) {
  const start = Date.parse(range.start);
  const end = Date.parse(range.end);
  return [60, 300, 900, 3600, 86400].find(seconds =>
    Math.ceil(end / (seconds * 1000)) - Math.floor(start / (seconds * 1000)) <= Math.min(180, target),
  ) ?? 86400;
}

export function previousLocalDay(range: DashboardRange): DashboardRange | undefined {
  const start = new Date(range.start);
  const end = new Date(range.end);
  const span = end.getTime() - start.getTime();
  start.setDate(start.getDate() - 1);
  end.setDate(end.getDate() - 1);
  if (end.getTime() - start.getTime() !== span || end.getTime() > Date.parse(range.start)) return;
  return { start: start.toISOString(), end: end.toISOString() };
}

export function rangeLabel(range: DashboardRange, locale: string) {
  const formatter = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return formatter.formatRange(new Date(range.start), new Date(range.end));
}
