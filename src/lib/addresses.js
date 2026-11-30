// @ts-check
import { isAddress, getAddress } from 'viem';

/** Адрес в lowercase hex (формат хранения). Невалидный → null. */
export function normAddr(a) {
  if (typeof a !== 'string') return null;
  const s = a.trim();
  return isAddress(s, { strict: false }) ? s.toLowerCase() : null;
}

/** Строгая проверка ввода пользователя: смешанный регистр должен быть корректным checksum. */
export function parseUserAddress(a) {
  const s = String(a ?? '').trim();
  if (!isAddress(s, { strict: true })) return null;
  return s.toLowerCase();
}

export const checksum = (a) => getAddress(a);
export const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
export const ZERO = '0x0000000000000000000000000000000000000000';
export const isZero = (a) => !a || /^0x0{40}$/i.test(a);
