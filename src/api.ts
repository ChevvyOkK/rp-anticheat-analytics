import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { PipelineStats } from './pipeline.js';
import type { Analytics } from './store.js';

const intParam = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number | undefined => {
  if (value === undefined) return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
};

export function buildApi(
  analytics: Analytics,
  stats: () => PipelineStats,
  dashboardDir?: string,
): FastifyInstance {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

  app.get('/api/health', () => ({ status: 'ok', pipeline: stats() }));

  app.get<{ Querystring: { hours?: string; limit?: string } }>(
    '/api/suspicious',
    async (req, reply) => {
      const hours = intParam(req.query.hours, 24, 1, 24 * 30);
      const limit = intParam(req.query.limit, 20, 1, 100);
      if (hours === undefined || limit === undefined)
        return reply.code(400).send({ error: 'invalid hours or limit' });
      return analytics.topSuspicious(hours, limit);
    },
  );

  app.get<{ Querystring: { minutes?: string } }>('/api/events-per-minute', async (req, reply) => {
    const minutes = intParam(req.query.minutes, 60, 1, 24 * 60);
    if (minutes === undefined) return reply.code(400).send({ error: 'invalid minutes' });
    return analytics.eventsPerMinute(minutes);
  });

  app.get<{ Params: { id: string } }>('/api/players/:id', async (req, reply) => {
    const id = intParam(req.params.id, 0, 1, 4_294_967_295);
    if (id === undefined) return reply.code(400).send({ error: 'invalid character id' });
    const card = await analytics.playerCard(id);
    return card.summary ? card : reply.code(404).send({ error: 'unknown character' });
  });

  if (dashboardDir && existsSync(dashboardDir)) {
    void app.register(fastifyStatic, { root: dashboardDir });
  }
  return app;
}
