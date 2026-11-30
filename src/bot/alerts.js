// @ts-check
// Отправка предложений и служебных уведомлений: предложение (contracts/telegram-bot.md), срочные риски позиции,
// деградация источников — не чаще раза в 6 ч (FR-023).
import { formatProposal } from './format.js';

const DEGRADED_EVERY_SEC = 6 * 3600;

/**
 * @param {{ api: { sendMessage: (chatId:number, text:string, opts?:any) => Promise<any> }, settingsRepo: any,
 *           allowedChatIds: number[] | (() => number[]), executeUrl?: (p:any) => string|null, now?: () => number, log?: any }} d
 */
export function createNotifier(d) {
  const now = d.now ?? (() => Math.floor(Date.now() / 1000));
  const chats = () => (typeof d.allowedChatIds === 'function' ? d.allowedChatIds() : d.allowedChatIds);
  const send = (chatId, text, extra = {}) =>
    d.api.sendMessage(chatId, text, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...extra,
    });

  return {
    /** Предложение в чат владельца кошелька. */
    async notify(p, ctx) {
      const { text, keyboard } = formatProposal(p, { ...ctx, executeUrl: d.executeUrl?.(p) ?? null });
      await send(ctx.chatId, text, { reply_markup: keyboard });
    },
    /** Срочные уведомления (риск позиции, блокировка ресерчем) — приходят и в паузе. */
    async alert({ chatId, text }) {
      const to = chatId ?? chats()[0];
      if (to !== undefined) await send(to, text);
    },
    /** Деградация: обязательный источник недоступен — не чаще раза в 6 ч. @returns {Promise<boolean>} отправлено ли */
    async degraded(cycle) {
      const last = d.settingsRepo.getInternal('last_degraded_alert') ?? 0;
      if (now() - last < DEGRADED_EVERY_SEC) return false;
      d.settingsRepo.setInternal('last_degraded_alert', now());
      const names = (cycle.missingRequired ?? []).join(', ');
      for (const chatId of chats())
        await send(
          chatId,
          `❌ Нет данных обязательных источников: ${names}. Предложения не формируются до восстановления. /status`,
        );
      return true;
    },
    isPaused: () => (d.settingsRepo.all().notifications_paused_until ?? 0) > now(),
  };
}
