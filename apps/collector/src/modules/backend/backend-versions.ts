import { buildGatewayHeaders, getGatewayBaseUrl, isAgentBackendUrl, isNativeGatewayType } from '@neko-master/shared';
import { daeGet } from '../../shared/utils/dae-api.js';
import { gatewayFetch } from '../../shared/utils/gateway-fetch.js';
import type { BackendConfig } from './backend.types.js';

type VersionGateway = Pick<BackendConfig, 'url' | 'token' | 'type'>;
type BackendVersion = { component: string; version: string; source: 'live' | 'recorded' };

function isVersion(value: unknown): value is string {
  return typeof value === 'string' && /^[\w][\w.+~-]{0,79}$/.test(value);
}

function readRecordedVersions(key: string): BackendVersion[] {
  const value = process.env.BACKEND_RECORDED_VERSIONS;
  if (!value) return [];
  try {
    const config = JSON.parse(value) as Record<string, Record<string, unknown>> | null;
    const entry = config && Object.hasOwn(config, key) ? config[key] : undefined;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    return Object.entries(entry).flatMap(([component, version]) =>
      /^[\w][\w .-]{0,47}$/.test(component) && isVersion(version)
        ? [{ component, version, source: 'recorded' as const }]
        : []);
  } catch {
    return [];
  }
}

async function readLiveVersion(backend: VersionGateway, baseUrl: string): Promise<BackendVersion | undefined> {
  const { type } = backend;
  if (isNativeGatewayType(type)) {
    const data = await daeGet<{ engine?: { name?: unknown; version?: unknown } }>({ ...backend, type }, 'version');
    if (data?.engine?.name !== type || !isVersion(data.engine.version)) return;
    return { component: type === 'honk' ? 'Honk' : 'dae', version: data.engine.version, source: 'live' };
  }

  if (type !== 'clash' && type !== 'sing-box') return;
  const response = await gatewayFetch(`${baseUrl}/version`, {
    headers: buildGatewayHeaders(backend),
    signal: AbortSignal.timeout(4000),
    redirect: 'error',
  });
  if (!response.ok) {
    await response.body?.cancel();
    return;
  }
  const data = await response.json() as { version?: unknown; meta?: boolean } | null;
  const version = typeof data?.version === 'string' ? data.version.replace(/^sing-box\s+/, '') : undefined;
  if (!isVersion(version)) return;
  const component = type === 'sing-box' || data?.version !== version ? 'sing-box' : data.meta ? 'Mihomo' : 'Clash';
  return { component, version, source: 'live' };
}

export async function getBackendVersions(backend: VersionGateway): Promise<BackendVersion[]> {
  const baseUrl = getGatewayBaseUrl(backend.url);
  const recorded = readRecordedVersions(`${backend.type}@${baseUrl}`);
  if (isAgentBackendUrl(backend.url)) return recorded;
  // Paused and older controllers can be unavailable even when records are present.
  const live = await readLiveVersion(backend, baseUrl).catch(() => undefined);
  if (!live) return recorded;
  return [live, ...recorded.filter(entry => entry.component !== live.component)];
}
