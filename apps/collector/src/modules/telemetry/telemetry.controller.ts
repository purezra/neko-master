import type { FastifyError, FastifyPluginAsync } from 'fastify';
import type { TelemetryConfig, TelemetryReport } from '@neko-master/shared';
import { startSync, syncEnabled } from './telemetry.clickhouse.js';
import { TelemetryError, TelemetryService, telemetrySeries, validInstant } from './telemetry.service.js';

const identifier = { type: 'string', pattern: '^[a-zA-Z0-9_.-]{1,80}$' };
const agentId = { ...identifier, maxLength: 64 };
const positive = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const counter = { type: 'string', pattern: '^(0|[1-9][0-9]{0,19})$' };
const name = { type: 'string', pattern: '^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$' };
const observedAt = { type: 'string', maxLength: 40 };
const nullable = (minimum: number, maximum: number) => ({ type: 'number', nullable: true, minimum, maximum });
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({ type: 'object', additionalProperties: false, properties, required });
const array = (items: unknown, maxItems: number, minItems = 0) => ({ type: 'array', minItems, maxItems, items });
const sample = object({
  seq: positive, observedAt, monotonicMs: { ...positive, minimum: 0 },
  interfaces: array(object({ name, ifIndex: positive, rxBytes: counter, txBytes: counter }), 8),
  cpuBusyPct: nullable(0, 100), temperatureC: nullable(-100, 250),
  memoryTotalBytes: { ...counter, nullable: true }, memoryAvailableBytes: { ...counter, nullable: true },
  conntrackUsed: nullable(0, 2 ** 40), conntrackLimit: nullable(1, 2 ** 40), uptimeSeconds: nullable(0, 1e11),
}, ['seq', 'observedAt', 'monotonicMs', 'interfaces']);
const probe = object({
  targetId: identifier, runId: identifier, observedAt, revision: identifier, totalMs: nullable(0, 60000),
  statusCode: { ...nullable(100, 599), type: 'integer' },
  result: { type: 'string', enum: ['ok', 'dns_error', 'connect_error', 'tls_error', 'timeout', 'unexpected_http', 'restricted', 'skipped', 'unknown'] },
  sent: { ...positive, maximum: 100 }, received: { ...positive, minimum: 0, maximum: 100 },
  rttSamples: array({ type: 'number', minimum: 0, maximum: 60000 }, 100),
}, ['targetId', 'runId', 'observedAt', 'totalMs', 'result']);
const report = object({
  backendId: positive, agentId, bindingRevision: positive, requestId: identifier, bootId: identifier, sessionId: identifier,
  protocolVersion: positive, samples: array(sample, 32, 1), dropped: { ...positive, minimum: 0 }, probes: array(probe, 20),
}, ['backendId', 'agentId', 'bindingRevision', 'requestId', 'bootId', 'sessionId', 'samples']);
const binding = object({
  backendId: positive, agentId, location: { type: 'string', enum: ['host', 'router'] },
  interfaces: array(object({ name, downloadBps: positive, uploadBps: positive }, ['name']), 8, 1),
  targets: { ...array(identifier, 20), uniqueItems: true, default: [] },
}, ['backendId', 'agentId', 'location', 'interfaces']);
const query = { querystring: object({ backendId: positive }) };
const byInterface = { querystring: object({ backendId: positive, interface: name }, ['backendId']) };
const duplicate = (items: { name: string }[]) => new Set(items.map(i => i.name)).size !== items.length;

function checkReport(body: TelemetryReport) {
  for (const s of body.samples) {
    const counters = [s.memoryTotalBytes, s.memoryAvailableBytes, ...s.interfaces.flatMap(i => [i.rxBytes, i.txBytes])];
    if (!validInstant(s.observedAt) || duplicate(s.interfaces) ||
        counters.some(n => n != null && BigInt(n) > 18446744073709551615n) ||
        (s.memoryTotalBytes && s.memoryAvailableBytes && BigInt(s.memoryAvailableBytes) > BigInt(s.memoryTotalBytes))) {
      throw new TelemetryError(400, 'invalid_sample');
    }
  }
  for (const p of body.probes ?? []) {
    if (!validInstant(p.observedAt) || (p.received ?? 0) !== (p.rttSamples?.length ?? 0) ||
        (p.received ?? 0) > (p.sent ?? 0)) throw new TelemetryError(400, 'invalid_probe');
  }
}

