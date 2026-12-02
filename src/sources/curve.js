// @ts-check
// Curve API: гейджи (веса текущей и следующей эпохи, эмиссия, working supply) и резервный список пулов,
// если llama.box cache.json не ответил (research R2).
import { z } from 'zod';
import { normalizePool, indexPools } from './llamabox.js';

export const GAUGES_URL = 'https://api.curve.finance/v1/getAllGauges';
export const POOLS_URL = 'https://api.curve.finance/v1/getPools/all/ethereum';
export const BASE_APYS_URL = 'https://api.curve.finance/v1/getBaseApys/ethereum';

const lc = (s) => String(s ?? '').toLowerCase();
const n = (x) => {
  const v = Number(x);
  return Number.isFinite(v) ? v : 0;
};

const gaugeSchema = z
  .object({
    gauge: z.string(),
    blockchainId: z.string().optional(),
    swap: z.string().nullable().optional(),
    swap_token: z.string().nullable().optional(),
    is_killed: z.boolean().nullable().optional(),
    lpTokenPrice: z.number().nullable().optional(),
    gauge_data: z
      .object({ working_supply: z.union([z.string(), z.number()]).nullable().optional() })
      .passthrough()
      .optional(),
    gauge_controller: z
      .object({
        gauge_relative_weight: z.union([z.string(), z.number()]).nullable().optional(),
        gauge_future_relative_weight: z.union([z.string(), z.number()]).nullable().optional(),
        inflation_rate: z.union([z.string(), z.number()]).nullable().optional(),
      })
      .passthrough()
      .optional(),
    gaugeCrvApy: z.array(z.number().nullable()).nullable().optional(),
    gaugeFutureCrvApy: z.array(z.number().nullable()).nullable().optional(),
  })
  .passthrough();

/** @returns {Map<string, {gauge:string, pool:string|null, lpToken:string|null, weightNow:number, weightNext:number, inflationRate:number, workingSupply:number, lpPrice:number, isKilled:boolean, crvApy:number[], futureCrvApy:number[]}>} */
export function parseGauges(raw) {
  const d = z.object({ data: z.record(z.string(), z.any()) }).parse(raw);
  const m = new Map();
  for (const v of Object.values(d.data)) {
    const p = gaugeSchema.safeParse(v);
    if (!p.success) continue;
    const g = p.data;
    if (g.blockchainId && g.blockchainId !== 'ethereum') continue;
    const gc = g.gauge_controller || {};
    m.set(lc(g.gauge), {
      gauge: lc(g.gauge),
      pool: g.swap ? lc(g.swap) : null,
      lpToken: g.swap_token ? lc(g.swap_token) : null,
      weightNow: n(gc.gauge_relative_weight) / 1e18,
      weightNext: n(gc.gauge_future_relative_weight) / 1e18,
      inflationRate: n(gc.inflation_rate) / 1e18,
      workingSupply: n(g.gauge_data?.working_supply) / 1e18,
      lpPrice: n(g.lpTokenPrice),
      isKilled: !!g.is_killed,
      crvApy: (g.gaugeCrvApy || [0, 0]).map((x) => n(x) / 100),
      futureCrvApy: (g.gaugeFutureCrvApy || [0, 0]).map((x) => n(x) / 100),
    });
  }
  if (m.size === 0) throw new Error('Curve getAllGauges: нет гейджей Ethereum');
  return m;
}

/** @param {import('../lib/http.js').Http} http */
export async function fetchGauges(http) {
  const r = await http.json(GAUGES_URL, { source: 'curve_gauges', timeoutMs: 90_000 });
  return { ...r, data: parseGauges(r.data) };
}

/**
 * Пулы Curve с наградами гейджей (getPools): для списка «есть на Curve, нет волта StakeDao».
 * CRV — без буста (gaugeCrvApy[0]): вход напрямую через Curve, без veCRV. APR в ответе — в процентах.
 * @returns {{ address:string, name:string, gauge:string, tvl:number, coins:{address:string, symbol:string, price:number|null}[],
 *             crvApy:number, rewards:{symbol:string, token:string, apy:number}[] }[]}
 */
export function parseCurvePoolRewards(raw) {
  const pools = z.object({ data: z.object({ poolData: z.array(z.any()) }) }).parse(raw).data.poolData;
  const out = [];
  const seen = new Set();
  for (const p of pools) {
    if (!p?.address || !p.gaugeAddress || /^0x0{40}$/i.test(p.gaugeAddress) || p.isBroken) continue;
    // один пул бывает в нескольких реестрах (main + factory) — берём первую запись
    if (seen.has(lc(p.address))) continue;
    seen.add(lc(p.address));
    out.push({
      address: lc(p.address),
      name: String(p.name ?? '').replace(/^Curve\.fi /, ''),
      gauge: lc(p.gaugeAddress),
      tvl: n(p.usdTotal),
      coins: (p.coins ?? [])
        .filter((c) => c?.address && !/^0x0{40}$/i.test(c.address))
        .map((c) => ({
          address: lc(c.address),
          symbol: String(c.symbol ?? ''),
          price: Number.isFinite(Number(c.usdPrice)) ? Number(c.usdPrice) : null,
        })),
      crvApy: n(p.gaugeCrvApy?.[0]) / 100,
      rewards: (p.gaugeRewards ?? [])
        .map((r) => ({ symbol: String(r.symbol ?? ''), token: lc(r.tokenAddress), apy: n(r.apy) / 100 }))
        .filter((r) => r.apy > 0),
    });
  }
  return out;
}

/** @param {import('../lib/http.js').Http} http */
export async function fetchCurvePoolRewards(http) {
  const r = await http.json(POOLS_URL, { source: 'curve_pools_rewards', timeoutMs: 90_000 });
  return { ...r, data: parseCurvePoolRewards(r.data) };
}

/** Резерв: getPools + getBaseApys → те же индексы, что parseCache (без volume и Merkl). */
export function parseFallbackPools(poolsRaw, baseRaw) {
  const pools = z.object({ data: z.object({ poolData: z.array(z.any()) }) }).parse(poolsRaw).data.poolData;
  const base = new Map(
    (baseRaw?.data?.baseApys || []).map((b) => [
      lc(b.address),
      { weekly: n(b.latestWeeklyApyPcent), daily: n(b.latestDailyApyPcent) },
    ]),
  );
  const list = pools.map((p) => {
    const b = base.get(lc(p.address)) || { weekly: 0, daily: 0 };
    return normalizePool({
      address: p.address,
      tvl: p.usdTotal,
      gaugeAddress: p.gaugeAddress,
      lpTokenAddress: p.lpTokenAddress,
      coinsAddresses: p.coinsAddresses,
      coinsDetailed: p.coins,
      amplificationCoefficient: p.amplificationCoefficient,
      weeklyApy: b.weekly,
      dailyApy: b.daily,
    });
  });
  return { ...indexPools(list), updated: null };
}

/** @param {import('../lib/http.js').Http} http */
export async function fetchFallbackPools(http) {
  const [pools, base] = await Promise.all([
    http.json(POOLS_URL, { source: 'curve_pools', timeoutMs: 90_000 }),
    http.json(BASE_APYS_URL, { source: 'curve_base_apys', timeoutMs: 90_000 }),
  ]);
  return {
    data: parseFallbackPools(pools.data, base.data),
    source: 'curve_pools',
    fetched_at: pools.fetched_at,
    status: 'ok',
  };
}
