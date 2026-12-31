import type { DashboardDirection, DashboardRange, PeakData, PeakLeader, TrafficAmount, TrafficPath } from '@neko-master/shared';

export interface Fact extends TrafficAmount {
  chain: string;
  rule: string;
  source_ip: string;
  matched_rule: string;
  rule_payload: string;
  domain: string;
  ip: string;
  connections: number;
  bucket: number;
}

export const zero = (): TrafficAmount => ({ upload: 0, download: 0 });
export function add(to: TrafficAmount, row: TrafficAmount): void {
  to.upload += Number(row.upload);
  to.download += Number(row.download);
}
export const size = (row: TrafficAmount) => row.upload + row.download;

export function hops(chain: string): string[] {
  return chain.split(' > ').map(item => item.trim()).filter(Boolean);
}

export function egressKind(value: string): 'blocked' | 'direct' | 'other' | 'unknown' | 'proxy' {
  switch (value.trim().toUpperCase()) {
    case 'REJECT': case 'DROP': case 'BLOCK': case 'REJECT-DROP': return 'blocked';
    case 'DIRECT': return 'direct';
    case 'DNS': case 'PASS': case 'COMPATIBLE': case 'GLOBAL-DIRECT': return 'other';
    case '': case 'UNKNOWN': case 'UNRESOLVED': return 'unknown';
    default: return 'proxy';
  }
}

// Only the recorded chain is evidence. A lone group is not a resolved node.
export function trafficPath(row: Fact): TrafficPath {
  const parts = hops(row.chain);
  const kind = egressKind(parts[0] ?? '');
  const builtin = kind !== 'proxy' && kind !== 'unknown';
  return {
    sourceIP: row.source_ip, domain: row.domain, ip: row.ip, rule: row.rule,
    matchedRule: row.matched_rule, rulePayload: row.rule_payload,
    group: parts.at(-1) ?? null, leaf: parts.length > 1 || builtin ? parts[0] : null,
    provider: null, attribution: builtin ? 'builtin' : 'unknown', upload: Number(row.upload), download: Number(row.download),
  };
}

export function peakRows(rows: Iterable<Fact>, direction: DashboardDirection, limit: number) {
  const devices = new Map<string, TrafficAmount>();
  const totals = zero();
  const byPath: TrafficPath[] = [];
  for (const row of rows) {
    const amount = devices.get(row.source_ip) ?? zero();
    add(amount, row);
    devices.set(row.source_ip, amount);
    add(totals, row);
    // SQL returns complete paths ranked by the requested metric.
    if (byPath.length < limit) byPath.push(trafficPath(row));
  }
  return { devices, totals, byPath, direction };
}

type PeakRows = ReturnType<typeof peakRows>;
export function attributePeak(current: PeakRows, limit: number, names: Map<string, string | undefined>,
  previous?: { range: DashboardRange; rows: PeakRows }): PeakData {
  const { direction, totals, byPath } = current;
  const baseline = previous?.rows;
  const candidates: PeakLeader[] = Array.from(current.devices, ([sourceIP, amount]) => {
    const before = sourceIP ? baseline?.devices.get(sourceIP) : undefined;
    return { sourceIP, displayName: names.get(sourceIP), ...amount,
      share: totals[direction] ? amount[direction] / totals[direction] : 0,
      growth: before ? amount[direction] - before[direction] : null };
  });
  const leaders = candidates.slice()
    .sort((a, b) => b[direction] - a[direction] || a.sourceIP.localeCompare(b.sourceIP)).slice(0, limit);
  const residual = { ...totals };
  for (const row of leaders) {
    residual.upload -= row.upload;
    residual.download -= row.download;
  }
  const growth = baseline ? totals[direction] - baseline.totals[direction] : null;
  const growthLeaders = candidates.filter(row => row.growth !== null)
    .sort((a, b) => b.growth! - a.growth! || a.sourceIP.localeCompare(b.sourceIP)).slice(0, limit);
  const residualGrowth = growth === null ? null : growth - growthLeaders.reduce((sum, row) => sum + row.growth!, 0);
  return { direction, baseline: previous?.range ?? null, totals, growth, leaders, growthLeaders, byPath, residual, residualGrowth };
}
