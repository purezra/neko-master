import { createHash } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { BlockList, isIPv4, isIP } from 'node:net';
import type { ProbeObservation, ProbeResult, QualityTarget } from '@neko-master/shared';
import { toISO } from './metrics.js';

export interface AllowedTarget {
  defaults: QualityTarget;
  fingerprint: string;
  url: URL;
}

const special = new BlockList();
for (const cidr of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16',
  '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/3']) {
  const [ip, bits] = cidr.split('/');
  special.addSubnet(ip, Number(bits));
}
export const isPublicAddress = (address: string) => isIPv4(address) && !special.check(address);

// Server-only configuration. Never accept a URL, credential, port, redirect or header from the UI.
export function allowedTargets(raw = process.env.FLOWLENS_QUALITY_TARGETS): AllowedTarget[] {
  if (!raw) return [];
  const targets: AllowedTarget[] = [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list) || list.length > 100) throw new Error();
    for (const item of list) {
      const { id, label, backendId } = item;
      const url = new URL(item.url);
      const kind = url.protocol.slice(0, -1);
      if ((kind !== 'dns' && kind !== 'https' && kind !== 'http') || url.username || url.password || url.port
        || url.search || url.hash || !/^[a-z0-9.-]+\.[a-z]{2,63}$/i.test(url.hostname)
        || isIP(url.hostname) || (kind === 'dns' && url.pathname && url.pathname !== '/')
        || typeof id !== 'string' || !/^[a-zA-Z0-9_.-]{1,80}$/.test(id)
        || typeof label !== 'string' || !label.trim() || label.length > 80
        || !Number.isSafeInteger(backendId) || backendId < 1
        || targets.some(t => t.defaults.targetId === id || t.url.href === url.href)
        || targets.filter(t => t.defaults.backendId === backendId).length >= 20) throw new Error();
      const fingerprint = createHash('sha256').update(url.href).digest('hex');
      targets.push({ url, fingerprint, defaults: {
        backendId, targetId: id, label, kind, pathId: 'collector.reference', enabled: false, revision: 'disabled',
        expected: 200, intervalSeconds: 60, latencyFloorMs: 500,
      } });
    }
    return targets;
  } catch {
    console.warn('[Quality] Invalid FLOWLENS_QUALITY_TARGETS; all reference checks disabled');
    return [];
  }
}

export function emptySample(target: QualityTarget, runId: string, scheduled: number): ProbeObservation {
  const { backendId, pathId, targetId, revision } = target;
  return { backendId, pathId, targetId, revision, runId, scheduledAt: toISO(scheduled), observedAt: toISO(Date.now()),
    result: 'skipped', dnsMs: null, tcpMs: null, tlsMs: null, ttfbMs: null, statusCode: null, totalMs: null,
    vantage: 'collector', routeEvidence: 'reference' };
}

export function httpResult(status: number, expected: number): ProbeResult {
  if ([401, 403, 407, 429, 451].includes(status)) return 'restricted';
  return status === expected ? 'ok' : 'unexpected_http';
}

export async function runProbe(url: URL, target: QualityTarget, runId: string, scheduled: number, cancel: AbortSignal) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(5000)]);
  const sample = emptySample(target, runId, scheduled);
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  const resolver = new Resolver({ tries: 1, timeout: 4500 });
  const stop = () => resolver.cancel();
  signal.addEventListener('abort', stop, { once: true });
  let failure: ProbeResult = 'dns_error';
  try {
    signal.throwIfAborted();
    const addresses = await resolver.resolve4(url.hostname);
    signal.throwIfAborted();
    sample.dnsMs = elapsed();
    if (!addresses.length || !addresses.every(isPublicAddress)) return { ...sample, result: 'dns_error' as const, totalMs: elapsed() };
    if (target.kind === 'dns') return { ...sample, result: 'ok' as const, totalMs: elapsed() };
    const request = target.kind === 'https' ? https : http;
    const dns = sample.dnsMs;
    failure = 'connect_error';
    // Pin the checked address, maintain original Host/SNI and discard the body at headers.
    await new Promise<void>((resolve, reject) => {
      const req = request(url, {
        method: 'GET', signal, agent: false, family: 4, maxHeaderSize: 16384,
        lookup: (_hostname, _options, cb) => cb(null, addresses[0], 4),
      }, response => {
        sample.ttfbMs = elapsed();
        sample.statusCode = response.statusCode ?? null;
        sample.result = httpResult(sample.statusCode ?? 0, target.expected);
        response.destroy();
        resolve();
      });
      req.once('socket', socket => {
        socket.once('connect', () => {
          const connected = elapsed();
          sample.tcpMs = connected - dns;
          if (target.kind === 'https') {
            failure = 'tls_error';
            socket.once('secureConnect', () => {
              sample.tlsMs = elapsed() - connected;
              failure = 'connect_error';
            });
          }
        });
      });
      req.once('error', reject);
      req.end();
    });
  } catch {
    sample.result = signal.aborted ? 'timeout' : failure;
  } finally {
    signal.removeEventListener('abort', stop);
  }
  sample.totalMs = elapsed();
  return sample;
}
