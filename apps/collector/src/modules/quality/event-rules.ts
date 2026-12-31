import { isAgentBackendUrl, isNativeGatewayType, type QuotaForecast } from '@neko-master/shared';
import type { FastifyInstance } from 'fastify';
import { getQuotaForecasts } from '../observability/quota.service.js';
import type { Signal } from './event-engine.js';

type Verdict = Signal['verdict'];
type RuleConfig = { backendId: number; host?: string; expectedNode?: string; muteUtcHours?: number[]; uploadFloorMB?: number };

function loadRules(): RuleConfig[] {
  try {
    const rules = JSON.parse(process.env.FLOWLENS_QUALITY_RULES || '[]');
    if (!Array.isArray(rules) || rules.length > 100) return [];
    return rules.filter(r => Number.isInteger(r?.backendId) && (!r.host || typeof r.host === 'string')
      && (!r.expectedNode || typeof r.expectedNode === 'string')
      && (!r.muteUtcHours || Array.isArray(r.muteUtcHours))
      && (!r.uploadFloorMB || (Number.isFinite(r.uploadFloorMB) && r.uploadFloorMB > 0)));
  } catch { return []; }
}

export function uploadVerdict([current, ...past]: (number | null)[], floorMB = 500): Verdict {
  const values = past.filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (current === null || values.length < 4) return 'missing';
  const middle = Math.floor(values.length / 2);
  const median = (values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2;
  return current > median * 3 && current - median >= floorMB * 1_000_000 ? 'bad' : 'good';
}

export function quotaVerdict(row: Pick<QuotaForecast, 'risk' | 'daysLeft' | 'daysToReset'>): Verdict {
  if (row.risk === 'exhausted') return 'bad';
  if (row.risk === 'unknown' || row.daysToReset === null || row.daysLeft === null) return 'missing';
  if (row.daysToReset - row.daysLeft >= 1) return 'bad';
  return row.risk === 'within' ? 'good' : 'hold';
}

export class PassiveMonitor {
  private rules = loadRules();
  private started = new Map<number, number>();
  private lastMinute = -1;
  private lastRouteCheck = 0;
  private lastWindow = -1;

  constructor(private app: FastifyInstance) {}

  tick(now: number) {
    const { db, backendService, realtimeStore } = this.app;
    const repo = db.repos.quality;
    // Allow one full flush interval before judging a completed upload window.
    const window = Math.floor((now - 60_000) / 300_000) * 300_000;
    const minute = Math.floor(now / 60_000) * 60_000;
    const backends = db.getListeningBackends();
    for (const id of this.started.keys()) if (!backends.some(b => b.id === id)) this.started.delete(id);
    for (const backend of backends) {
      const backendId = backend.id;
      const agent = isAgentBackendUrl(backend.url);
      const base = { backendId, subjectKey: backend.name, pathId: agent ? 'heartbeat' : 'gateway' };
      if (!this.started.has(backendId)) this.started.set(backendId, now);
      const latest = agent ? Date.parse(db.getAgentHeartbeat(backendId)?.lastSeen || '')
        : backend.type === 'surge' ? realtimeStore.live.read(backendId, now, 'request').sampledAt
        : realtimeStore.recentConnections.sampledAt(backendId);
      const poll = isNativeGatewayType(backend.type)
        ? Math.min(10_000, Number.parseInt(process.env.GATEWAY_POLL_INTERVAL_MS || '1000', 10) || 1000) : 1000;
      const timeout = agent ? Math.max(15_000, Number(process.env.AGENT_HEARTBEAT_TIMEOUT_MS) || 90_000)
        : Math.max(15_000, poll * 3);
      const since = Math.max(this.started.get(backendId)!, latest || 0);
      if (now - since >= timeout) {
        repo.observe({ ...base, ruleId: 'collector', at: now, verdict: 'bad', confirm: 1, severity: 'critical' });
      } else if (latest && now - latest < timeout) {
        repo.observe({ ...base, ruleId: 'collector', at: latest, verdict: 'good' });
      }
      const health = backendService.getHealthStatus(backendId);
      if (!agent && health) {
        repo.observe({ ...base, ruleId: 'control', at: health.lastChecked,
          verdict: health.status === 'healthy' ? 'good' : health.status === 'unhealthy' ? 'bad' : 'missing' });
      }
      if (minute !== this.lastMinute) {
        repo.checkSelections(backendId, now);
        for (const rule of this.rules.filter(r => r.backendId === backendId && r.host && r.expectedNode)) {
          const page = realtimeStore.recentConnections.query(backendId, 2, rule.host, 0, now);
          const observations = page.connections.filter(c => c.host === rule.host &&
            c.lastSeen > Math.max(now - 60_000, this.lastRouteCheck) && c.lastSeen <= now);
          const nodes = observations.filter(c => (backend.type !== 'honk' || c.honkRouting?.chainComplete)
            && (c.chains.length > 1 || c.chains[0] === 'DIRECT')).map(c => c.chains[0]);
          const unique = new Set(nodes);
          repo.observe({ backendId, ruleId: 'route', subjectKey: rule.host!, pathId: rule.expectedNode!, at: minute,
            verdict: page.truncated || page.total > page.connections.length || nodes.length !== observations.length || unique.size !== 1
              ? 'missing' : unique.has(rule.expectedNode!) ? 'good' : 'bad', detail: nodes[0] });
        }
      }
      if (window !== this.lastWindow) {
        const config = this.rules.find(r => r.backendId === backendId);
        const muted = config?.muteUtcHours?.includes(new Date(window - 1).getUTCHours());
        const volumes = repo.uploadWindows(backendId, window);
        repo.observe({ ...base, pathId: 'traffic', at: window, ruleId: 'upload',
          verdict: muted ? 'missing' : uploadVerdict(volumes, config?.uploadFloorMB),
          detail: volumes[0] === null ? undefined : volumes[0] + ' B' });
        for (const row of getQuotaForecasts(db, backendId, now)) {
          if (!row.primary) continue;
          const verdict = quotaVerdict(row);
          repo.observe({ backendId, ruleId: 'quota', pathId: 'subscription', subjectKey: row.accountId,
            at: verdict === 'missing' ? now : Date.parse(row.observedAt), verdict, detail: row.name,
            severity: row.risk === 'exhausted' ? 'critical' : 'warning' });
        }
      }
    }
    if (minute !== this.lastMinute) this.lastRouteCheck = now;
    this.lastMinute = minute;
    this.lastWindow = window;
  }
}
