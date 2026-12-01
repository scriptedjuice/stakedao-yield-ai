// @ts-check
// Ссылка на страницу подписи. Решение 2026-12-01: страница открывается в обычном браузере с кошельком-расширением
// (Rabby/MetaMask), не как Telegram Mini App — поэтому вместо проверки initData Telegram доступ даёт случайный токен
// из ссылки. В БД хранится только SHA-256 токена; ссылка живёт, пока живо предложение (expires_at).
// Токен лишь показывает предложение и строит транзакцию: подписать её может только владелец кошелька.
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/** @returns {{ token:string, hash:string }} */
export function mintToken() {
  const token = randomBytes(24).toString('base64url');
  return { token, hash: sha256(token) };
}

/** @param {string|undefined|null} token @param {string|undefined|null} hash */
export function tokenMatches(token, hash) {
  if (!token || !hash) return false;
  const a = Buffer.from(sha256(token), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Выпустить ссылку для предложения (старая перестаёт действовать).
 * @param {any} db @param {number} proposalId @param {string} baseUrl
 */
export function issueLink(db, proposalId, baseUrl, _now = Math.floor(Date.now() / 1000)) {
  const { token, hash } = mintToken();
  db.prepare('UPDATE proposals SET token_hash = ? WHERE id = ?').run(hash, proposalId);
  const u = new URL('/app', baseUrl);
  u.searchParams.set('p', String(proposalId));
  u.searchParams.set('t', token);
  return u.toString();
}
