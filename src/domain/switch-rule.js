// @ts-check
// Экономика и правило перехода (research R7, FR-011, FR-012). Детерминированно, без LLM (конституция IV).
import { gradeRank } from './grades.js';

const HORIZON_DAYS = 30;
const UNKNOWN_RUNWAY_DAYS = 7; // срок наград неизвестен → одна эпоха

/** APY на горизонте: временные награды — только на оплаченный срок (FR-012). */
export function effectiveApy({ organicApy, temporaryApy, runwayDays }, horizonDays = HORIZON_DAYS) {
  const days =
    runwayDays === null || runwayDays === undefined ? UNKNOWN_RUNWAY_DAYS : Math.max(runwayDays, 0);
  return organicApy + temporaryApy * Math.min(1, days / horizonDays);
}

/**
 * @param {{ from: {apy:number, organicApy:number, temporaryApy:number, runwayDays:number|null, grade:string},
 *           to: {apy:number, organicApy:number, temporaryApy:number, runwayDays:number|null, grade:string},
 *           quote: {valueInUsd:number, valueOutUsd:number, gasUsd:number, priceImpact:number|null},
 *           settings: {max_payback_days:number, apy_tolerance:number, min_swap_profit_usd:number, max_price_impact:number, allow_worse_risk?:boolean} }} p
 */
export function evaluateSwitch({ from, to, quote, settings }) {
  const reasons = [];
  const warnings = [];
  const apyFrom = effectiveApy(from);
  const apyTo = effectiveApy(to);
  const { valueInUsd: vin, valueOutUsd: vout, gasUsd } = quote;

  const swapPnlUsd = vout - vin - gasUsd;
  const costUsd = gasUsd + Math.max(0, vin - vout);
  const dailyGain = (vin * (apyTo - apyFrom)) / 365;
  const paybackDays = dailyGain > 0 ? costUsd / dailyGain : null;
  const gain30dUsd = (vin * (apyTo - apyFrom) * HORIZON_DAYS) / 365 + (vout - vin) - gasUsd;

  const riskOk = gradeRank(to.grade) <= gradeRank(from.grade) || !!settings.allow_worse_risk;
  if (!riskOk) reasons.push(`риск выше: Pharos ${from.grade} → ${to.grade}`);
  if (quote.priceImpact === null || quote.priceImpact === undefined)
    warnings.push('price impact неизвестен (нет цены USD у Enso)');
  else if (quote.priceImpact > settings.max_price_impact)
    reasons.push(
      `price impact ${(quote.priceImpact * 100).toFixed(2)}% > ${(settings.max_price_impact * 100).toFixed(2)}%`,
    );

  let rule = null;
  const ruleA = apyTo > apyFrom && paybackDays !== null && paybackDays <= settings.max_payback_days;
  const ruleB =
    Math.abs(apyTo - apyFrom) <= settings.apy_tolerance && swapPnlUsd >= settings.min_swap_profit_usd;
  if (ruleA) rule = 'a_yield';
  else if (ruleB) rule = 'b_swap_profit';
  else if (apyTo > apyFrom)
    reasons.push(
      `окупаемость ${paybackDays === null ? '∞' : paybackDays.toFixed(1)} дн. > ${settings.max_payback_days}`,
    );
  else reasons.push('APY не выше и своп не даёт прибыли');

  const pass = !!rule && reasons.length === 0;
  return {
    pass,
    rule: pass ? rule : null,
    reasons,
    warnings,
    apyFrom,
    apyTo,
    swapPnlUsd,
    costUsd,
    paybackDays,
    gain30dUsd,
  };
}
