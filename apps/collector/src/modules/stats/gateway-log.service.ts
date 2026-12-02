import type {
  GatewayLogEntry,
  GatewayLogQueryResult,
  GatewayLogSummary,
} from '@neko-master/shared';
import type { StatsDatabase } from '../db/db.js';
import type { GatewayLogFilters } from '../../database/repositories/gateway-log.repository.js';

export type GatewayLogEngine = 'dae' | 'honk' | 'sing-box' | 'openclash';

export const GATEWAY_LOG_MAX_RANGE_DAYS = 31;
export const GATEWAY_LOG_DEFAULT_LIMIT = 100;
export const GATEWAY_LOG_MAX_LIMIT = 500;
export const GATEWAY_LOG_EXPORT_MAX_LIMIT = 2000;
/** The markdown report embeds at most this many raw lines. */
export const GATEWAY_LOG_MD_RAW_LIMIT = 500;
/** Upper bound for `offset`; beyond this SQLite raises SQLITE_MISMATCH (HTTP 500). */
export const GATEWAY_LOG_MAX_OFFSET = 1_000_000;

export type GatewayLogQueryParams = Omit<GatewayLogFilters, 'backendId'> & { backendId: number };

export interface GatewayLogExport {
  filename: string;
  contentType: string;
  body: string;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000;

export class GatewayLogService {
  constructor(private db: StatsDatabase) {}

  query(params: GatewayLogQueryParams, limit: number, offset: number): GatewayLogQueryResult {
    // Guard the boundary too: callers other than the HTTP layer (and any future
    // route) must not be able to hand SQLite an unbindable integer.
    const safeOffset = Number.isSafeInteger(offset) && offset > 0
      ? Math.min(offset, GATEWAY_LOG_MAX_OFFSET) : 0;
    return this.db.repos.gatewayLog.query(params, limit, safeOffset);
  }

  export(
    backendName: string,
    backendId: number,
    params: GatewayLogQueryParams,
    format: 'json' | 'md',
    limit: number,
    engine: GatewayLogEngine = 'openclash',
  ): GatewayLogExport {
    const filters: GatewayLogFilters = { ...params };
    const total = this.db.repos.gatewayLog.count(filters);
    const entries = this.db.repos.gatewayLog.page(filters, limit, 0).entries;
    const summary = this.db.repos.gatewayLog.summary(filters);
    const generatedAt = new Date().toISOString();
    const base = `${engine}-logs-${fileStamp(params.start)}-${fileStamp(params.end)}`;

    if (format === 'json') {
      return {
        filename: `${base}.json`,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          backend: { id: backendId, name: backendName },
          range: { start: params.start, end: params.end },
          generatedAt,
          total,
          truncated: entries.length < total,
          summary,
          entries,
        }),
      };
    }

    return {
      filename: `${base}.md`,
      contentType: 'text/markdown; charset=utf-8',
      body: renderGatewayLogMarkdown({
        backendName,
        backendId,
        start: params.start,
        end: params.end,
        generatedAt,
        total,
        entries,
        summary,
        engine,
      }),
    };
  }
}

/** Range validity shared by both endpoints; the caller turns a string into a 400. */
export function validateGatewayLogRange(start: string, end: string): string | null {
  const from = Date.parse(start);
  const to = Date.parse(end);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 'Invalid time range';
  if (from >= to) return 'The range must end after it starts';
  if (to - from > GATEWAY_LOG_MAX_RANGE_DAYS * MS_PER_DAY) {
    return `Choose a range of at most ${GATEWAY_LOG_MAX_RANGE_DAYS} days`;
  }
  return null;
}

/** `YYYYMMDD-HHmm`, always UTC, used in the download filename. */
function fileStamp(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return 'unknown';
  return new Date(time).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
}

function plus8(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso;
  return new Date(time + EIGHT_HOURS_MS).toISOString().replace('Z', '+08:00');
}

/** Table cells must not break the pipe layout on odd group names / payloads. */
function cell(value: string | null | undefined): string {
  if (!value) return '-';
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim() || '-';
}

export interface MarkdownReportInput {
  backendName: string;
  backendId: number;
  start: string;
  end: string;
  generatedAt: string;
  total: number;
  entries: GatewayLogEntry[];
  summary: GatewayLogSummary;
  engine?: GatewayLogEngine;
}

