/** Screen and API contracts for independent gateway and subscription identities. */
export type GatewayRole = 'unknown' | 'independent' | 'reference';
export interface QuotaBinding {
  kind: 'clash' | 'honk';
  localId: string;
  /** Explicit account alias. An empty alias keeps the provider private to this backend. */
  account: string;
  resetDay: number | null;
  timeZone: string;
}
export interface ObservationScope {
  backendId: number;
  revision: number;
  role: GatewayRole;
  parentId: number | null;
  bindings: QuotaBinding[];
  effectiveFrom: number;
}
export type ScopeChange = Omit<ObservationScope, 'effectiveFrom'>;

export interface QuotaForecast {
  backendId: number;
  kind: QuotaBinding['kind'];
  localId: string;
  name: string;
  accountId: string;
  primary: boolean;
  observedAt: string;
  used: number | null;
  total: number | null;
  remaining: number | null;
  expiresAt: string | null;
  today: number | null;
  yesterday: number | null;
  daily7: number | null;
  daily30: number | null;
  validDays7: number;
  validDays30: number;
  daysLeft: number | null;
  daysToReset: number | null;
  resetAt: string | null;
  dailyBudget: number | null;
  risk: 'early' | 'within' | 'unknown' | 'exhausted';
  reason: 'stale' | 'missing' | 'conflict' | 'history' | 'cycle' | 'idle' | null;
}

export interface Reconciliation {
  backendId: number;
  start: string;
  end: string;
  connectionBytes: number | null;
  connectionRange: { start: string; end: string } | null;
  directions: Record<'connection' | 'outbound' | 'wan', { upload: number; download: number } | null>;
  outboundBytes: number | null;
  outboundCoverage: number | null;
  outboundPartial: boolean;
  wanBytes: number | null;
  wanCoverage: number | null;
  wanState: 'ok' | 'partial' | 'unknown' | 'paused' | 'error';
  subscriptions: { accountId: string; name: string; consumed: number | null }[];
}

/** Never substitute a downstream gateway for a failed, selected boundary. */
export function observationBoundary(ids: number[], scopes: readonly ObservationScope[]) {
  if (ids.length <= 1) return { ids, unverified: false };
  const byId = new Map(scopes.map(scope => [scope.backendId, scope]));
  const included: number[] = [];
  let unverified = false;
  for (const id of ids) {
    const scope = byId.get(id);
    if (scope?.role === 'reference' && scope.parentId !== null && ids.includes(scope.parentId)
      && byId.get(scope.parentId)?.role === 'independent') continue;
    included.push(id);
    if (scope?.role !== 'independent') unverified = true;
  }
  return { ids: included, unverified };
}
