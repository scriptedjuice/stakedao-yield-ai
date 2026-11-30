// @ts-check
// Точка входа: конфиг → БД → HTTP (/healthz) → планировщик → Telegram-бот.
import { join } from 'node:path';
import { loadConfig, loadDotEnv, requireEnv } from './config/index.js';
import { openDb } from './db/index.js';
import { runsRepo } from './db/runs.js';
import { settingsRepo, defaultSettings } from './db/settings.js';
import { latestRanking } from './db/ranking-view.js';
import { createHttp } from './lib/http.js';
import { createLogger } from './lib/log.js';
import { runCycle } from './pipeline/run.js';
import { createScheduler } from './scheduler/index.js';
import { buildServer } from './web/server.js';
import { createBot } from './bot/index.js';

async function main() {
  loadDotEnv();
  const { cfg, env } = loadConfig();
  requireEnv(env, ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_ALLOWED_CHAT_IDS']);
  const log = createLogger();
  const db = openDb(join(env.DATA_DIR, 'app.db'));
  const runs = runsRepo(db);
  runs.failStale();
  const settings = settingsRepo(db, defaultSettings(cfg));
  const http = createHttp();

  const scheduler = createScheduler({
    cfg,
    log,
    runCycle: (kind) =>
      runCycle({ db, http, cfg, settings: settings.all(), kind: /** @type {any} */ (kind), log }),
  });

  const server = buildServer({ runs });
  await server.listen({ port: env.PORT, host: '0.0.0.0' });
  log.info({ port: env.PORT }, 'HTTP запущен');

  const bot = createBot({
    token: /** @type {string} */ (env.TELEGRAM_BOT_TOKEN),
    allowedChatIds: env.TELEGRAM_ALLOWED_CHAT_IDS,
    log,
    getRanking: () => latestRanking(db),
    getStatus: () => ({ run: runs.last(), lastComplete: runs.last('complete') }),
    runNow: () => scheduler.trigger('manual'),
    settings: () => settings.all(),
    positionUsd: cfg.universe.position_usd,
  });
  await bot.api.setMyCommands([
    { command: 'top', description: 'Лучшие стейбл-волты с учётом риска' },
    { command: 'status', description: 'Состояние источников' },
    { command: 'run', description: 'Внеочередной цикл' },
  ]);
  bot.start({ onStart: (me) => log.info({ bot: me.username }, 'бот запущен') });

  scheduler.start();
  log.info({ next: scheduler.nextRuns() }, 'планировщик запущен');
  if (!runs.last('complete')) scheduler.trigger('hourly').catch(() => {});

  const shutdown = async (sig) => {
    log.info({ sig }, 'остановка');
    scheduler.stop();
    await bot.stop();
    await server.close();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
