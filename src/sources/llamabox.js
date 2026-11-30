// @ts-check
// llama.box: CurveDEX (https://llama.box/curvedex/?_v=0.60) — один из источников истины по пулам Curve,
// и ratings cache — сопоставление адрес токена → pharos.id (оценки оттуда не берём: отстают от Pharos).
import { z } from 'zod';

export const LB = 'https://llama.box';
export const RATINGS_URL = `${LB}/ratings/data/cache.json`;

const lc = (s) => String(s ?? '').toLowerCase();

// Схема проверяет только верхний уровень: в живых данных встречаются записи с chain/address/pharos = null и pharos без id
// (2026-11-30). Битая запись пропускается, а не роняет весь источник.
const ratingsSchema = z.object({ tokens: z.record(z.string(), z.unknown()) });
const tokenSchema = z.object({
  address: z.string().nullish(),
  chain: z.literal('ethereum'),
  pharos: z.object({ id: z.string().min(1) }).passthrough(),
});

/** @returns {Map<string, string>} адрес (lowercase, Ethereum) → pharos id */
export function parseRatingsMap(raw) {
  const { tokens } = ratingsSchema.parse(raw);
  const m = new Map();
  for (const [key, t] of Object.entries(tokens)) {
    const p = tokenSchema.safeParse(t);
    if (!p.success) continue;
    const addr = lc(p.data.address && /^0x[0-9a-fA-F]{40}$/.test(p.data.address) ? p.data.address : key);
    m.set(addr, p.data.pharos.id);
  }
  if (m.size === 0) throw new Error('ratings: нет ни одного токена Ethereum с оценкой Pharos');
  return m;
}

/** @param {import('../lib/http.js').Http} http */
export async function fetchRatingsMap(http) {
  const r = await http.json(RATINGS_URL, { source: 'ratings_map', timeoutMs: 120_000 });
  return { ...r, data: parseRatingsMap(r.data) };
}

const isZero = (a) => /^0x0{40}$/i.test(a || '');
const n = (x) => {
  const v = Number(x);
  return Number.isFinite(v) ? v : 0;
};

// ── stakedao.json: нетто-APY StakeDao по гейджу (в процентах → доли) ────────────────────────────────
const sdSchema = z.object({
  updated_ts: z.number().optional(),
  vaults: z.array(
    z
      .object({
        gauge: z.string(),
        vault: z.string().optional(),
        total: z.number(),
        crv: z.number(),
        tradingFees: z.number(),
        extras: z.number(),
        boost: z.number().nullable().optional(),
      })
      .passthrough(),
  ),
});

export function parseStakedaoJson(raw) {
  const d = sdSchema.parse(raw);
  const m = new Map();
  for (const v of d.vaults) {
    m.set(lc(v.gauge), {
      vault: lc(v.vault),
      total: v.total / 100,
      crv: v.crv / 100,
      fees: v.tradingFees / 100,
      extras: v.extras / 100,
      boost: v.boost ?? 1,
    });
  }
  return m;
}

// ── cache.json: пулы Curve (APY в процентах) ───────────────────────────────────────────────────────
const poolSchema = z
  .object({
    address: z.string(),
    name: z.string().optional(),
    type: z.string().nullable().optional(),
    tvl: z.number().nullable().optional(),
    volumeUSD: z.number().nullable().optional(),
    weeklyApy: z.number().nullable().optional(),
    dailyApy: z.number().nullable().optional(),
    merklApr: z.number().nullable().optional(),
    gaugeAddress: z.string().nullable().optional(),
    lpTokenAddress: z.string().nullable().optional(),
    coinsAddresses: z.array(z.string()).optional(),
    coinsDetailed: z
      .array(
        z
          .object({
            address: z.string(),
            symbol: z.string().optional(),
            usdPrice: z.number().nullable().optional(),
          })
          .passthrough(),
      )
      .optional(),
    amplificationCoefficient: z.union([z.string(), z.number()]).nullable().optional(),
  })
  .passthrough();

/** Пул → общий вид (используется и резервом Curve API). */
export function normalizePool(p) {
  const coins = (p.coinsDetailed || [])
    .filter((c) => !isZero(c.address))
    .map((c) => ({ address: lc(c.address), symbol: c.symbol ?? '', price: c.usdPrice ?? null }));
  return {
    address: lc(p.address),
    gauge: p.gaugeAddress ? lc(p.gaugeAddress) : null,
    lpToken: lc(p.lpTokenAddress || p.address),
    tvl: n(p.tvl),
    volumeUsd: n(p.volumeUSD),
    weeklyApy: n(p.weeklyApy),
    dailyApy: n(p.dailyApy),
    merklApr: n(p.merklApr),
    amp: n(p.amplificationCoefficient),
    coins,
    coinAddresses: (p.coinsAddresses || coins.map((c) => c.address)).map(lc).filter((a) => !isZero(a)),
  };
}