export const telemetryController: FastifyPluginAsync<{
  background: boolean; minimumProtocol: () => number;
}> = async (app, options) => {
  const service = new TelemetryService(app.db);
  if (options.background && syncEnabled()) {
    const stop = startSync(app.db.repos.telemetry);
    app.addHook('onClose', stop);
  }
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (app.authService.isShowcaseMode()) throw new TelemetryError(403, 'showcase');
    if (request.routeOptions.url?.endsWith('/bindings') && !app.authService.isAuthRequired()) {
      throw new TelemetryError(403, 'enable_auth_first');
    }
  });
  app.setErrorHandler<FastifyError>((error, request, reply) => {
    const known = error instanceof TelemetryError;
    const status = known ? error.status : error.statusCode && error.statusCode < 500 ? error.statusCode : 503;
    if (status === 503) request.log.warn('Telemetry unavailable');
    const code = known ? error.code : status === 503 ? 'telemetry_unavailable' : 'invalid_request';
    return reply.code(status).send({ code, error: code, retryable: status === 503, bindingRevision: known ? error.revision : undefined });
  });
  app.post<{ Body: TelemetryReport }>('/report', {
    bodyLimit: 65536, schema: { body: report },
    // AJV coerces JSON numbers into strings. Reject those before validation
    // so a rounded uint64 can never become a seemingly exact counter.
    preValidation: async request => {
      if (!Array.isArray(request.body?.samples)) return;
      for (const sample of request.body.samples) {
        if (!Array.isArray(sample?.interfaces)) continue;
        for (const value of [sample.memoryAvailableBytes, sample.memoryTotalBytes]) {
          if (value != null && typeof value !== 'string') throw new TelemetryError(400, 'invalid_counter');
        }
        for (const link of sample.interfaces) {
          if (typeof link?.rxBytes !== 'string' || typeof link?.txBytes !== 'string') throw new TelemetryError(400, 'invalid_counter');
        }
      }
    },
  }, async (request, reply) => {
    const token = request.headers.authorization?.match(/^Bearer (tl_[a-zA-Z0-9_-]{43})$/)?.[1];
    if (!token) throw new TelemetryError(401, 'unauthorized');
    const minProtocolVersion = options.minimumProtocol();
    if ((request.body.protocolVersion ?? 1) < minProtocolVersion) {
      return reply.code(426).send({ error: 'Upgrade agent', code: 'AGENT_PROTOCOL_TOO_OLD', minProtocolVersion, retryable: false });
    }
    checkReport(request.body);
    return service.report(request.body, token);
  });
  app.post<{ Body: TelemetryConfig }>('/bindings', { schema: { body: binding } }, async request => {
    if (duplicate(request.body.interfaces)) throw new TelemetryError(400, 'duplicate_interface');
    return service.bind(request.body);
  });
  type ById = { Querystring: { backendId: number } };
  app.get<ById>('/bindings', { schema: query }, async request => {
    if (!app.db.getBackend(request.query.backendId)) throw new TelemetryError(404, 'backend_not_found');
    return { binding: app.db.repos.telemetry.binding(request.query.backendId)?.binding ?? null };
  });
  app.delete<{ Querystring: { backendId: number; revision: number } }>('/bindings', {
    schema: { querystring: object({ backendId: positive, revision: positive }) },
  }, async request => {
    const { backendId, revision } = request.query;
    if (app.db.repos.telemetry.binding(backendId)?.binding.bindingRevision !== revision) throw new TelemetryError(409, 'revision_changed');
    app.db.repos.telemetry.revoke(backendId);
    return { success: true };
  });
  app.get<{ Querystring: { backendId: number; interface?: string } }>('/latest', { schema: byInterface }, async request => {
    const result = service.latest(request.query.backendId);
    if (result.point && request.query.interface) {
      result.point.interfaces = result.point.interfaces.filter(i => i.name === request.query.interface);
      if (!result.point.interfaces.length) throw new TelemetryError(404, 'interface_not_found');
      if (result.state === 'partial' && !result.point.interfaces[0].gaps.length) result.state = 'ok';
    }
    return result;
  });
  app.get<{ Querystring: { backendId: number; start: string; end: string; interface?: string } }>('/series', {
    schema: { querystring: object({ backendId: positive, start: observedAt, end: observedAt, interface: name }, ['backendId', 'start', 'end']) },
  }, async request => {
    const { backendId, start, end } = request.query;
    return telemetrySeries(app.db, backendId, start, end, request.query.interface);
  });
};
