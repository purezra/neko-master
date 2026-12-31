import { createHash } from 'node:crypto';
import type { FastifyPluginAsync, FastifyError } from 'fastify';
import { DIAGNOSTIC_SERVICE_IDS, isAgentBackendUrl, isNativeGatewayType } from '@neko-master/shared';
import type { DiagnosticServiceId } from '@neko-master/shared';
import { DiagnosticsService } from './diagnostics.service.js';
import { getHonkOutbounds, getHonkRuntimeUsage, getHonkTrafficHistory } from '../../shared/utils/dae-api.js';
import { HonkUsageService } from './honk-usage.service.js';

export const diagnosticsController: FastifyPluginAsync<{ sampleInBackground?: boolean }> = async (fastify, options) => {
  const service = new DiagnosticsService();
  const honkUsage = new HonkUsageService(fastify.db);
  const unsubscribe = fastify.realtimeStore.onObservationReset(id => honkUsage.invalidate(id));
  fastify.addHook('onClose', async () => { unsubscribe(); service.dispose(); await honkUsage.stop(); });
  fastify.addHook('onReady', async () => { if (options?.sampleInBackground) honkUsage.start(); });
  const querySchema = {
    type: 'object', required: ['backendId'],
    properties: {
      backendId: { type: 'integer', minimum: 1 }, minutes: { type: 'integer', minimum: 1, maximum: 5, default: 3 },
      search: { type: 'string', maxLength: 200 }, offset: { type: 'integer', minimum: 0, default: 0 },
      service: { type: 'string', enum: [...DIAGNOSTIC_SERVICE_IDS] },
      outbound: { type: 'string', maxLength: 500 },
    },
  };
  fastify.addHook('preHandler', async (request, reply) => {
    const { backendId } = request.query as { backendId: number };
    const backend = fastify.db.getBackend(backendId);
    if (!backend) return reply.code(404).send({ error: 'Backend not found' });
    if (backend.type === 'surge' || isAgentBackendUrl(backend.url)) {
      return reply.code(409).send({ error: 'Diagnostics requires a directly connected Clash/Mihomo, sing-box, dae or Honk backend' });
    }
    if (fastify.authService.isShowcaseMode() && request.routeOptions.url?.match(/\/(connections|connection-page|honk-usage)(\/|$)/)) {
      return reply.code(403).send({ error: 'Diagnostics details unavailable' });
    }
    if ((!backend.enabled || !backend.listening) && request.routeOptions.url?.match(/\/honk-(outbounds|usage\/)/)) {
      return reply.code(409).send({ error: 'Sampling paused', code: 'paused' });
    }
    if (request.method !== 'GET' && (isNativeGatewayType(backend.type) || fastify.authService.isShowcaseMode())) {
      return reply.code(403).send({ error: 'Gateway control is disabled for this backend' });
    }
    reply.header('Cache-Control', 'no-store');
  });
  fastify.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error.validation || error.statusCode === 400) return reply.code(400).send({ error: error.message });
    request.log.warn({ err: error }, 'Gateway diagnostics request failed');
    return reply.code(502).send({ error: 'Failed to reach gateway' });
  });
  fastify.get('/connections', { schema: { querystring: querySchema } }, async (request) => {
    const { backendId, minutes, search, offset, service, outbound } = request.query as {
      backendId: number; minutes: number; search?: string; offset: number; service?: DiagnosticServiceId; outbound?: string;
    };
    return fastify.realtimeStore.recentConnections.query(backendId, minutes, search, offset, Date.now(), service, outbound);
  });
  fastify.get('/connection-page', { schema: { querystring: {
    ...querySchema, additionalProperties: false,
    properties: {
      ...querySchema.properties,
      cursor: { type: 'string', minLength: 1, maxLength: 64 },
      device: { type: 'string', maxLength: 128 },
      activeOnly: { type: 'boolean', default: false },
    },
  } } }, async (request, reply) => {
    const { backendId, cursor, ...filters } = request.query as {
      backendId: number; cursor?: string; minutes: number; search?: string; device?: string;
      service?: DiagnosticServiceId; outbound?: string; activeOnly?: boolean;
    };
    const owner = createHash('sha256').update(request.headers.authorization ?? request.headers.cookie ?? request.ip).digest('hex');
    const page = fastify.realtimeStore.recentConnections.page(backendId, filters, owner, cursor);
    if (!page) return reply.code(409).send({ error: 'snapshot_expired', code: 'snapshot_expired', retryable: true });
    return page;
  });
  fastify.get('/proxies', { schema: { querystring: querySchema } }, async (request) => {
    const { backendId } = request.query as { backendId: number };
    const backend = fastify.db.getBackend(backendId)!;
    return {
      ...await service.configuration(backend),
      canControl: !isNativeGatewayType(backend.type) && !fastify.authService.isShowcaseMode(),
      honkOutbounds: backend.type === 'honk',
    };
  });
  fastify.get('/honk-outbounds', { schema: { querystring: querySchema } }, async (request, reply) => {
    const { backendId } = request.query as { backendId: number };
    const backend = fastify.db.getBackend(backendId);
    if (backend?.type !== 'honk') return reply.code(409).send({ error: 'Honk backend required' });
    return await getHonkOutbounds({ ...backend, type: 'honk' });
  });
  const usageRangeQuerySchema = {
    type: 'object', required: ['backendId', 'start', 'end'], additionalProperties: false,
    properties: {
      backendId: { type: 'integer', minimum: 1 }, start: { type: 'string' }, end: { type: 'string' },
      provider: { type: 'string', minLength: 1, maxLength: 512 },
      group: { type: 'string', minLength: 1, maxLength: 512 },
      source: { type: 'string', enum: ['connection', 'outbound'] },
    },
  };
  fastify.get('/honk-usage', { schema: { querystring: usageRangeQuerySchema } }, async (request, reply) => {
    const { backendId, start: rawStart, end: rawEnd, provider, group, source } = request.query as {
      backendId: number; start: string; end: string; provider?: string; group?: string; source?: 'connection' | 'outbound';
    };
    const backend = fastify.db.getBackend(backendId);
    if (!backend) return reply.code(404).send({ error: 'Backend not found' });
    if (backend.type !== 'honk') return reply.code(409).send({ error: 'Honk backend required' });
    const from = Date.parse(rawStart);
    const to = Date.parse(rawEnd);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return reply.code(400).send({ error: 'Invalid time range' });
    if (from >= to) return reply.code(400).send({ error: 'The range must end after it starts' });
    if (to - from > 31 * 86_400_000) return reply.code(400).send({ error: 'Choose a range of at most 31 days' });
    return await honkUsage.history(backend, new Date(from).toISOString(), new Date(to).toISOString(),
      { ...(provider === undefined ? {} : { provider }), ...(group === undefined ? {} : { group }), ...(source === undefined ? {} : { source }) });
  });
  fastify.get('/honk-usage/runtime', { schema: { querystring: {
    type: 'object', required: ['backendId'], additionalProperties: false,
    properties: {
      backendId: { type: 'integer', minimum: 1 },
      granularity: { type: 'string', enum: ['hour', 'day'], default: 'day' },
      tzOffsetMinutes: { type: 'integer', minimum: -840, maximum: 840, default: 0 },
    },
  } } }, async (request, reply) => {
    const { backendId, granularity, tzOffsetMinutes } = request.query as {
      backendId: number; granularity?: 'hour' | 'day'; tzOffsetMinutes?: number;
    };
    const backend = fastify.db.getBackend(backendId);
    if (!backend) return reply.code(404).send({ error: 'Backend not found' });
    if (backend.type !== 'honk') return reply.code(409).send({ error: 'Honk backend required' });
    return await getHonkRuntimeUsage({ ...backend, type: 'honk' }, {
      granularity: granularity ?? 'day', tzOffsetMinutes: tzOffsetMinutes ?? 0,
    });
  });
  fastify.get('/honk-usage/traffic-history', { schema: { querystring: {
    type: 'object', required: ['backendId'], additionalProperties: false,
    properties: {
      backendId: { type: 'integer', minimum: 1 },
      windowSeconds: { type: 'integer', minimum: 1, maximum: 3600, default: 60 },
      maxPoints: { type: 'integer', minimum: 1, maximum: 600, default: 60 },
    },
  } } }, async (request, reply) => {
    const { backendId, windowSeconds, maxPoints } = request.query as {
      backendId: number; windowSeconds?: number; maxPoints?: number;
    };
    const backend = fastify.db.getBackend(backendId);
    if (!backend) return reply.code(404).send({ error: 'Backend not found' });
    if (backend.type !== 'honk') return reply.code(409).send({ error: 'Honk backend required' });
    return await getHonkTrafficHistory({ ...backend, type: 'honk' }, {
      windowSeconds: windowSeconds ?? 60, maxPoints: maxPoints ?? 60,
    });
  });
  fastify.get('/healthcheck', { schema: { querystring: querySchema } }, async (request) => {
    const { backendId } = request.query as { backendId: number };
    return service.healthState(backendId);
  });
  fastify.put('/selection', { schema: { querystring: querySchema, body: {
    type: 'object', required: ['group', 'name'], additionalProperties: false,
    properties: { group: { type: 'string', minLength: 1, maxLength: 500 }, name: { type: 'string', minLength: 1, maxLength: 500 } },
  } } }, async (request, reply) => {
    const { backendId } = request.query as { backendId: number };
    const { group, name } = request.body as { group: string; name: string };
    if (!await service.select(fastify.db.getBackend(backendId)!, group, name)) {
      return reply.code(400).send({ error: 'Select a valid member of a Selector group' });
    }
    return { ok: true };
  });
  fastify.post('/healthcheck', { schema: { querystring: querySchema, body: {
    type: 'object', additionalProperties: false, properties: { nodeId: { type: 'string', minLength: 1, maxLength: 1500 } },
  } } }, async (request, reply) => {
    const { backendId } = request.query as { backendId: number };
    const { nodeId } = (request.body ?? {}) as { nodeId?: string };
    const job = await service.health(backendId, fastify.db.getBackend(backendId)!, nodeId);
    if (job === null) return reply.code(429).send({ error: 'A health check is already running' });
    return job;
  });
  fastify.delete('/connection', { schema: { querystring: querySchema, body: {
    type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', minLength: 1, maxLength: 500 } },
  } } }, async (request) => {
    const { backendId } = request.query as { backendId: number };
    const { id } = request.body as { id: string };
    await service.close(fastify.db.getBackend(backendId)!, id);
    return { ok: true };
  });
};