/**
 * Human-facing Chinese report. Two clocks confuse people when reading OpenClash
 * vs mihomo lines, so the range is printed in both UTC and +08:00.
 */
export function renderGatewayLogMarkdown(input: MarkdownReportInput): string {
  const { summary, entries } = input;
  const lines: string[] = [];
  const push = (...rows: string[]) => lines.push(...rows);

  push(
    `# ${input.engine === 'openclash' || !input.engine ? 'OpenClash' : input.engine === 'honk' ? 'Honk' : input.engine} 错误日志报告`,
    '',
    `- 后端：${input.backendName}（ID: ${input.backendId}）`,
    `- 时间范围（UTC）：${input.start} ~ ${input.end}`,
    `- 时间范围（+08:00）：${plus8(input.start)} ~ ${plus8(input.end)}`,
    `- 生成时间（UTC）：${input.generatedAt}`,
    `- 总条数：${input.total}`,
    '',
  );

  push('## 按代理组失败次数', '');
  if (summary.byGroup.length === 0) {
    push('时间范围内没有记录到失败连接。', '');
  } else {
    push('| 代理组 | 失败次数 |', '| --- | ---: |');
    for (const row of summary.byGroup.slice(0, 15)) {
      push(`| ${cell(row.name)} | ${row.count} |`);
    }
    if (summary.byGroup.length > 15) push('', '> 仅列出失败次数最多的前 15 个代理组。');
    const top = summary.byGroup[0];
    push('', `> 失败最多：${top.name}（${top.count} 次）。`, '');
  }

  push('## 按错误类型', '');
  if (summary.byKind.length === 0) {
    push('（无）', '');
  } else {
    push('| 错误类型 | 次数 |', '| --- | ---: |');
    for (const row of summary.byKind) push(`| ${cell(row.kind)} | ${row.count} |`);
    push('');
  }

  push('## 按责任方（启发式）', '');
  if (summary.byOwner.length === 0) {
    push('（无）', '');
  } else {
    push('| 责任方 | 次数 |', '| --- | ---: |');
    for (const row of summary.byOwner) push(`| ${cell(row.owner)} | ${row.count} |`);
    push('', '> 责任方由错误文本启发式推断（如证书/污染 IP 归为 DNS、节点地址 connect error 归为 node），仅作排查提示，不保证准确。', '');
  }

  push('## 失败最多的设备', '');
  if (summary.byDevice.length === 0) {
    push('（无）', '');
  } else {
    push('| 设备 IP | 失败次数 |', '| --- | ---: |');
    for (const row of summary.byDevice.slice(0, 15)) push(`| ${cell(row.ip)} | ${row.count} |`);
    push('');
  }

  push(
    `## 原始日志（最多 ${GATEWAY_LOG_MD_RAW_LIMIT} 条，正序）`,
    '',
  );
  if (entries.length === 0) {
    push('（无）', '');
  } else {
    const shown = entries.slice(0, GATEWAY_LOG_MD_RAW_LIMIT).slice().reverse();
    if (shown.length < input.total) {
      push(`> 已截断：共 ${input.total} 条，此处仅展示 ${shown.length} 条。`, '');
    }
    // The raw payload is kept verbatim (node host:port, nested `connect error`
    // chains) — the parsed columns alone cannot answer "which node died".
    push('```');
    for (const entry of shown) {
      push([
        entry.ts,
        entry.level,
        cell(entry.groupName),
        cell(entry.deviceIp),
        cell(entry.errorKind),
        entry.message.replace(/```/g, "'''"),
      ].join(' | '));
    }
    push('```', '');
  }

  push(
    '## 口径说明',
    '',
    '- 只记录 level=warning 的**失败**连接；成功的连接不会写入，因此「没有日志」不等于「网络正常」。',
    '- 时间已统一为 UTC（OpenClash 自身输出可能是本地 CST，两套时标不要混用）。',
    '- 日志来自网关实时流，因此不受路由器 /tmp/openclash.log 1MB 轮转清空的影响。',
    '- 错误类型与责任方为启发式判定，仅供参考，不保证准确。',
    '',
  );

  return lines.join('\n');
}
