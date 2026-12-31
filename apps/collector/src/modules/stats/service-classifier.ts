import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import { SERVICE_CATEGORIES, SERVICE_HOSTS, SERVICE_VERSION } from '@neko-master/shared';
import type { Classification, UsageService } from '@neko-master/shared';

export type ServiceRule = { domain: string; service: UsageService; exact?: boolean; exclude?: string[] };

function normalize(value: string): string {
  const name = value.trim().replace(/\.$/, '').toLowerCase();
  if (isIP(name)) return name;
  if (!name || name.length > 253 || /[\s/@?#:%\\]/.test(name)) return '';
  const host = domainToASCII(name);
  return host.split('.').every(label => label && label.length <= 63) ? host : '';
}

const builtins = Object.entries(SERVICE_HOSTS).flatMap(([service, { domains, exclude }]) =>
  domains.map(domain => ({ service: service as UsageService, domain, exclude })));

export function configuredRules(): ServiceRule[] {
  const rules = JSON.parse(process.env.FLOWLENS_SERVICE_RULES || '[]') as ServiceRule[];
  if (!Array.isArray(rules) || rules.length > 1000 || rules.some(r => !r || typeof r.domain !== 'string' ||
    !normalize(r.domain) || !Object.hasOwn(SERVICE_CATEGORIES, r.service) ||
    (r.exact !== undefined && typeof r.exact !== 'boolean') ||
    (r.exclude !== undefined && (!Array.isArray(r.exclude) || r.exclude.some(d => typeof d !== 'string' || !normalize(d)))))) {
    throw new Error('Invalid service rule configuration');
  }
  return rules;
}

export function createClassifier(custom: ServiceRule[] = []) {
  const version = custom.length ? SERVICE_VERSION + '-' + createHash('sha256').update(JSON.stringify(custom)).digest('hex').slice(0, 12) : SERVICE_VERSION;
  const exact = new Map<string, ServiceRule[]>();
  const suffix = new Map<string, ServiceRule[]>();
  for (const rule of [...builtins, ...custom] as ServiceRule[]) {
    const index = rule.exact ? exact : suffix;
    const host = normalize(rule.domain);
    index.set(host, [...(index.get(host) ?? []), { ...rule, exclude: rule.exclude?.map(normalize) }]);
  }
  function classify(domain: string): Classification {
    const host = normalize(domain);
    const unknown = (reason: Classification['reason']): Classification =>
      ({ service: 'unknown', category: 'unknown', confidence: 'unknown', reason });
    if (isIP(host)) return unknown('ip');
    for (let key = host; key; key = key.includes('.') ? key.slice(key.indexOf('.') + 1) : '') {
      const override = key === host && exact.has(host);
      const rules = (override ? exact : suffix).get(key) ?? [];
      const ids = new Set(rules.filter(rule => !rule.exclude?.some(item => host === item || host.endsWith('.' + item))).map(r => r.service));
      if (ids.size > 1) return unknown('ambiguous');
      const [service] = ids;
      if (service) return { service, category: SERVICE_CATEGORIES[service], confidence: override ? 'exact' : 'suffix',
        reason: override ? 'admin' : 'domain' };
    }
    return unknown('unmatched');
  }
  return { version, classify };
}
