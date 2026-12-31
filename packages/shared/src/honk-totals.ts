import type { HonkUsageRow, HonkUsageSource } from './diagnostics.js';

export function countsTowardTotal(row: HonkUsageRow, source: HonkUsageSource): boolean {
  return row.source === source && (source === 'connection' || row.kind === 'group' || row.kind === 'builtin');
}

export function honkTotals(rows: readonly HonkUsageRow[]): Record<HonkUsageSource, number> {
  const totals = { outbound: 0, connection: 0 };
  for (const row of rows) {
    if (countsTowardTotal(row, row.source)) totals[row.source] += row.totalBytes;
  }
  return totals;
}

export function honkBuiltin(name: string): 'DIRECT' | 'REJECT' | 'DROP' | 'OTHER' {
  switch (name.toUpperCase()) {
    case 'DIRECT': return 'DIRECT';
    case 'BLOCK':
    case 'REJECT': return 'REJECT';
    case 'DROP':
    case 'REJECT-DROP': return 'DROP';
    default: return 'OTHER';
  }
}
