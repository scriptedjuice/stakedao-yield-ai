// @ts-check
// Telegram-бот (grammY). Отвечает только chat id из TELEGRAM_ALLOWED_CHAT_IDS; остальным — молчание и запись в лог
// (contracts/telegram-bot.md). Команды: /start, /top [n], /status, /run (US1); /wallet, /positions, /proposals,
// /settings, /set, /pause, /resume и кнопки предложений (US2).
import { Bot } from 'grammy';
import { formatTop, formatStatus, HELP } from './format.js';
import { registerUs2 } from './commands.js';

const RUN_COOLDOWN_SEC = 600;

/**
 * Middleware белого списка (вынесен для тестов).
 * @param {number[]} allowed @param {any} [log]
 */
export function whitelist(allowed, log) {
  const set = new Set(allowed);
  return async (ctx, next) => {
    const id = ctx.chat?.id;
    if (id !== undefined && set.has(id)) return next();
    log?.warn({ chatId: id }, 'сообщение от неразрешённого чата проигнорировано');
  };
}

/**
 * @param {{ token: string, allowedChatIds: number[], log?: any,
 *           getRanking: () => any, getStatus: () => {run:any, lastComplete:any}, runNow: () => Promise<any>,
 *           settings: () => Record<string, any>, positionUsd: number, now?: () => number, botInfo?: any }} deps
 */
export function createBot(deps) {
  const bot = new Bot(deps.token, deps.botInfo ? { botInfo: deps.botInfo } : undefined);
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  let lastManualRun = 0;
  const reply = (ctx, text) =>
    ctx.reply(text, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });

  bot.use(whitelist(deps.allowedChatIds, deps.log));

  bot.command('start', async (ctx) => {
    const { run } = deps.getStatus();
    await reply(ctx, `${HELP}\n\nПоследний цикл: ${run ? `#${run.id} ${run.status}` : 'ещё не было'}.`);
  });

  bot.command('top', async (ctx) => {
    const n = parseInt(String(ctx.match ?? '').trim(), 10);
    await reply(
      ctx,
      formatTop(deps.getRanking(), {
        n: Number.isFinite(n) ? n : 10,
        minGrade: deps.settings().min_pharos_grade,
        positionUsd: deps.positionUsd,
        now: now(),
      }),
    );
  });

  bot.command('status', async (ctx) => {
    const { run, lastComplete } = deps.getStatus();
    await reply(ctx, formatStatus(run, lastComplete, now()));
  });

  bot.command('run', async (ctx) => {
    if (now() - lastManualRun < RUN_COOLDOWN_SEC) {
      await reply(ctx, `Внеочередной цикл можно запускать не чаще раза в 10 мин.`);
      return;
    }
    lastManualRun = now();
    await reply(ctx, 'Запускаю цикл сбора…');
    try {
      const r = await deps.runNow();
      await reply(
        ctx,
        r ? `Цикл #${r.runId}: ${r.status}. /top — рейтинг, /status — источники.` : 'Цикл уже идёт.',
      );
    } catch (e) {
      deps.log?.error({ err: e }, 'ручной цикл упал');
      await reply(ctx, 'Цикл завершился ошибкой, подробности в /status.');
    }
  });

  if (deps.db && deps.settingsRepo) registerUs2(bot, { ...deps, now, reply });

  bot.catch((err) => deps.log?.error({ err: err.error }, 'ошибка бота'));
  return bot;
}
