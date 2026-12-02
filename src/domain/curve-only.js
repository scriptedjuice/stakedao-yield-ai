// @ts-check
// Пулы Curve с гейджем, для которых у StakeDao нет волта (решение 2026-12-02: отдельный список в /top, без предложений
// перехода — страница подписи и котировки Enso рассчитаны на волты StakeDao). Те же фильтры риска, что у волтов:
// стейбл-пул, Pharos ≥ порога, TVL пула, без блокирующих флагов. Чистая функция (конституция III).
import { assessRisk } from './risk.js';

/** Порог «аномальных» комиссий стейбл-пула (доля годовых). */
export const FEES_ANOMALY = 0.2;

/**
 * @param {{ curvePools: ReturnType<typeof import('../sources/curve.js').parseCurvePoolRewards>,
 *           stakedaoGauges: Set<string>, gauges: Map<string, any>, poolsIdx: { byGauge: Map<string, any> },
 *           ctx: import('./risk.js').RiskCtx, cfg: any, settings?: any }} p
 * @returns {{ pool:string, gauge:string, name:string, tvl:number, fees:number, crv:number, rewards:{symbol:string, apy:number}[],
 *             total:number, rewardsShare:number, risk:ReturnType<typeof assessRisk> }[]} прошедшие фильтры, по убыванию APY
 */
export function curveOnlyPools({ curvePools, stakedaoGauges, gauges, poolsIdx, ctx, cfg, settings = {} }) {
  const out = [];
  for (const p of curvePools) {
    if (stakedaoGauges.has(p.gauge)) continue;
    const gauge = gauges.get(p.gauge) ?? null;
    if (gauge?.isKilled) continue;
    // комиссии — недельный базовый APY пула (llama.box/Curve, в процентах)
    const fees = (poolsIdx.byGauge.get(p.gauge)?.weeklyApy ?? 0) / 100;
    const rewardsApy = p.rewards.reduce((s, r) => s + r.apy, 0);
    const total = fees + p.crvApy + rewardsApy;
    if (!(total > 0)) continue;
    const rewardsShare = rewardsApy / total;
    const risk = assessRisk(
      {
        coins: p.coins,
        gauge,
        temporaryShare: rewardsShare,
        tvlGrowth14d: null,
        historyLen: null,
        sdTotal: total,
        lbTotal: null,
        poolTvl: p.tvl,
        vaultTvl: p.tvl,
        deposit: cfg.universe.position_usd,
      },
      ctx,
      cfg,
      settings,
    );
    if (risk.excludedReason) continue;
    // комиссии выше 20% годовых для стейбл-пула — почти всегда сбой расчёта или разовое событие
    // (USDS/stUSDS 02.12.2026: 84%, Curve помечает пул Warning)
    const flags = fees > FEES_ANOMALY ? [...risk.flags, 'fees_anomaly'] : risk.flags;
    out.push({
      pool: p.address,
      gauge: p.gauge,
      name: p.name,
      tvl: p.tvl,
      fees,
      crv: p.crvApy,
      rewards: p.rewards.map(({ symbol, apy }) => ({ symbol, apy })),
      total,
      rewardsShare,
      risk: { ...risk, flags },
    });
  }
  return out.sort((a, b) => b.total - a.total);
}
