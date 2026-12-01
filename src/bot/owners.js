// @ts-check
// Владельцы бота: чаты, которым бот отвечает. Привязка одноразовой ссылкой t.me/<bot>?start=<код>:
// пока владельца нет, приложение печатает ссылку в лог; первый открывший её чат становится владельцем, код сгорает.
// TELEGRAM_ALLOWED_CHAT_IDS (необязательно) — заранее разрешённые чаты. Список хранится в БД (переживает перезапуск).
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';

const KEY = 'owners';
const newCode = () => randomBytes(18).toString('base64url'); // 24 символа
const hash = (s) => createHash('sha256').update(s).digest();

/** @param {{ settingsRepo: any, envIds?: number[] }} d */
export function createOwners({ settingsRepo, envIds = [] }) {
  const load = () => new Set([...(settingsRepo.getInternal(KEY) ?? []), ...envIds]);
  let pending = new Map(); // хеш кода → назначение ('owner' | 'invite')
  let currentPairing = null;

  const issue = (purpose) => {
    const code = newCode();
    pending.set(hash(code).toString('hex'), purpose);
    return code;
  };

  const api = {
    hasOwner: () => load().size > 0,
    isAllowed: (chatId) => chatId !== undefined && load().has(chatId),
    ids: () => [...load()],
    /** Код первичной привязки (один на процесс), если владельца ещё нет. */
    pairingCode() {
      if (api.hasOwner()) return null;
      if (!currentPairing) currentPairing = issue('owner');
      return currentPairing;
    },
    /** Приглашение ещё одного чата (вызывает владелец). */
    invite: () => issue('invite'),
    link: (botUsername, code = api.pairingCode()) =>
      code ? `https://t.me/${botUsername}?start=${code}` : null,
    /** Пробует код; при успехе добавляет чат и сжигает код. */
    redeem(code, chatId) {
      if (!code || typeof code !== 'string' || code.length > 128) return false;
      const h = hash(code);
      for (const [k, purpose] of pending) {
        const kb = Buffer.from(k, 'hex');
        if (kb.length === h.length && timingSafeEqual(kb, h)) {
          pending.delete(k);
          if (purpose === 'owner') currentPairing = null;
          const stored = new Set(settingsRepo.getInternal(KEY) ?? []);
          stored.add(chatId);
          settingsRepo.setInternal(KEY, [...stored]);
          return true;
        }
      }
      return false;
    },
  };
  return api;
}

/** @typedef {ReturnType<typeof createOwners>} Owners */
