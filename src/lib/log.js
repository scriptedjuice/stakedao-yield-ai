// @ts-check
import pino from 'pino';

// Секреты никогда не попадают в логи (конституция, «Безопасность»).
const REDACT = [
  '*.TELEGRAM_BOT_TOKEN',
  '*.ENSO_API_KEY',
  '*.OPENROUTER_API_KEY',
  '*.LINK_SECRET',
  '*.WALLETCONNECT_PROJECT_ID',
  '*.ETH_RPC_URL',
  '*.authorization',
  '*.Authorization',
  'headers.authorization',
  'token',
  '*.token',
];

export function createLogger(opts = {}) {
  return pino({
    level: process.env.LOG_LEVEL || 'info',
    redact: { paths: REDACT, censor: '[redacted]' },
    ...opts,
  });
}

/** Убирает секреты из строки (URL с ключом в query, Bearer). */
export function scrub(s) {
  return String(s)
    .replace(/(apikey|api_key|key|token)=([^&\s]+)/gi, '$1=[redacted]')
    .replace(/Bearer\s+[\w.-]+/gi, 'Bearer [redacted]')
    .replace(/bot\d+:[\w-]+/g, 'bot[redacted]');
}
