/**
 * Pure helpers for the gateway error-log sub-page. The API rejects ranges wider
 * than 31 days, so the UI clamps first and explains the truncation; time/format
 * helpers stay here so they can be unit-tested without a DOM.
 */

export interface GatewayLogRange {
  start: string;
  end: string;
}

/** Must match the collector's GATEWAY_LOG_MAX_RANGE_DAYS. */
export const GATEWAY_LOG_RANGE_DAYS = 31;
export const GATEWAY_LOG_DEFAULT_LIMIT = 100;
export const GATEWAY_LOG_EXPORT_LIMIT = 2000;
export const GATEWAY_LOG_PAGE_SIZES = [50, 100, 200, 500] as const;

export const GATEWAY_LOG_LEVELS = ["warning", "error"] as const;
export type GatewayLogLevel = (typeof GATEWAY_LOG_LEVELS)[number];

export const GATEWAY_LOG_KINDS = [
  "timeout",
  "connect_error",
  "dns",
  "x509",
  "refused",
  "reset",
  "other",
] as const;
export type GatewayLogKind = (typeof GATEWAY_LOG_KINDS)[number];

export const GATEWAY_LOG_OWNERS = ["node", "dns", "unknown"] as const;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Clamp a global range to the API's 31-day window. Keeps the end (the part
 * users care about) and moves the start forward; `clamped` drives the notice.
 */
export function clampGatewayLogRange(range: GatewayLogRange): {
  range: GatewayLogRange;
  clamped: boolean;
} {
  const start = Date.parse(range.start);
  const end = Date.parse(range.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return { range, clamped: false };
  }
  const maxStart = end - GATEWAY_LOG_RANGE_DAYS * MS_PER_DAY;
  if (start >= maxStart) return { range, clamped: false };
  return {
    range: { start: new Date(maxStart).toISOString(), end: range.end },
    clamped: true,
  };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Local `HH:mm:ss` for same-day entries, `MM-DD HH:mm:ss` otherwise. The UTC
 * ISO instant is returned separately for the row's hover title.
 */
export function formatGatewayLogTime(
  ts: string,
  now: Date = new Date(),
): { text: string; title: string } {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return { text: "-", title: ts };
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return {
    text: sameDay ? clock : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${clock}`,
    title: date.toISOString(),
  };
}

/** `YYYYMMDD-HHmm` in UTC, matching the collector's export filename stamp. */
export function gatewayLogFileStamp(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "unknown";
  return new Date(time).toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
}

/** Fallback when the response carries no usable Content-Disposition filename. */
export function fallbackGatewayLogFilename(
  range: GatewayLogRange,
  format: "json" | "md",
): string {
  return `openclash-logs-${gatewayLogFileStamp(range.start)}-${gatewayLogFileStamp(range.end)}.${format}`;
}

/** Parse `attachment; filename="..."` (including RFC 5987 `filename*=UTF-8''...`). */
export function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const encoded = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header)?.[1]?.trim();
  if (encoded) {
    const unquoted = encoded.replace(/^"(.*)"$/, "$1");
    try {
      return decodeURIComponent(unquoted);
    } catch {
      return unquoted;
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header);
  const value = (plain?.[2] ?? plain?.[1])?.trim();
  return value ? value.replace(/^"(.*)"$/, "$1") : null;
}

/** Percentage of a total, rounded for display; 0 when the total is empty. */
export function sharePercent(count: number, total: number): number {
  if (!Number.isFinite(count) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.round((count / total) * 100);
}
