import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import {
  GatewayLogService,
  type GatewayLogEngine,
  GATEWAY_LOG_DEFAULT_LIMIT,
  GATEWAY_LOG_EXPORT_MAX_LIMIT,
  GATEWAY_LOG_MAX_LIMIT,
  GATEWAY_LOG_MAX_OFFSET,
  validateGatewayLogRange,
} from './gateway-log.service.js';

interface GatewayLogQuery {
  backendId: number;
  start: string;
  end: string;
  level?: string;
  group?: string;
  kind?: string;
  q?: string;
  limit?: number;
  offset?: number;
  format?: 'json' | 'md';
}

const filterProperties = {
  backendId: { type: 'integer', minimum: 1 },
  start: { type: 'string', format: 'date-time' },
  end: { type: 'string', format: 'date-time' },
  level: { type: 'string', minLength: 1, maxLength: 32 },
  group: { type: 'string', minLength: 1, maxLength: 512 },
  kind: { type: 'string', minLength: 1, maxLength: 32 },
  q: { type: 'string', maxLength: 512 },
} as const;

export const gatewayLogController: FastifyPluginAsync = async (app) => {
  const service = new GatewayLogService(app.db);

  /** Shared guards for list + export: showcase, backend identity, range. */
  const prepare = (
    request: FastifyRequest,
    reply: FastifyReply,
  ): { query: GatewayLogQuery; backendName: string; engine: GatewayLogEngine } | null => {
    if (app.authService.isShowcaseMode()) {
      reply.status(403).send({ error: 'Gateway logs are unavailable in showcase mode' });
      return null;
    }
    const query = request.query as GatewayLogQuery;
    const backend = app.db.getBackend(query.backendId);
    if (!backend) {
      reply.status(404).send({ error: 'Backend not found' });
      return null;
    }
    const rangeError = validateGatewayLogRange(query.start, query.end);
    if (rangeError) {
      reply.status(400).send({ error: rangeError });
      return null;
    }
    // Normalize to UTC ISO so string comparison against stored ts is chronological.
    query.start = new Date(query.start).toISOString();
    query.end = new Date(query.end).toISOString();
    reply.header('Cache-Control', 'no-store');
    return { query, backendName: backend.name, engine: backend.type === 'clash' || backend.type === 'surge' ? 'openclash' : backend.type };
  };

  app.get('/', {
    schema: {
      querystring: {
        type: 'object',
        required: ['backendId', 'start', 'end'],
        properties: {
          ...filterProperties,
          limit: { type: 'integer', minimum: 1, maximum: GATEWAY_LOG_MAX_LIMIT, default: GATEWAY_LOG_DEFAULT_LIMIT },
          // Bounded: SQLite turns an out-of-range integer into SQLITE_MISMATCH (500)
          // instead of an empty page.
          offset: { type: 'integer', minimum: 0, maximum: GATEWAY_LOG_MAX_OFFSET, default: 0 },
        },
      },
    },
  }, async (request, reply) => {
    const prepared = prepare(request, reply);
    if (!prepared) return;
    const { query } = prepared;
    return service.query(
      {
        backendId: query.backendId,
        start: query.start,
        end: query.end,
        level: query.level,
        group: query.group,
        kind: query.kind,
        q: query.q,
      },
      query.limit ?? GATEWAY_LOG_DEFAULT_LIMIT,
      query.offset ?? 0,
    );
  });

  app.get('/export', {
    schema: {
      querystring: {
        type: 'object',
        required: ['backendId', 'start', 'end'],
        properties: {
          ...filterProperties,
          format: { type: 'string', enum: ['json', 'md'], default: 'json' },
          limit: { type: 'integer', minimum: 1, maximum: GATEWAY_LOG_EXPORT_MAX_LIMIT, default: GATEWAY_LOG_EXPORT_MAX_LIMIT },
          // Export always starts at row 0; a non-zero offset is a caller bug.
          offset: { type: 'integer', minimum: 0, maximum: 0 },
        },
      },
    },
  }, async (request, reply) => {
    const prepared = prepare(request, reply);
    if (!prepared) return;
    const { query, backendName, engine } = prepared;
    const format = query.format ?? 'json';
    const result = service.export(
      backendName,
      query.backendId,
      {
        backendId: query.backendId,
        start: query.start,
        end: query.end,
        level: query.level,
        group: query.group,
        kind: query.kind,
        q: query.q,
      },
      format,
      query.limit ?? GATEWAY_LOG_EXPORT_MAX_LIMIT,
      engine,
    );
    reply.header('Content-Type', result.contentType);
    reply.header('Content-Disposition', `attachment; filename="${result.filename}"`);
    return reply.send(result.body);
  });
};
