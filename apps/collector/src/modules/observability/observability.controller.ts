import type { FastifyPluginAsync } from 'fastify';
import type { EgressData, Reconciliation, ScopeChange } from '@neko-master/shared';
import { ScopeConflict } from '../../database/repositories/observation.repository.js';
import { getWanTotals } from '../telemetry/telemetry.service.js';
import { getQuotaForecasts, getSubscriptionDeltas } from './quota.service.js';

function totals(data: EgressData | null) {
  if (!data) return null;
  const rows = [data.direct, data.proxy, data.other, data.unknown, data.blocked];
  return { download: rows.reduce((n, row) => n + row.download, 0), upload: rows.reduce((n, row) => n + row.upload, 0) };
}

const id = { type: 'integer', minimum: 1 };
const instant = { type: 'string', format: 'date-time' };
const query = (required: string[]) => ({ querystring: {
  type: 'object', required, properties: { backendId: id, start: instant, end: instant, asOf: instant },
} });
const binding = {
  type: 'object', additionalProperties: false, required: ['kind', 'localId', 'account', 'resetDay', 'timeZone'],
  properties: {
    kind: { type: 'string', enum: ['clash', 'honk'] }, localId: { type: 'string', minLength: 1, maxLength: 512 },
    account: { type: 'string', maxLength: 128 }, resetDay: { type: ['integer', 'null'], minimum: 1, maximum: 31 },
    timeZone: { type: 'string', minLength: 1, maxLength: 80 },
  },
};
const change = {
  type: 'object', additionalProperties: false, required: ['backendId', 'revision', 'role', 'parentId', 'bindings'],
  properties: {
    backendId: id, revision: { type: 'integer', minimum: 0 },
    role: { type: 'string', enum: ['unknown', 'independent', 'reference'] },
    parentId: { type: ['integer', 'null'], minimum: 1 },
    bindings: { type: 'array', maxItems: 512, items: binding },
  },
};

export const observabilityController: FastifyPluginAsync = async app => {
  const repo = app.db.repos.observation;
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (app.authService.isShowcaseMode()) return reply.code(403).send({ error: 'Unavailable in showcase mode' });
  });

  app.get('/scope', { schema: query([]) }, async (request, reply) => {
    const { start, end } = request.query as { start?: string; end?: string };
    const from = start && Date.parse(start), to = end && Date.parse(end);
    if ((start || end) && !(typeof from === 'number' && typeof to === 'number' && from < to))
      return reply.code(400).send({ error: 'Invalid scope interval' });
    return { scopes: repo.scopes(), topology: typeof from === 'number' && typeof to === 'number' ? repo.topology(from, to) : [] };
  });

  app.put('/scope', { schema: { body: { type: 'object', required: ['changes'],
    properties: { changes: { type: 'array', minItems: 1, maxItems: 128, items: change } } } } }, async (request, reply) => {
    const { changes } = request.body as { changes: ScopeChange[] };
    try {
      return { scopes: repo.save(changes) };
    } catch (error: unknown) {
      if (error instanceof ScopeConflict) return reply.code(409).send({ error: error.message });
      if (error instanceof RangeError) return reply.code(400).send({ error: 'Invalid topology, account or time zone' });
      throw error;
    }
  });

  app.get('/quotas', { schema: query(['backendId']) }, async (request, reply) => {
    const { backendId, asOf } = request.query as { backendId: number; asOf?: string };
    if (!app.db.getBackend(backendId)) return reply.code(404).send({ error: 'Backend not found' });
    return getQuotaForecasts(app.db, backendId, asOf ? Math.min(Date.parse(asOf), Date.now()) : Date.now());
  });

  app.get('/reconciliation', { schema: query(['backendId', 'start', 'end']) }, async (request, reply) => {
    const q = request.query as { backendId: number; start: string; end: string };
    const backendId = q.backendId;
    if (!app.db.getBackend(backendId)) return reply.code(404).send({ error: 'Backend not found' });
    // A long SQLite range can switch to hourly facts. Never round a partial hour outward.
    const hour = 3_600_000;
    const from = Math.ceil(Date.parse(q.start) / hour) * hour;
    const to = Math.floor(Math.min(Date.parse(q.end), Date.now()) / hour) * hour;
    if (!(from < to && to - from <= 92 * 24 * hour))
      return reply.code(400).send({ error: 'Select complete hours within 92 days' });
    const start = new Date(from).toISOString(), end = new Date(to).toISOString();
    try {
      const [observed, egress, wan] = await Promise.all([
        app.statsService.getEgressBreakdownWithRouting(backendId, { start, end }, 'connection'),
        app.statsService.getEgressBreakdownWithRouting(backendId, { start, end }, 'outbound'),
        getWanTotals(app.db, backendId, start, end),
      ]);
      const connection = totals(observed.data), outbound = totals(egress.data);
      const coverage = egress.coverage[0];
      const minutes = (to - from) / 60_000;
      const physical = wan.download !== null && wan.upload !== null ? { download: wan.download, upload: wan.upload } : null;
      return {
        backendId, start, end, connectionRange: observed.effective,
        directions: { connection, outbound, wan: physical },
        connectionBytes: connection ? connection.upload + connection.download : null,
        outboundBytes: outbound && coverage.observed ? outbound.upload + outbound.download : null,
        outboundCoverage: coverage.observed ? coverage.observed / minutes : null,
        outboundPartial: coverage.state !== 'ok',
        wanBytes: physical ? physical.download + physical.upload : null,
        wanCoverage: wan.observedMinutes ? wan.observedMinutes / minutes : null, wanState: wan.state,
        subscriptions: getSubscriptionDeltas(app.db, backendId, from, to),
      } satisfies Reconciliation;
    } catch (error: unknown) {
      request.log.warn({ backendId, errorType: error instanceof Error ? error.name : 'unknown' }, 'Reconciliation unavailable');
      return reply.code(503).send({ error: 'Cannot read observation history', retryable: true });
    }
  });
};
