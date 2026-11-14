import type { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import type { AirportUsageDetail } from '@neko-master/shared';
import { AirportUsageService } from './airport-usage.service.js';

export const airportUsageController: FastifyPluginAsync<{ sampleInBackground: boolean }> = async (app, options) => {
  const service = new AirportUsageService(app.db);
  app.addHook('onClose', () => service.stop());
  const properties = { backendId: { type: 'integer', minimum: 1 }, start: { type: 'string', format: 'date-time' }, end: { type: 'string', format: 'date-time' } };
  const schema = (usage: boolean) => ({ querystring: { type: 'object', required: ['backendId', 'start', 'end', ...(usage ? ['provider'] : [])],
    properties: { ...properties, ...(usage ? { provider: { type: 'string', minLength: 1, maxLength: 512 } } : {}) } } });
  const handler = (path: 'history' | 'usage') => async (request: FastifyRequest, reply: FastifyReply) => {
      if (app.authService.isShowcaseMode()) return reply.status(403).send({ error: 'Subscription history is unavailable in showcase mode' });
      const { backendId, start: rawStart, end: rawEnd, provider } = request.query as { backendId: number; start: string; end: string; provider?: string };
      const backend = app.db.getBackend(backendId);
      if (!backend) return reply.status(404).send({ error: 'Backend not found' });
      const from = Date.parse(rawStart), to = Date.parse(rawEnd);
      if (!Number.isFinite(from) || !Number.isFinite(to)) return reply.status(400).send({ error: 'Invalid time range' });
      if (from >= to) return reply.status(400).send({ error: 'The range must end after it starts' });
      if (to - from > 31 * 86400000) return reply.status(400).send({ error: 'Choose a range of at most 31 days' });
      const start = new Date(from).toISOString(), end = new Date(to).toISOString();
      reply.header('Cache-Control', 'no-store');
      if (path === 'history') return service.history(backend, start, end);
      // The drilldown is hour-keyed on both storage paths (SQLite reads
      // hourly_dim_stats.hour, ClickHouse reads minute rows), so segments are
      // partitioned at hour granularity: the traffic window is [floor(start),
      // floor(end)) — half open. Two adjacent segments share a sample hour, and
      // only the earlier segment may claim it, otherwise that hour's bytes are
      // counted twice. Membership (which exit nodes belong to the subscription)
      // still spans both endpoint hours, so the newest hour being resampled does
      // not turn the request into a 400.
      const HOUR = 3600000;
      const hourStartMs = Math.floor(from / HOUR) * HOUR;
      const hourEndMs = Math.floor(to / HOUR) * HOUR;
      // Nothing can be partitioned faster than an hour: a sub-hour selection
      // reports its whole hour bucket, and only that hour's snapshot is required
      // (demanding the next, out-of-range hour used to turn the request into a 400).
      const windowEndMs = hourEndMs > hourStartMs ? hourEndMs : hourStartMs + HOUR;
      const hourKey = (value: number) => new Date(value).toISOString().slice(0, 13) + ':00:00';
      const snapshots = app.db.repos.airport.historyByHour(backendId, hourKey(hourStartMs), hourKey(hourEndMs), provider!);
      const hasBounds = snapshots.some(snapshot => snapshot.hour === hourKey(hourStartMs))
        && (hourEndMs === hourStartMs || snapshots.some(snapshot => snapshot.hour === hourKey(hourEndMs)));
      // Both endpoint hours must really exist, so a caller cannot invent node ownership in missing history.
      if (!hasBounds) {
        return reply.status(400).send({ error: 'No subscription snapshots were recorded for this range' });
      }
      const hourStart = new Date(hourStartMs).toISOString();
      const hourEnd = new Date(windowEndMs).toISOString();
      const initial = snapshots[0];
      const memberships = snapshots.map(snapshot => new Set(snapshot.nodes));
      const stable = initial.nodes.filter(node => memberships.every(nodes => nodes.has(node)));
      const excludedNodes = new Set(snapshots.flatMap(snapshot => snapshot.nodes)).size - stable.length + Math.max(0, ...snapshots.map(snapshot => snapshot.ambiguousNodes));
      // Nothing attributable is a distinct state from "no traffic"; say so instead of returning zeros.
      if (!stable.length) return reply.status(400).send({ error: 'No exit node in this range can be attributed to one subscription' });
      const usage = await app.statsService.getAirportUsageWithRouting(backendId, stable, hourStart, hourEnd);
      return { ...usage, start: hourStart, end: hourEnd, excludedNodes } satisfies AirportUsageDetail;
  };
  app.get('/history', { schema: schema(false) }, handler('history'));
  app.get('/usage', { schema: schema(true) }, handler('usage'));
  // Sampling starts from createApp only when the production listener starts.
  // Test apps using autoListen:false remain free of background network requests.
  app.addHook('onReady', async () => { if (options.sampleInBackground) service.start(); });
};
