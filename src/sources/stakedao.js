// @ts-check
// StakeDao: Curve-стратегии на Ethereum (тот же API, что у app.stakedao.org/yield). Без ключа.
// APY в ответе — в процентах; здесь переводится в доли. Разбивка: комиссии и Lending — органика,
// «CRV APR (incl. boost)» — CRV, остальное (Merkl, награды гейджа, Onlyboost extra) — временные награды.
import { z } from 'zod';

export const STAKEDAO_URL = 'https://api.stakedao.org/api/strategies/v2/curve/1.json';

const lc = (s) => String(s ?? '').toLowerCase();
const num = (x) => {
  const v = Number(Array.isArray(x) ? x[0] : x);
  return Number.isFinite(v) ? v : 0;
};

const strategySchema = z
  .object({
    name: z.string(),
    vault: z.string(),
    gaugeAddress: z.string().nullable().optional(),
    lpToken: z.object({ address: z.string(), symbol: z.string().optional() }).passthrough(),
    coins: z.array(
      z
        .object({ address: z.string(), symbol: z.string(), price: z.number().nullable().optional() })
        .passthrough(),
    ),
    underlyingCoins: z.array(z.any()).optional(),
    tvl: z.number().nullable(),
    lpPriceInUsd: z.number().nullable().optional(),
    isLending: z.boolean().optional(),
    tokensFilter: z.array(z.string()).optional(),
    apr: z
      .object({
        boost: z.number().nullable().optional(),
        current: z.object({
          total: z.number(),
          details: z.array(z.object({ label: z.string(), value: z.any() })),
        }),
      })
      .passthrough(),
  })
  .passthrough();

/** Классификация строки разбивки APR StakeDao. */
export function classifyLabel(label) {
  if (/^trading fees/i.test(label)) return 'fees';
  if (/^lending/i.test(label)) return 'lending';
  if (/^crv apr/i.test(label)) return 'crv';
  return 'extras';
}

export function parseStrategies(raw) {
  const list = z.array(strategySchema).parse(raw);
  return list.map((s) => {
    let fees = 0;
    let lending = 0;
    let crv = 0;
    const extrasDetail = [];
    for (const d of s.apr.current.details) {
      const v = num(d.value) / 100;
      const kind = classifyLabel(d.label);
      if (kind === 'fees') fees += v;
      else if (kind === 'lending') lending += v;
      else if (kind === 'crv') crv += v;
      else extrasDetail.push({ label: d.label, apr: v });
    }
    const extras = extrasDetail.reduce((a, x) => a + x.apr, 0);
    return {
      address: lc(s.vault),
      name: s.name,
      lpToken: lc(s.lpToken.address),
      gauge: s.gaugeAddress ? lc(s.gaugeAddress) : null,
      coins: s.coins.map((c) => ({ address: lc(c.address), symbol: c.symbol, price: c.price ?? null })),
      tvl: s.tvl ?? 0,
      lpPrice: s.lpPriceInUsd ?? null,
      isLending: !!s.isLending,
      tokensFilter: s.tokensFilter ?? [],
      boost: s.apr.boost ?? 1,
      // ближайший конец активной временной награды (unix) — срок, на который учитывается временная часть APY (FR-012)
      rewardsEnd: rewardsEnd(s.rewards),
      // активные награды по токенам: символ, APR (доля), конец текущего периода — для регулярных наград гейджа
      rewardsDetail: (Array.isArray(s.rewards) ? s.rewards : [])
        .filter((r) => Number(r?.apr) > 0)
        .map((r) => ({
          symbol: r.token?.symbol ?? '?',
          address: lc(r.token?.address),
          apr: Number(r.apr) / 100,
          end: Number(r.end) > 0 ? Number(r.end) : null,
        })),
      // Lending — органическая доходность займов: учитывается вместе с комиссиями
      apr: { fees: fees + lending, lending, crv, extras, extrasDetail, total: s.apr.current.total / 100 },
    };
  });
}

/** Минимальный end среди наград с apr > 0 и end > 0 (CRV с end = 0 — постоянная эмиссия). */
function rewardsEnd(rewards) {
  const ends = (Array.isArray(rewards) ? rewards : [])
    .filter((r) => Number(r?.apr) > 0 && Number(r?.end) > 0)
    .map((r) => Number(r.end));
  return ends.length ? Math.min(...ends) : null;
}

/** @param {import('../lib/http.js').Http} http */
export async function fetchStrategies(http) {
  const r = await http.json(STAKEDAO_URL, { source: 'stakedao', timeoutMs: 60_000 });
  return { ...r, data: parseStrategies(r.data) };
}

/** @typedef {ReturnType<typeof parseStrategies>[number]} SdVault */
