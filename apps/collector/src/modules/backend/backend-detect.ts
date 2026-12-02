import { buildGatewayHeaders, getGatewayBaseUrl, type BackendType } from '@neko-master/shared';
import { gatewayFetch } from '../../shared/utils/gateway-fetch.js';

export interface DetectedGateway {
  url: string;
  type: BackendType;
  engine: string;
  version: string | null;
  requiresAuth: boolean;
  setupRequired?: boolean;
  latencyMs: number;
}

const PROBE_TIMEOUT_MS = 2500;

function isSafeVersion(value: unknown): value is string {
  return typeof value === 'string' && /^[\w][\w.+~-]{0,79}$/.test(value);
}

/**
 * Normalize a user-supplied host, host:port, or URL into candidate base URLs.
 * Bare hosts probe common router proxy controller ports (Honk/dae 9527,
 * OpenClash/Nikki/Mihomo/sing-box 9090 & 9091, Surge 6171).
 */
export function buildDetectCandidates(target: string): Array<{ url: string; hint?: 'native' | 'clash' | 'surge' }> {
  const trimmed = target.trim().replace(/\/+$/, '');
  if (!trimmed) return [];

  const hasScheme = /^https?:\/\//i.test(trimmed);
  let parsed: URL;
  try {
    parsed = new URL(hasScheme ? trimmed : `http://${trimmed}`);
  } catch {
    return [];
  }
  if (!parsed.hostname) return [];

  // Explicit port supplied: only probe that exact URL across protocol families.
  if (parsed.port) {
    return [{ url: getGatewayBaseUrl(parsed.toString()) }];
  }

  const host = parsed.hostname.includes(':') ? `[${parsed.hostname}]` : parsed.hostname;
  const proto = hasScheme ? parsed.protocol : 'http:';
  return [
    { url: `${proto}//${host}:9527`, hint: 'native' },
    { url: `${proto}//${host}:9090`, hint: 'clash' },
    { url: `${proto}//${host}:9091`, hint: 'clash' },
    { url: `${proto}//${host}:6171`, hint: 'surge' },
  ];
}

