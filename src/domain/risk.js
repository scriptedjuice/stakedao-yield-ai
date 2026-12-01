// @ts-check
// Оценка риска волта (data-model.md RiskAssessment): худшая оценка Pharos среди монет (LP базового пула — по его
// монетам), флаги и причина исключения. Чистые функции (конституция III).
import { worstGrade, isAtLeast, gradeRank, isPartial } from './grades.js';

/**
 * @typedef {{ ratingsMap: Map<string,string>, pharos: Map<string,{grade:string}>, lpCoins: Map<string,string[]>,
 *             depeg?: { band:number, coins: Map<string,{price:number}> } | null }} RiskCtx
 */

/** «На грани»: оценка на 1–2 ступени ниже порога, остальные фильтры пройдены (показ в /top, без предложений). */
export const NEAR_MISS_STEPS = 2;

/** Стейблы других валют и золото (по символу): EURA, EURC, cEUR, CJPY, KRWQ, XSGD, PAXG… */
export const NON_USD_FIAT = /EUR|CHF|JPY|GBP|KRW|CNY|CNH|SGD|AUD|CAD|BRL|MXN|TRY|XAU|PAXG|GOLD/i;

/** Оценка монеты; LP-токен базового пула (3Crv, crv2pool) — худшая из его монет. Нет оценки → NR. */
export function coinGrade(address, ctx, seen = new Set()) {
  const id = ctx.ratingsMap.get(address);
  const g = id ? ctx.pharos.get(id)?.grade : undefined;
  if (g) return g;
  const under = ctx.lpCoins.get(address);
  if (!under || seen.has(address)) return 'NR';
  const next = new Set(seen).add(address);
  const grades = under.filter((u) => !next.has(u)).map((u) => coinGrade(u, ctx, next));
  return grades.length ? worstGrade(grades) : 'NR';
}

/** Монета — стейбл, если у неё есть оценка Pharos (рейтинг только стейблов) или это LP пула из стейблов. */
function isStableCoin(address, ctx, seen = new Set()) {
  if (ctx.ratingsMap.has(address)) return true;
  const under = ctx.lpCoins.get(address);
  if (!under?.length || seen.has(address)) return false;
  return under.every((u) => isStableCoin(u, ctx, new Set(seen).add(address)));
}

/**
 * @param {{ coins:{address:string, symbol:string, price?:number|null}[], tokensFilter?:string[], gauge?:{isKilled:boolean}|null,
 *           temporaryShare:number, tvlGrowth14d:number|null, historyLen:number|null, sdTotal:number, lbTotal:number|null,
 *           poolTvl:number, vaultTvl:number, deposit:number }} row
 * @param {RiskCtx} ctx
 * @param {{ universe:{min_tvl_usd:number}, risk:{min_pharos_grade:string, block_flags:string[], source_mismatch_pp:number,
 *           rewards_spike_share:number, tvl_drop_14d:number, new_pool_days:number} }} cfg
 * @param {{ min_pharos_grade?: string }} [settings]
 */
export function assessRisk(row, ctx, cfg, settings = {}) {
  const minGrade = settings.min_pharos_grade ?? cfg.risk.min_pharos_grade;
  const coinGrades = row.coins.map((c) => ({
    address: c.address,
    symbol: c.symbol,
    pharosId: ctx.ratingsMap.get(c.address) ?? null,
    grade: coinGrade(c.address, ctx),
  }));
  const worst = worstGrade(coinGrades.map((c) => c.grade));
  // USD-стейбл: монеты стейблы (по Pharos/LP) или StakeDao пометил пул как usd; при этом ни одна монета не похожа на
  // стейбл другой валюты (EUR ~$1.09 попадает в ценовой коридор доходных USD-стейблов, поэтому ещё и по символу) и цена
  // каждой монеты с известной ценой — в коридоре $0.9–1.5 (USD_PRICE_RANGE stable-yield-scout). Цена 0 = неизвестна.
  const usdPriced = row.coins.every((c) => !c.price || (c.price >= 0.9 && c.price <= 1.5));
  const nonUsdFiat = row.coins.some((c) => NON_USD_FIAT.test(c.symbol ?? ''));
  const isStable =
    row.coins.length > 0 &&
    usdPriced &&
    !nonUsdFiat &&
    (row.coins.every((c) => isStableCoin(c.address, ctx)) || (row.tokensFilter ?? []).includes('usd'));

  const flags = [];
  const band = ctx.depeg?.band ?? 0.05;
  const depegged = row.coins.some((c) => {
    const lb = ctx.depeg?.coins.get(c.address)?.price;
    return (
      (lb !== undefined && lb < 1 - band) ||
      (isStable &&
        c.price !== null &&
        c.price !== undefined &&
        c.price > 0 &&
        c.price < 1 - band &&
        ctx.ratingsMap.has(c.address))
    );
  });
  if (depegged) flags.push('depeg');
  if (row.gauge?.isKilled) flags.push('killed_gauge');
  if (
    row.historyLen !== null &&
    row.historyLen !== undefined &&
    row.historyLen > 0 &&
    row.historyLen < cfg.risk.new_pool_days
  )
    flags.push('new_pool');
  if (row.temporaryShare > cfg.risk.rewards_spike_share) flags.push('rewards_spike');
  if (row.tvlGrowth14d !== null && row.tvlGrowth14d !== undefined && row.tvlGrowth14d < cfg.risk.tvl_drop_14d)
    flags.push('tvl_drop');
  if (row.poolTvl < row.deposit * 10) flags.push('low_exit_liquidity');
  if (
    row.lbTotal !== null &&
    row.lbTotal !== undefined &&
    Math.abs(row.sdTotal - row.lbTotal) > cfg.risk.source_mismatch_pp
  )
    flags.push('source_mismatch');
  if (coinGrades.some((c) => c.grade === 'NR' || isPartial(c.grade))) flags.push('partial_rating');

  // Причины исключения кроме оценки — чтобы понять, «на грани» ли волт (исключён только из-за оценки).
  const blocking = flags.filter((f) => cfg.risk.block_flags.includes(f));
  // Минимальный TVL — по пулу Curve: от него зависит выход; доля StakeDao в пуле на выход не влияет
  // (USDC/USDT 30.11.2026: пул $6M, волт $479K — раньше ошибочно отсеивался).
  const poolTvl = Math.max(row.poolTvl ?? row.vaultTvl ?? 0, 0);
  const otherReason = !isStable
    ? 'не стейбл-пул'
    : blocking.length
      ? `флаги: ${blocking.join(', ')}`
      : poolTvl < cfg.universe.min_tvl_usd
        ? `TVL пула ниже $${cfg.universe.min_tvl_usd}`
        : null;

  let excludedReason;
  let nearMiss = false;
  if (!isStable) excludedReason = otherReason;
  else if (worst === 'NR') {
    const nr = coinGrades.filter((c) => c.grade === 'NR').map((c) => c.symbol);
    excludedReason = `нет оценки Pharos: ${nr.join(', ')}`;
  } else if (!isAtLeast(worst, minGrade)) {
    excludedReason = `оценка Pharos ${worst} ниже ${minGrade}`;
    const gap = gradeRank(worst) - gradeRank(minGrade);
    nearMiss = !otherReason && gap >= 1 && gap <= NEAR_MISS_STEPS;
  } else excludedReason = otherReason;

  return {
    coinGrades,
    worstGrade: worst,
    flags,
    level: gradeRank(worst),
    excludedReason,
    isStable,
    nearMiss,
  };
}
