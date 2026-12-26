import { buildGatewayHeaders, getGatewayBaseUrl, isAgentBackendUrl } from '@neko-master/shared';
import type { AirportUsageHistory, AirportUsageSnapshot } from '@neko-master/shared';
import type { BackendConfig, StatsDatabase } from '../db/db.js';
import { gatewayFetch } from '../../shared/utils/gateway-fetch.js';

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const counter = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

export function parseAirportProviders(payload: unknown, observedAt: string): Array<{ name: string; snapshot: AirportUsageSnapshot }> {
  const providers = record(record(payload)?.providers);
  if (!providers) throw new Error('Invalid gateway provider response');
  const parsed = Object.entries(providers).slice(0, 128).flatMap(([name, raw]) => {
    const provider = record(raw);
    if (!provider || provider.vehicleType === 'Compatible' || name.length > 512 || !Array.isArray(provider.proxies)) return [];
    const nodes = [...new Set(provider.proxies.flatMap(rawNode => {
      const node = record(rawNode);
      return node && typeof node.name === 'string' && node.name.length <= 512 && !Array.isArray(node.all) &&
        !['Direct', 'Reject', 'RejectDrop', 'Pass', 'Compatible'].includes(String(node.type)) ? [node.name] : [];
    }))].slice(0, 5000);
    const info = record(provider.subscriptionInfo ?? provider.SubscriptionInfo);
    const upload = counter(info?.Upload ?? info?.upload);
    const download = counter(info?.Download ?? info?.download);
    const used = upload !== null && download !== null && Number.isFinite(upload + download) ? upload + download : null;
    return [{ name, snapshot: { observedAt, used, total: counter(info?.Total ?? info?.total),
      expire: counter(info?.Expire ?? info?.expire), nodes, ambiguousNodes: 0 } }];
  });
  const owners = new Map<string, number>();
  for (const { snapshot } of parsed) for (const node of snapshot.nodes) owners.set(node, (owners.get(node) ?? 0) + 1);
  return parsed.map(({ name, snapshot }) => ({ name, snapshot: { ...snapshot,
    nodes: snapshot.nodes.filter(node => owners.get(node) === 1),
    ambiguousNodes: snapshot.nodes.filter(node => owners.get(node)! > 1).length } }));
}

/** Quota snapshots are core gateway metadata and always persist in SQLite, including CH-only deployments. */
export class AirportUsageService {
  private timer?: NodeJS.Timeout;
  private shutdown = new AbortController();
  private pending = new Map<number, Promise<void>>();
  private lastAttempt = new Map<number, number>();
  private failed = new Set<number>();

  constructor(private db: StatsDatabase) {}

  private supported(backend: BackendConfig): boolean { return backend.type === 'clash' && !isAgentBackendUrl(backend.url); }

  private canSample(backend: BackendConfig): boolean {
    return backend.enabled && backend.listening && this.supported(backend);
  }

  private resetAttempt(id: number): void {
    this.lastAttempt.delete(id);
    this.failed.delete(id);
  }

  private isCurrent(backend: BackendConfig): boolean {
    if (this.shutdown.signal.aborted) return false;
    const current = this.db.getBackend(backend.id);
    if (!current || !this.canSample(current) || current.url !== backend.url || current.token !== backend.token) {
      this.resetAttempt(backend.id);
      return false;
    }
    return true;
  }

  async sample(backend: BackendConfig): Promise<void> {
    if (this.shutdown.signal.aborted) return;
    // History reads can also trigger a refresh. Paused gateways stay readable offline.
    if (!this.canSample(backend)) {
      this.resetAttempt(backend.id);
      return;
    }
    const pending = this.pending.get(backend.id);
    if (pending) return pending;
    // Failed samples can be retried from the error state without waiting five minutes.
    // Cooldown must stay below the poll interval, otherwise serial/late callers skip a
    // whole round and every backend but the first effectively samples every 10 minutes.
    const cooldown = this.failed.has(backend.id) ? 5_000 : 4 * 60_000;
    if (Date.now() - (this.lastAttempt.get(backend.id) ?? 0) < cooldown) return;
    this.lastAttempt.set(backend.id, Date.now());
    const job = (async () => {
      try {
        const response = await gatewayFetch(`${getGatewayBaseUrl(backend.url)}/providers/proxies`, {
          headers: buildGatewayHeaders(backend), signal: AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(8_000)]),
        });
        if (!response.ok) throw new Error(`Gateway provider request failed (${response.status})`);
        const providers = parseAirportProviders(await response.json(), new Date().toISOString());
        if (!this.isCurrent(backend)) return;
        this.db.repos.airport.save(backend.id, providers);
        this.failed.delete(backend.id);
      } catch (error: unknown) {
        if (this.isCurrent(backend)) {
          this.failed.add(backend.id);
          console.warn(`[Airports:${backend.id}] Quota sampling failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
      }
    })().finally(() => this.pending.delete(backend.id));
    this.pending.set(backend.id, job);
    return job;
  }

  async history(backend: BackendConfig, start: string, end: string): Promise<AirportUsageHistory> {
    await this.sample(backend).catch(() => {});
    const providers = new Map<string, AirportUsageSnapshot[]>();
    for (const { name, ...snapshot } of this.db.repos.airport.history(backend.id, start, end, undefined, false)) {
      if (!providers.has(name)) providers.set(name, []);
      providers.get(name)!.push(snapshot);
    }
    return { supported: this.supported(backend), refreshFailed: this.failed.has(backend.id),
      providers: [...providers].map(([name, snapshots]) => ({ name, snapshots })).sort((a, b) => a.name.localeCompare(b.name)) };
  }

  start(): void {
    const poll = async () => {
      try {
        const backends = this.db.getListeningBackends().filter(backend => this.supported(backend));
        const ids = new Set(backends.map(backend => backend.id));
        for (const id of this.lastAttempt.keys()) if (!ids.has(id)) this.resetAttempt(id);
        // Concurrent sampling keeps the interval at five minutes per backend; sample()
        // already de-duplicates in-flight work per backend.
        await Promise.allSettled(backends.map(backend => this.sample(backend)));
      } catch (error: unknown) {
        // An unhandled rejection here would kill the collector on Node's default policy.
        console.error(`[Airports] Sampling round failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
      }
    };
    this.timer = setInterval(() => { void poll(); }, 5 * 60_000);
    this.timer.unref();
    void poll();
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.shutdown.abort();
    await Promise.allSettled([...this.pending.values()]);
  }
}
