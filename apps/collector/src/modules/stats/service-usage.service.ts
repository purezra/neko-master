import type { DashboardRange, DashboardWindow, ServiceBuild, ServiceData, ServiceDetails, UsageCategory, UsageService } from '@neko-master/shared';
import { add, size, trafficPath, zero, type Fact } from './peak-attribution.js';
import { createClassifier, type ServiceRule } from './service-classifier.js';

const byBytes = (a: ReturnType<typeof zero>, b: ReturnType<typeof zero>) => size(b) - size(a);

type ServiceResult = DashboardWindow<ServiceData | ServiceDetails>;

// A slow aggregation is never returned as a partial ranking. Clients may
// resume the same bounded job with wait=true instead of starting another scan.
export class ServiceJobs {
  private readonly jobs = new Map<string, { result: Promise<ServiceResult>; expires: number }>();

  async read(key: string, backendId: number, requested: DashboardRange, load: () => Promise<ServiceResult>,
    wait: boolean, budget = 1500): Promise<ServiceResult | ServiceBuild> {
    const now = Date.now();
    for (const [id, job] of this.jobs) if (job.expires <= now) this.jobs.delete(id);
    let job = this.jobs.get(key);
    if (!job) {
      if (this.jobs.size >= 16) throw new Error('Service query queue full');
      job = { result: load(), expires: now + 60_000 };
      this.jobs.set(key, job);
    }
    let timeout: NodeJS.Timeout | undefined;
    let pending = false;
    try {
      if (wait) return await job.result;
      const response = await Promise.race([job.result, new Promise<null>(resolve => {
        timeout = setTimeout(() => resolve(null), budget);
      })]);
      if (response !== null) return response;
      pending = true;
      return { backendId, requested, state: 'building' };
    } finally {
      clearTimeout(timeout);
      if (!pending && this.jobs.get(key) === job) this.jobs.delete(key);
    }
  }
}

export function summarizeServices(rows: Iterable<Fact>, rules: ServiceRule[]): ServiceData | null {
  const classifier = createClassifier(rules);
  const services = new Map<UsageService, ServiceData['services'][number]>();
  const categories = new Map<UsageCategory, ServiceData['categories'][number]>();
  const totals = zero();
  for (const row of rows) {
    const { service, category } = classifier.classify(row.domain);
    const item = services.get(service) ?? { service, category, ...zero() };
    const group = categories.get(category) ?? { category, ...zero() };
    add(item, row);
    add(group, row);
    add(totals, row);
    services.set(service, item);
    categories.set(category, group);
  }
  const unknown = zero();
  add(unknown, services.get('unknown') ?? zero());
  return services.size ? { classificationVersion: classifier.version, totals, unknown,
    services: [...services.values()].sort((a, b) => byBytes(a, b) || a.service.localeCompare(b.service)),
    categories: [...categories.values()].sort((a, b) => byBytes(a, b) || a.category.localeCompare(b.category)) } : null;
}

export function detailService(rows: Iterable<Fact>, rules: ServiceRule[], service: UsageService, limit: number): ServiceDetails | null {
  const classifier = createClassifier(rules);
  const devices = new Map<string, ServiceDetails['devices'][number]>();
  const byPath: ServiceDetails['byPath'] = [];
  const totals = zero();
  for (const row of rows) {
    const evidence = classifier.classify(row.domain);
    if (evidence.service !== service) continue;
    const item = devices.get(row.source_ip) ?? { sourceIP: row.source_ip, ...zero() };
    add(item, row);
    add(totals, row);
    devices.set(row.source_ip, item);
    if (byPath.length < limit) byPath.push({ ...trafficPath(row), ...evidence });
  }
  return devices.size ? { classificationVersion: classifier.version, service, totals, byPath,
    devices: [...devices.values()].sort((a, b) => byBytes(a, b) || a.sourceIP.localeCompare(b.sourceIP)).slice(0, limit) } : null;
}
