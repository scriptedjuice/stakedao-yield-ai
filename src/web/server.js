// @ts-check
// HTTP-сервер (Fastify). Сейчас: /healthz по contracts/http-api.md. API подписи и /app — в US4.
import Fastify from 'fastify';

/** @param {{ runs: ReturnType<typeof import('../db/runs.js').runsRepo>, logger?: any }} deps */
export function buildServer({ runs, logger = false }) {
  const app = Fastify({ logger, disableRequestLogging: true });

  app.get('/healthz', async () => {
    const r = runs.last();
    return {
      ok: true,
      last_run: r ? { id: r.id, status: r.status, kind: r.kind, finished_at: r.finished_at ?? null } : null,
    };
  });

  return app;
}
