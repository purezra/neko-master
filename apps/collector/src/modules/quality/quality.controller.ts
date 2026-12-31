import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { QualitySeverity, QualityTarget } from '@neko-master/shared';
import { QualityService } from './quality.service.js';

type Query = {
  backendId?: string; start?: string; end?: string; pathId?: string; targetId?: string;
  revision?: string; bucketSeconds?: string; severity?: QualitySeverity; cursor?: string;
};

const error = (reply: FastifyReply, status: number, code: string) =>
  reply.status(status).send({ error: code, code, retryable: status === 503 || status === 429 });
const invalid = (reply: FastifyReply) => error(reply, 400, 'invalid_quality_request');

function windowOf({ start, end }: Query) {
  const parse = (value?: string) => typeof value === 'string' && /^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(value)
    ? Date.parse(value) : NaN;
  const a = parse(start), b = parse(end);
  if (a >= 0 && b > a && b - a <= 31 * 86_400_000) return [a, b] as const;
}

export const qualityController: FastifyPluginAsync<{ sampleInBackground: boolean }> = async (app, options) => {
  const service = new QualityService(app);
  const repo = app.db.repos.quality;
  if (options.sampleInBackground) service.start();
  app.addHook('onClose', () => service.close());
  app.setErrorHandler((cause, _, reply) => {
    if (cause instanceof Error && 'statusCode' in cause && cause.statusCode === 400) return invalid(reply);
    app.log.warn('[Quality] Failed to process request');
    return error(reply, 503, 'quality_unavailable');
  });

  app.addHook('preHandler', async (request, reply) => {
    if (app.authService.isShowcaseMode()) return error(reply, 403, 'quality_disabled');
    if ((request.method !== 'GET' && request.method !== 'HEAD') || request.routeOptions.url?.endsWith('/targets')) {
      if (!service.canManage()) return error(reply, 403, 'quality_admin_required');
      const bearer = request.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
      const cookie = request.cookies?.['neko-session'];
      if (!(cookie && (await app.authService.verifyToken(cookie)).valid) &&
          !(bearer && (await app.authService.verifyToken(bearer)).valid)) return error(reply, 401, 'unauthorized');
      if (request.method !== 'GET' && request.method !== 'HEAD' && !request.headers['content-type']?.startsWith('application/json')) return invalid(reply);
    }
    const { backendId } = request.query as Query;
    if (typeof backendId !== 'string' || !/^[1-9]\d*$/.test(backendId) || !Number.isSafeInteger(+backendId)) return invalid(reply);
    if (!app.db.getBackend(+backendId)) return error(reply, 404, 'backend_missing');
  });

  app.get('/summary', async (request, reply) => {
    const q = request.query as Query;
    const range = windowOf(q);
    return range ? service.summary(Number(q.backendId), ...range) : invalid(reply);
  });
  app.get('/series', async (request, reply) => {
    const q = request.query as Query;
    const range = windowOf(q);
    const bucket = Number(q.bucketSeconds);
    if (!range || ![60, 300, 900, 1800, 3600, 10800, 21600, 86400].includes(bucket)
        || (range[1] - range[0]) / (bucket * 1000) > 1500 || typeof q.pathId !== 'string' || !q.pathId
        || typeof q.targetId !== 'string' || !q.targetId || (q.revision !== undefined && typeof q.revision !== 'string')) return invalid(reply);
    return service.series(Number(q.backendId), ...range, q.pathId, q.targetId, q.revision, bucket);
  });
  app.get('/targets', async request => service.scheduler.targets(Number((request.query as Query).backendId)));

  const resolve = (request: FastifyRequest) => {
    const item = request.body as QualityTarget;
    return service.scheduler.allow.find(({ defaults: d }) => d.backendId === Number((request.query as Query).backendId)
      && d.pathId === item?.pathId && d.targetId === item?.targetId);
  };
  app.put('/targets', async (request, reply) => {
    const entry = resolve(request);
    const body = request.body as QualityTarget;
    if (!entry || Object.keys(body).some(k => !['targetId','pathId','revision','enabled','intervalSeconds','expected','latencyFloorMs'].includes(k))
        || typeof body.enabled !== 'boolean' || typeof body.revision !== 'string'
        || !Number.isInteger(body.intervalSeconds) || body.intervalSeconds < 60 || body.intervalSeconds > 3600
        || !Number.isInteger(body.expected) || body.expected < 200 || body.expected > 599
        || !Number.isInteger(body.latencyFloorMs) || body.latencyFloorMs < 10 || body.latencyFloorMs > 60_000) return invalid(reply);
    return service.scheduler.configure(entry, body) ?? error(reply, 409, 'quality_revision_changed');
  });
  app.post('/check', async (request, reply) => {
    const entry = resolve(request);
    if (!entry || Object.keys(request.body as object).some(k => !['pathId','targetId'].includes(k))) return invalid(reply);
    const backend = app.db.getBackend(entry.defaults.backendId);
    if (!backend?.listening || !backend.enabled || !service.scheduler.targets(backend.id)
      .some(t => t.targetId === entry.defaults.targetId && t.enabled)) return error(reply, 409, 'quality_disabled');
    const runId = service.scheduler.manual(entry);
    return runId ? reply.code(202).send({ runId }) : error(reply, 429, 'quality_busy');
  });
  app.get('/events', async (request, reply) => {
    const q = request.query as Query;
    const range = windowOf(q);
    if (!range || (q.severity && !['info','warning','critical'].includes(q.severity))
      || (q.cursor !== undefined && (typeof q.cursor !== 'string' || !/^\d{1,15}:[0-9a-f-]{36}$/.test(q.cursor)))) return invalid(reply);
    return repo.events(Number(q.backendId), ...range, q.severity, q.cursor);
  });
  app.get('/events/:id/evidence', async (request, reply) =>
    repo.evidence(Number((request.query as Query).backendId), (request.params as { id: string }).id)
      ?? error(reply, 404, 'event_missing'));
  app.post('/events/:id/ack', async (request, reply) =>
    repo.acknowledge(Number((request.query as Query).backendId), (request.params as { id: string }).id, Date.now())
      ?? error(reply, 404, 'event_missing'));
};
