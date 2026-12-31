import type { FastifyPluginAsync } from 'fastify';
import { isAgentBackendUrl } from '@neko-master/shared';
import { deviceSorts, rankDevices, type DeviceSort } from './live-observation.store.js';

export const liveController: FastifyPluginAsync = async (fastify) => {
  const querystring = {
    type: 'object', required: ['backendId'], additionalProperties: false,
    properties: {
      backendId: { type: 'integer', minimum: 1 },
      sort: { type: 'string', enum: [...deviceSorts], default: 'download' },
      limit: { type: 'integer', minimum: 1, maximum: 50, default: 5 },
    },
  };
  for (const route of ['/live', '/devices']) {
    fastify.get(route, { schema: { querystring } }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (fastify.authService.isShowcaseMode()) return reply.code(403).send({ error: 'Live devices unavailable' });
      const { backendId, sort, limit } = request.query as { backendId: number; sort: DeviceSort; limit: number };
      const backend = fastify.db.getBackend(backendId);
      if (!backend) return reply.code(404).send({ error: 'Backend not found' });
      const source = isAgentBackendUrl(backend.url) ? 'agent' : backend.type === 'surge' ? 'request' : 'connection';
      const overview = fastify.realtimeStore.live.read(backendId, Date.now(), source, !backend.enabled || !backend.listening);
      return route === '/live' ? overview : { ...overview, devices: rankDevices(overview.devices, sort, limit) };
    });
  }
};
