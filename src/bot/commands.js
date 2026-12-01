// @ts-check
// Команды и кнопки US2 (contracts/telegram-bot.md).
import { walletsRepo } from '../db/wallets.js';
import { positionsRepo } from '../db/positions.js';
import { proposalsRepo, TransitionError } from '../db/proposals.js';
import { quotesRepo } from '../db/quotes.js';
import { SettingsError } from '../db/settings.js';
import { parseUserAddress, short } from '../lib/addresses.js';
import {
  formatProposals,
  formatPositions,
  formatSettings,
  formatProposalDetails,
  proposalsKeyboard,
  formatRefresh,
} from './format.js';

/**
 * @param {import('grammy').Bot} bot
 * @param {{ db:any, settingsRepo:any, now:()=>number, reply:(ctx:any, text:string)=>Promise<any>, log?:any,
 *           refreshProposal?:(id:number)=>Promise<any> }} d
 */
export function registerUs2(bot, d) {
  const wallets = walletsRepo(d.db);
  const proposals = proposalsRepo(d.db);
  const myWallets = (chatId) =>
    wallets
      .active()
      .filter((w) => w.chat_id === chatId)
      .map((w) => w.address);

  bot.command('wallet', async (ctx) => {
    const [sub, addr, ...label] = String(ctx.match ?? '')
      .trim()
      .split(/\s+/);
    if (sub === 'add') {
      const a = parseUserAddress(addr);
      if (!a)
        return d.reply(
          ctx,
          'Некорректный адрес (нужен 0x… из 40 hex, со смешанным регистром — корректный checksum).',
        );
      wallets.add(a, ctx.chat.id, label.join(' ') || null, d.now());
      return d.reply(
        ctx,
        `Добавлен <code>${short(a)}</code> (только чтение). Позиции появятся после следующего цикла (/run).`,
      );
    }
    if (sub === 'rm') {
      const a = parseUserAddress(addr);
      if (!a || !wallets.remove(a)) return d.reply(ctx, 'Адрес не найден среди отслеживаемых.');
      return d.reply(ctx, `Удалён <code>${short(a)}</code>.`);
    }
    if (sub === 'list' || !sub) {
      const list = wallets.active().filter((w) => w.chat_id === ctx.chat.id);
      if (!list.length) return d.reply(ctx, 'Адресов нет. /wallet add 0x… [метка]');
      return d.reply(
        ctx,
        [
          '<b>Адреса</b>',
          ...list.map((w) => `• <code>${short(w.address)}</code>${w.label ? ` — ${w.label}` : ''}`),
        ].join('\n'),
      );
    }
    return d.reply(ctx, 'Использование: /wallet add 0x… [метка] | /wallet rm 0x… | /wallet list');
  });

  bot.command('positions', async (ctx) => {
    const repo = positionsRepo(d.db);
    const mine = myWallets(ctx.chat.id);
    return d.reply(
      ctx,
      formatPositions(repo.latestFor(mine), new Map(), {
        scannedAt: repo.lastScan()?.at ?? null,
        now: d.now(),
        hasWallets: mine.length > 0,
      }),
    );
  });

  /** Список предложений с кнопками пересчёта и обновления (актуальная информация по запросу). */
  const sendProposals = async (ctx) => {
    const mine = myWallets(ctx.chat.id);
    const list = mine.length ? proposals.recent(10, mine) : [];
    return ctx.reply(formatProposals(list), {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: proposalsKeyboard(list),
    });
  };
  bot.command('proposals', sendProposals);

  bot.callbackQuery('proposals:list', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'Обновляю…' });
    return sendProposals(ctx);
  });

  // свежая котировка Enso, газ и баланс позиции; правило пересчитывается (src/pipeline/refresh.js)
  const refreshing = new Set();
  bot.callbackQuery(/^refresh:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    if (!d.refreshProposal) return ctx.answerCallbackQuery({ text: 'Пересчёт недоступен' });
    if (refreshing.has(id)) return ctx.answerCallbackQuery({ text: 'Уже пересчитываю…' });
    const p = proposals.get(id);
    if (!p || !myWallets(ctx.chat.id).length)
      return ctx.answerCallbackQuery({ text: 'Предложение не найдено' });
    refreshing.add(id);
    await ctx.answerCallbackQuery({ text: 'Запрашиваю свежую котировку…' });
    try {
      const r = await d.refreshProposal(id);
      return d.reply(ctx, formatRefresh(r, d.now()));
    } catch (e) {
      d.log?.error({ err: e }, 'пересчёт предложения не удался');
      return d.reply(
        ctx,
        `🔄 Пересчёт #${id}: источник недоступен (${String(e?.message ?? e).slice(0, 120)}). Попробуйте позже.`,
      );
    } finally {
      refreshing.delete(id);
    }
  });

  bot.command('settings', async (ctx) => d.reply(ctx, formatSettings(d.settingsRepo.all())));

  bot.command('set', async (ctx) => {
    const [key, value] = String(ctx.match ?? '')
      .trim()
      .split(/\s+/);
    if (!key || value === undefined) return d.reply(ctx, 'Использование: /set ключ значение (см. /settings)');
    if (key === 'notifications_paused_until') return d.reply(ctx, 'Для паузы используйте /pause часы.');
    try {
      const v = d.settingsRepo.set(key, value);
      return d.reply(ctx, `${key} = ${v}`);
    } catch (e) {
      if (e instanceof SettingsError) return d.reply(ctx, e.message);
      throw e;
    }
  });

  bot.command('pause', async (ctx) => {
    const h = Number(String(ctx.match ?? '').trim());
    if (!Number.isFinite(h) || h <= 0 || h > 24 * 30)
      return d.reply(ctx, 'Использование: /pause часы (до 720)');
    d.settingsRepo.set('notifications_paused_until', d.now() + Math.round(h * 3600));
    return d.reply(
      ctx,
      `Предложения на паузе ${h} ч. Срочные предупреждения о рисках позиции приходят и в паузе. /resume — снять.`,
    );
  });

  bot.command('resume', async (ctx) => {
    d.settingsRepo.set('notifications_paused_until', 0);
    return d.reply(ctx, 'Уведомления возобновлены.');
  });

  bot.callbackQuery(/^reject:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    try {
      proposals.transition(id, 'rejected', d.now());
      await ctx.answerCallbackQuery({ text: 'Отклонено' });
      await d.reply(ctx, `Предложение #${id} отклонено.`);
    } catch (e) {
      if (!(e instanceof TransitionError)) throw e;
      await ctx.answerCallbackQuery({ text: 'Уже неактуально' });
    }
  });

  bot.callbackQuery(/^details:(\d+)$/, async (ctx) => {
    const p = proposals.get(Number(ctx.match[1]));
    await ctx.answerCallbackQuery();
    if (!p) return d.reply(ctx, 'Предложение не найдено.');
    return d.reply(ctx, formatProposalDetails(p, p.quote_id ? quotesRepo(d.db).get(p.quote_id) : null));
  });
}