/** Индексы пулов: по гейджу, по LP-токену; lpCoins — LP базового пула → адреса его монет (оценка метапулов). */
export function indexPools(pools) {
  const byGauge = new Map();
  const byLp = new Map();
  const lpCoins = new Map();
  for (const p of pools) {
    if (p.gauge && !isZero(p.gauge)) byGauge.set(p.gauge, p);
    byLp.set(p.lpToken, p);
    lpCoins.set(p.lpToken, p.coinAddresses);
  }
  return { byGauge, byLp, lpCoins };
}

export function parseCache(raw) {
  const list = Array.isArray(raw) ? raw : raw?.pools;
  const pools = z.array(poolSchema).parse(list).map(normalizePool);
  return { ...indexPools(pools), updated: Array.isArray(raw) ? null : (raw.updated ?? null) };
}

// ── incentive_runway / new_incentives / depeg / tvl_history ────────────────────────────────────────
const runwaySchema = z.object({
  gauges: z.record(
    z.string(),
    z
      .object({
        weeks: z.number(),
        end_ts: z.number().nullable().optional(),
        sources: z.array(z.string()).optional(),
      })
      .passthrough(),
  ),
});
export function parseRunway(raw) {
  const { gauges } = runwaySchema.parse(raw);
  return new Map(
    Object.entries(gauges).map(([g, v]) => [
      lc(g),
      { weeks: v.weeks, endTs: v.end_ts ?? null, sources: v.sources ?? [] },
    ]),
  );
}

export function parseNewIncentives(raw) {
  const { gauges } = z.object({ gauges: z.record(z.string(), z.string()) }).parse(raw);
  return new Map(
    Object.entries(gauges)
      .filter(([, v]) => v === 'this' || v === 'last')
      .map(([g, v]) => [lc(g), v]),
  );
}

export function parseDepeg(raw) {
  const d = z
    .object({
      band: z.number(),
      coins: z.record(
        z.string(),
        z.object({ price: z.number(), symbol: z.string().optional() }).passthrough(),
      ),
    })
    .parse(raw);
  return {
    band: d.band,
    coins: new Map(Object.entries(d.coins).map(([a, v]) => [lc(a), { price: v.price, symbol: v.symbol }])),
  };
}

export function parseTvlHistory(raw) {
  const d = z
    .object({ days: z.array(z.string()), pools: z.record(z.string(), z.array(z.number().nullable())) })
    .parse(raw);
  return new Map(
    Object.entries(d.pools).map(([a, s]) => [lc(a), s.map((x) => (x === null ? null : Number(x)))]),
  );
}

/** Прирост TVL за ~2 недели (как llama.box: база — день не моложе 12 дней, цель 14). Нет 13 точек → null. */
export function tvlGrowth14d(history) {
  const h = (history || []).filter((x) => x !== null && x !== undefined);
  if (h.length < 13) return null;
  const base = h.length >= 15 ? h[h.length - 15] : h[0];
  return base > 0 ? h[h.length - 1] / base - 1 : null;
}

// ── загрузчики ──────────────────────────────────────────────────────────────────────────────────────
const CURVEDEX = `${LB}/curvedex`;
const LOADERS = {
  llamabox_stakedao: ['stakedao.json', parseStakedaoJson, 60_000],
  llamabox_cache: ['cache.json', parseCache, 150_000],
  llamabox_runway: ['incentive_runway.json', parseRunway, 60_000],
  llamabox_new_incentives: ['new_incentives.json', parseNewIncentives, 60_000],
  llamabox_tvl_history: ['tvl_history.json', parseTvlHistory, 60_000],
  llamabox_depeg: ['depeg.json', parseDepeg, 60_000],
};

/** @param {import('../lib/http.js').Http} http @param {keyof typeof LOADERS} name */
export async function fetchLlamabox(http, name) {
  const [file, parse, timeoutMs] = LOADERS[name];
  const r = await http.json(`${CURVEDEX}/${file}`, { source: name, timeoutMs });
  return { ...r, data: parse(r.data) };
}
