// @ts-check
// Сбор истории пополнений наград гейджей (Blockscout) для стейбл-волтов с наградой «… APR - Curve gauge».
// Кэш на 12 ч в БД, не больше MAX_PER_CYCLE запросов за цикл, ошибки не роняют цикл (необязательный источник).
import { fetchGaugeDeposits } from '../sources/blockscout.js';
import { analyzeRecurring } from '../domain/recurring.js';

const TTL_SEC = 12 * 3600;
const MAX_PER_CYCLE = 25;

const isGaugeReward = (label) => /curve gauge/i.test(label);
const symbolOf = (label) => String(label).split(' APR')[0].trim();
const stableish = (v) =>
  (v.tokensFilter ?? []).includes('usd') ||
  v.coins.every((c) => !c.price || (c.price >= 0.9 && c.price <= 1.5));

/**
 * @param {{ db:any, http:any, strategies:any[], now:number, log?:any, sleep?:(ms:number)=>Promise<void> }} p
 * @returns {Promise<Map<string, Map<string, ReturnType<typeof analyzeRecurring>>>>} гейдж → символ → анализ
 */
export async function collectRecurring({
  db,
  http,
  strategies,
  now,
  log,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  const get = db.prepare('SELECT value FROM settings WHERE key = ?');
  const put = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  const out = new Map();
  let fetched = 0;
  for (const v of strategies) {
    if (!v.gauge || !stableish(v)) continue;
    for (const e of v.apr.extrasDetail ?? []) {
      if (!isGaugeReward(e.label)) continue;
      const sym = symbolOf(e.label);
      const token = (v.rewardsDetail ?? []).find((r) => r.symbol === sym)?.address;
      if (!token) continue;
      const key = `_recurring:${v.gauge}:${token}`;
      const cached = get.get(key);
      let analysis = null;
      if (cached) {
        const c = JSON.parse(cached.value);
        if (now - c.at < TTL_SEC) analysis = c.analysis;
      }
      if (!analysis && fetched < MAX_PER_CYCLE) {
        try {
          fetched++;
          analysis = analyzeRecurring(await fetchGaugeDeposits(http, v.gauge, token), now);
          put.run(key, JSON.stringify({ at: now, analysis }));
          await sleep(300);
        } catch (err) {
          log?.warn(
            { gauge: v.gauge, err: String(err?.message ?? err).slice(0, 160) },
            'история награды гейджа недоступна',
          );
        }
      }
      if (analysis) {
        if (!out.has(v.gauge)) out.set(v.gauge, new Map());
        out.get(v.gauge).set(sym, analysis);
      }
    }
  }
  return out;
}
