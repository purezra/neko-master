/**
 * Backend Controller - Fastify routes for /api/backends
 */

import type { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import { isAgentBackendUrl, isNativeGatewayType } from '@neko-master/shared';
import type { BackendService } from './backend.service.js';
import { getBackendVersions } from './backend-versions.js';
import { detectGateways } from './backend-detect.js';
import type {
  CreateBackendInput,
  UpdateBackendInput,
  TestConnectionInput,
} from './backend.types.js';

// Extend Fastify instance to include backendService
declare module 'fastify' {
  interface FastifyInstance {
    backendService: BackendService;
  }
}

interface BackendParams {
  id: string;
}

interface ListeningBody {
  listening: boolean;
}

const backendController: FastifyPluginAsync = async (fastify: FastifyInstance): Promise<void> => {
  const service = fastify.backendService;

  // Get all backends
  fastify.get('/', async () => {
    return service.getAllBackends();
  });

  // Get active backend
  fastify.get('/active', async () => {
    return service.getActiveBackend();
  });

  // Get listening backends
  fastify.get('/listening', async () => {
    return service.getListeningBackends();
  });

  fastify.get<{ Params: BackendParams }>('/:id/versions', async (request, reply) => {
    if (fastify.authService.isShowcaseMode()) {
      return reply.status(403).send({ error: 'Forbidden' });
    }
    const backend = fastify.db.getBackend(Number(request.params.id));
    if (!backend) return reply.status(404).send({ error: 'Backend not found' });
    return { versions: await getBackendVersions(backend) };
  });

  // Create new backend
  fastify.post<{ Body: CreateBackendInput }>('/', async (request, reply) => {
    if (fastify.authService.isShowcaseMode()) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const { name, url, token, type } = request.body;
    
    if (!name || !url) {
      return reply.status(400).send({ error: 'Name and URL are required' });
    }
    if ((isNativeGatewayType(type) || type === 'sing-box') && isAgentBackendUrl(url)) {
      return reply.status(400).send({ error: `${type} requires a direct gateway URL` });
    }
    
    try {
      const result = service.createBackend({ name, url, token, type });
      return result;
    } catch (error: any) {
      if (error.message?.includes('UNIQUE constraint failed')) {
        return reply.status(409).send({ error: 'Backend name already exists' });
      }
      throw error;
    }
  });

  // Update backend
  fastify.put<{ Params: BackendParams; Body: UpdateBackendInput }>('/:id', async (request, reply) => {
    if (fastify.authService.isShowcaseMode()) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const { id } = request.params;
    const backendId = parseInt(id);
    
    const backend = service.getBackend(backendId);
    if (!backend) {
      return reply.status(404).send({ error: 'Backend not found' });
    }
    const type = request.body.type ?? backend.type;
    if ((isNativeGatewayType(type) || type === 'sing-box') && isAgentBackendUrl(request.body.url ?? backend.url)) {
      return reply.status(400).send({ error: `${type} requires a direct gateway URL` });
    }
    
    const result = service.updateBackend(backendId, request.body);
    return result;
  });

  // Delete backend
  fastify.delete<{ Params: BackendParams }>('/:id', async (request, reply) => {
    if (fastify.authService.isShowcaseMode()) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const { id } = request.params;
    const backendId = parseInt(id);
    
    const backend = service.getBackend(backendId);
    if (!backend) {
      return reply.status(404).send({ error: 'Backend not found' });
    }
    
    const result = await service.deleteBackend(backendId);
    return result;
  });

  // Set active backend
  fastify.post<{ Params: BackendParams }>('/:id/activate', async (request, reply) => {
    // fastify.authService.isShowcaseMode() check removed to allow switching in demo mode

    const { id } = request.params;
    const backendId = parseInt(id);
    
    const backend = service.getBackend(backendId);
    if (!backend) {
      return reply.status(404).send({ error: 'Backend not found' });
    }
    
    const result = service.setActiveBackend(backendId);
    return result;
  });

  // Set listening state for a backend
  fastify.post<{ Params: BackendParams; Body: ListeningBody }>('/:id/listening', async (request, reply) => {
    if (fastify.authService.isShowcaseMode()) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const { id } = request.params;
    const { listening } = request.body;
    const backendId = parseInt(id);
    
    const backend = service.getBackend(backendId);
    if (!backend) {
      return reply.status(404).send({ error: 'Backend not found' });
    }
    
    const result = service.setBackendListening(backendId, listening);
    return result;
  });

  // Test existing backend connection (uses stored token)
  fastify.post<{ Params: BackendParams }>('/:id/test', async (request, reply) => {
    if (fastify.authService.isShowcaseMode()) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const { id } = request.params;
    const backendId = parseInt(id);
    
    const backend = service.getBackend(backendId);
    if (!backend) {
      return reply.status(404).send({ error: 'Backend not found' });
    }

    const result = await service.testExistingBackendConnection(backendId);
    return result;
  });

  // Rotate agent token for a backend
  fastify.post<{ Params: BackendParams }>('/:id/rotate-agent-token', async (request, reply) => {
    if (fastify.authService.isShowcaseMode()) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const { id } = request.params;
    const backendId = parseInt(id);

    const backend = service.getBackend(backendId);
    if (!backend) {
      return reply.status(404).send({ error: 'Backend not found' });
    }

    const result = service.rotateAgentToken(backendId);
    return result;
  });

  // Auto-detect gateway engine(s) running on a router host/IP or URL
  fastify.post<{ Body: { target?: string; token?: string } }>('/detect', async (request, reply) => {
    if (fastify.authService.isShowcaseMode()) {
      return reply.status(403).send({ error: 'Forbidden' });
    }
    const target = typeof request.body?.target === 'string' ? request.body.target.trim() : '';
    const token = typeof request.body?.token === 'string' ? request.body.token : '';
    if (!target || target.length > 512) {
      return reply.status(400).send({ error: 'Target host or URL is required' });
    }
    const detected = await detectGateways(target, token);
    return { detected };
  });

  // Test backend connection
  fastify.post<{ Body: TestConnectionInput }>('/test', async (request, reply) => {
    if (fastify.authService.isShowcaseMode()) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const result = await service.testConnection(request.body);
    return result;
  });

  // Get health history for all (or a specific) backend
  fastify.get<{ Querystring: { from?: string; to?: string; backendId?: string } }>(
    '/health/history',
    async (request, reply) => {
      const { from, to, backendId } = request.query;

      const toISO = (to ?? new Date().toISOString()).slice(0, 16);
      const fromISO = (from ?? new Date(Date.now() - 24 * 3600_000).toISOString()).slice(0, 16);

      let parsedBackendId: number | undefined;
      if (backendId !== undefined) {
        parsedBackendId = parseInt(backendId, 10);
        if (Number.isNaN(parsedBackendId)) {
          return reply.status(400).send({ error: 'Invalid backendId' });
        }
      }

      return service.getHealthHistory(fromISO, toISO, parsedBackendId);
    },
  );

  // Clear all data for a specific backend
  fastify.post<{ Params: BackendParams }>('/:id/clear-data', async (request, reply) => {
    if (fastify.authService.isShowcaseMode()) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const { id } = request.params;
    const backendId = parseInt(id);
    
    const backend = service.getBackend(backendId);
    if (!backend) {
      return reply.status(404).send({ error: 'Backend not found' });
    }
    
    const result = await service.clearBackendData(backendId);
    return result;
  });
};

export default backendController;
