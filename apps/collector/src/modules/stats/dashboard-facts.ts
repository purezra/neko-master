import type { DashboardDirection, EgressData, PolicySeries, UsageService } from '@neko-master/shared';
import type { DashboardPlan } from './dashboard-range.js';
import { add, egressKind, hops, peakRows, size, zero, type Fact } from './peak-attribution.js';
import type { ServiceRule } from './service-classifier.js';
import { detailService, summarizeServices } from './service-usage.service.js';

export type FactQuery =
  | { kind: 'policy'; bucketSeconds: number }
  | { kind: 'peak'; direction: DashboardDirection; limit: number }
  | { kind: 'egress' }
  | { kind: 'services'; rules: ServiceRule[] }
  | { kind: 'details'; rules: ServiceRule[]; service: UsageService; limit: number; sourceIP?: string };

export function dimensions(query: FactQuery): string {
  switch (query.kind) {
    case 'policy': return 'chain, rule';
    case 'egress': return 'chain';
    case 'services': return 'domain';
    default: return 'source_ip, domain, ip, rule, matched_rule, rule_payload, chain';
  }
}

export function pathOrder(query: FactQuery): string {
  if (query.kind !== 'details' && query.kind !== 'peak') return '';
  return ' ORDER BY ' + (query.kind === 'peak' ? query.direction : '(upload + download)') + ' DESC, ' + dimensions(query);
}

function policyRows(rows: Iterable<Fact>, plan: DashboardPlan, bucketSeconds: number): NonNullable<PolicySeries['data']> {
  const series = new Map<string, NonNullable<PolicySeries['data']>['rows'][number]>();
  const observed = new Set<string>();
  const step = bucketSeconds * 1000;
  for (const row of rows) {
    const bucketStart = new Date(Number(row.bucket) * 1000).toISOString();
    const group = hops(row.chain).at(-1) || row.rule.trim() || 'DIRECT';
    const key = bucketStart + '\0' + group;
    const item = series.get(key) ?? { group, bucketStart, isOpen: Date.parse(bucketStart) + step > plan.now,
      state: 'partial', ...zero() };
    add(item, row);
    if (size(item)) series.set(key, item);
    observed.add(bucketStart);
  }
  const buckets: NonNullable<PolicySeries['data']>['buckets'] = [];
  if (plan.effective) {
    const from = Math.floor(Date.parse(plan.effective.start) / step) * step;
    for (let t = from; t < Date.parse(plan.effective.end); t += step) {
      const bucketStart = new Date(t).toISOString();
      buckets.push({ bucketStart, isOpen: t + step > plan.now, state: observed.has(bucketStart) ? 'partial' : 'unknown' });
    }
  }
  return { buckets, rows: [...series.values()].sort((a, b) => a.bucketStart.localeCompare(b.bucketStart)
    || size(b) - size(a) || a.group.localeCompare(b.group)) };
}

export function egressRows(rows: Iterable<Pick<Fact, 'chain' | 'upload' | 'download' | 'connections'> & { kind?: string }>): EgressData | null {
  const result = { direct: zero(), proxy: zero(), blocked: zero(), other: zero(), unknown: zero(), blockedCount: 0 };
  let seen = false;
  for (const row of rows) {
    seen = true;
    let kind = row.kind === 'group' ? 'proxy' : egressKind(hops(row.chain)[0] ?? '');
    if (row.kind === 'builtin' && kind === 'proxy') kind = 'other';
    add(result[kind], row);
    if (kind === 'blocked') result.blockedCount += Number(row.connections);
  }
  return seen ? result : null;
}

export function summarizeFacts(rows: Iterable<Fact>, plan: DashboardPlan, query: FactQuery) {
  switch (query.kind) {
    case 'policy': return { kind: query.kind, data: policyRows(rows, plan, query.bucketSeconds) } as const;
    case 'egress': return { kind: query.kind, data: egressRows(rows) } as const;
    case 'peak': return { kind: query.kind, data: peakRows(rows, query.direction, query.limit) } as const;
    case 'services': return { kind: query.kind, data: summarizeServices(rows, query.rules) } as const;
    case 'details': return { kind: query.kind, data: detailService(rows, query.rules, query.service, query.limit) } as const;
  }
}
export type FactResult = ReturnType<typeof summarizeFacts>;