async function probeNative(baseUrl: string, token: string): Promise<DetectedGateway | null> {
  const startedAt = Date.now();
  const separator = token.indexOf(':');
  let bearer = token;
  let setupRequired = false;

  if (separator > 0) {
    try {
      const loginRes = await gatewayFetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: token.slice(0, separator), password: token.slice(separator + 1) }),
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        redirect: 'error',
      });
      if (loginRes.ok) {
        const body = await loginRes.json() as { token?: unknown };
        if (typeof body?.token === 'string' && body.token) bearer = body.token;
      } else {
        const text = await loginRes.text().catch(() => '');
        if (loginRes.status === 409 && text.includes('setup_required')) {
          setupRequired = true;
        }
      }
    } catch {
      // Fall through to /api/v1/version probe which also identifies auth-required daeuniverse APIs.
    }
  }

  let response: Response;
  try {
    response = await gatewayFetch(`${baseUrl}/api/v1/version`, {
      headers: buildGatewayHeaders({ type: 'honk', token: bearer }),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      redirect: 'error',
    });
  } catch {
    return null;
  }

  const latencyMs = Math.max(1, Date.now() - startedAt);
  if (response.ok) {
    try {
      const data = await response.json() as { engine?: { name?: unknown; version?: unknown } } | null;
      const engineName = data?.engine?.name;
      if (engineName === 'honk' || engineName === 'dae') {
        return {
          url: baseUrl,
          type: engineName,
          engine: engineName === 'honk' ? 'Honk' : 'dae',
          version: isSafeVersion(data?.engine?.version) ? data.engine.version : null,
          requiresAuth: false,
          latencyMs,
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  // Unauthenticated daeuniverse native API returns structured JSON with request_id + authentication_required.
  if (response.status === 401 || response.status === 403 || response.status === 409) {
    try {
      const data = await response.json() as { error?: { code?: unknown }; request_id?: unknown } | null;
      const code = typeof data?.error?.code === 'string' ? data.error.code : '';
      if (typeof data?.request_id === 'string' && (code === 'authentication_required' || code === 'setup_required')) {
        return {
          url: baseUrl,
          type: 'honk',
          engine: 'Honk / dae',
          version: null,
          requiresAuth: true,
          ...(setupRequired || code === 'setup_required' ? { setupRequired: true } : {}),
          latencyMs,
        };
      }
    } catch {
      return null;
    }
  } else {
    await response.body?.cancel().catch(() => {});
  }

  return null;
}

async function probeClashOrSingBox(baseUrl: string, token: string): Promise<DetectedGateway | null> {
  const startedAt = Date.now();
  let response: Response;
  try {
    response = await gatewayFetch(`${baseUrl}/version`, {
      headers: buildGatewayHeaders({ type: 'clash', token }),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      redirect: 'error',
    });
  } catch {
    return null;
  }

  const latencyMs = Math.max(1, Date.now() - startedAt);
  if (response.ok) {
    try {
      const data = await response.json() as { version?: unknown; meta?: unknown } | null;
      if (typeof data?.version === 'string' && data.version.trim()) {
        const raw = data.version.trim();
        const isSingBox = /^sing-box\b/i.test(raw);
        const cleanVersion = raw.replace(/^sing-box\s+/i, '');
        return {
          url: baseUrl,
          type: isSingBox ? 'sing-box' : 'clash',
          engine: isSingBox ? 'sing-box' : data.meta ? 'Mihomo (OpenClash / Nikki)' : 'Clash',
          version: isSafeVersion(cleanVersion) ? cleanVersion : null,
          requiresAuth: false,
          latencyMs,
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  if (response.status === 401) {
    try {
      const data = await response.json() as { message?: unknown } | null;
      if (typeof data?.message === 'string' && /unauthorized/i.test(data.message)) {
        return {
          url: baseUrl,
          type: 'clash',
          engine: 'Clash / Mihomo (OpenClash / Nikki)',
          version: null,
          requiresAuth: true,
          latencyMs,
        };
      }
    } catch {
      return null;
    }
  } else {
    await response.body?.cancel().catch(() => {});
  }

  return null;
}

async function probeSurge(baseUrl: string, token: string): Promise<DetectedGateway | null> {
  const startedAt = Date.now();
  let response: Response;
  try {
    response = await gatewayFetch(`${baseUrl}/v1/environment`, {
      headers: buildGatewayHeaders({ type: 'surge', token }),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      redirect: 'error',
    });
  } catch {
    return null;
  }
  const latencyMs = Math.max(1, Date.now() - startedAt);
  if (response.ok) {
    await response.body?.cancel().catch(() => {});
    return {
      url: baseUrl,
      type: 'surge',
      engine: 'Surge',
      version: null,
      requiresAuth: false,
      latencyMs,
    };
  }
  await response.body?.cancel().catch(() => {});
  return null;
}

async function probeCandidate(
  candidate: { url: string; hint?: 'native' | 'clash' | 'surge' },
  token: string,
): Promise<DetectedGateway | null> {
  if (candidate.hint === 'native') return probeNative(candidate.url, token);
  if (candidate.hint === 'clash') return probeClashOrSingBox(candidate.url, token);
  if (candidate.hint === 'surge') return probeSurge(candidate.url, token);

  // Explicit port: probe native + clash/sing-box + surge in parallel and prefer the first verified hit.
  const results = await Promise.all([
    probeNative(candidate.url, token),
    probeClashOrSingBox(candidate.url, token),
    probeSurge(candidate.url, token),
  ]);
  return results.find((item): item is DetectedGateway => item !== null) ?? null;
}

export async function detectGateways(target: string, token = ''): Promise<DetectedGateway[]> {
  const candidates = buildDetectCandidates(target);
  if (!candidates.length) return [];

  const settled = await Promise.all(candidates.map(candidate => probeCandidate(candidate, token)));
  const found = settled.filter((item): item is DetectedGateway => item !== null);
  return found.sort((a, b) => Number(a.requiresAuth) - Number(b.requiresAuth) || a.latencyMs - b.latencyMs);
}
