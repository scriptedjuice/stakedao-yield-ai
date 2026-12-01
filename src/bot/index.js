// @ts-check
// Telegram-бот (grammY). Отвечает только чатам-владельцам (src/bot/owners.js): привязка одноразовой ссылкой
// t.me/<bot>?start=<код> или заранее через TELEGRAM_ALLOWED_CHAT_IDS. Остальным — молчание и запись в лог
// (contracts/telegram-bot.md). Команды: /start, /top [n], /status, /run (US1); /wallet, /positions, /proposals,
// /settings, /set, /pause, /resume, /invite и кнопки предложений (US2).
import { Bot } from 'grammy';
import { formatTop, formatStatus, HELP, bestNow } from './format.js';
import { walletsRepo } from '../db/wallets.js';
import { positionsRepo } from '../db/positions.js';
import { registerUs2 } from './commands.js';

const RUN_COOLDOWN_SEC = 600;

/**
 * Middleware белого списка (вынесен для тестов). Пропускает владельцев и попытку привязки «/start <код>».
 * @param {{ isAllowed:(id:number)=>boolean, redeem:(code:string, id:number)=>boolean }} owners @param {any} [log]
 */
export function whitelist(owners, log) {
  return async (ctx, next) => {
    const id = ctx.chat?.id;
    if (id !== undefined && owners.isAllowed(id)) return next();
    const m = /^\/start(?:@\w+)?\s+(\S+)$/.exec(ctx.message?.text ?? '');
    if (m && id !== undefined && ctx.chat?.type === 'private' && owners.redeem(m[1], id)) {
      log?.info({ chatId: id }, 'чат привязан к боту');
      await ctx.reply(`✅ Чат привязан к боту. Теперь только вы получаете отчёты и предложения.\n\n${HELP}`, {
        parse_mode: 'HTML',
      });
      return;
    }
    log?.warn({ chatId: id }, 'сообщение от неразрешённого чата проигнорировано');
  };
}

/** Совместимость: фиксированный список chat id как владельцы. */
const staticOwners = (ids) => ({
  isAllowed: (id) => ids.includes(id),
  redeem: () => false,
  invite: () => null,
  link: () => null,
});

/**
 * @param {{ token: string, owners?: any, allowedChatIds?: number[], log?: any,
 *           getRanking: () => any, getStatus: () => {run:any, lastComplete:any}, runNow: () => Promise<any>,
 *           settings: () => Record<string, any>, positionUsd: number, now?: () => number, botInfo?: any,
 *           db?: any, settingsRepo?: any }} deps
 */
export function createBot(deps) {
  const bot = new Bot(deps.token, deps.botInfo ? { botInfo: deps.botInfo } : undefined);
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  let lastManualRun = 0;
  const reply = (ctx, text) =>
    ctx.reply(text, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  const owners = deps.owners ?? staticOwners(deps.allowedChatIds ?? []);

  bot.use(whitelist(owners, deps.log));

  bot.command('invite', async (ctx) => {
    const code = owners.invite();
    if (!code) return reply(ctx, 'Приглашения недоступны: список чатов задан в TELEGRAM_ALLOWED_CHAT_IDS.');
    const link = owners.link(bot.botInfo.username, code);
    await reply(
      ctx,
      `Одноразовая ссылка для ещё одного чата (действует до перезапуска приложения):\n${link}`,
    );
  });

  bot.command('start', async (ctx) => {
    const { run } = deps.getStatus();
    await reply(ctx, `${HELP}\n\nПоследний цикл: ${run ? `#${run.id} ${run.status}` : 'ещё не было'}.`);
  });

  /** Позиции этого чата (последнее сканирование). */
  const myPositions = (chatId) => {
    if (!deps.db) return [];
    const wallets = walletsRepo(deps.db)
      .active()
      .filter((w) => w.chat_id === chatId)
      .map((w) => w.address);
    return positionsRepo(deps.db).latestFor(wallets);
  };
  const best = (chatId, view) => bestNow({ view, positions: myPositions(chatId), settings: deps.settings() });

  bot.command('top', async (ctx) => {
    const n = parseInt(String(ctx.match ?? '').trim(), 10);
    const view = deps.getRanking();
    await reply(
      ctx,
      formatTop(view, {
        n: Number.isFinite(n) ? n : 10,
        minGrade: deps.settings().min_pharos_grade,
        positionUsd: deps.positionUsd,
        now: now(),
        held: new Set(myPositions(ctx.chat.id).map((p) => p.vault_name)),
        best: best(ctx.chat.id, view),
        horizonDays: deps.settings().horizon_days,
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
        r
          ? [
              `Цикл #${r.runId}: ${r.status}.`,
              r.status === 'complete' ? best(ctx.chat.id, deps.getRanking()) : '',
              r.proposals ? `Новых предложений: ${r.proposals.sent.length}.` : '',
              '/top — рейтинг, /positions — позиции, /status — источники.',
            ]
              .filter(Boolean)
              .join('\n')
          : 'Цикл уже идёт.',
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
