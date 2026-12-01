// @ts-check
// HTTP-сервер (Fastify): /healthz, страница подписи /app (статика) и её API (contracts/http-api.md).
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { fileURLToPath } from 'node:url';
import { registerProposalRoutes } from './routes/proposals.js';

const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url));

/**
 * @param {{ runs: ReturnType<typeof import('../db/runs.js').runsRepo>, logger?: any,
 *           signing?: Parameters<typeof registerProposalRoutes>[1] }} deps
 */
export function buildServer({ runs, logger = false, signing }) {
  const app = Fastify({ logger, disableRequestLogging: true, bodyLimit: 16 * 1024 });

  app.get('/healthz', async () => {
    const r = runs.last();
    return {
      ok: true,
      last_run: r ? { id: r.id, status: r.status, kind: r.kind, finished_at: r.finished_at ?? null } : null,
    };
  });

  // страница подписи: без кэша (токен в адресе), без передачи адреса третьим сайтам
  app.register(fastifyStatic, { root: PUBLIC, prefix: '/app/', decorateReply: true });
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.url.startsWith('/app') || req.url.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store');
      reply.header('Referrer-Policy', 'no-referrer');
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('X-Frame-Options', 'DENY');
    }
    return payload;
  });
  app.get('/app', (_req, reply) => reply.sendFile('index.html'));

  if (signing) registerProposalRoutes(app, signing);
  return app;
}
