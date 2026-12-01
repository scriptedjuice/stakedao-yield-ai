// @ts-check
import { crvOverHorizon } from './epoch.js';
// Экономика и правило перехода (research R7, FR-011, FR-012). Детерминированно, без LLM (конституция IV).
import { gradeRank } from './grades.js';

// Горизонт расчёта: пользователь перекладывается примерно раз в неделю (2026-12-01) → 7 дней; настройка horizon_days.
export const DEFAULT_HORIZON_DAYS = 7;
const UNKNOWN_RUNWAY_DAYS = 7; // срок наград неизвестен → одна эпоха

/** APY на горизонте: временные награды — только на оплаченный срок (FR-012). */
export function effectiveApy(
  { organicApy: organicNow, temporaryApy, runwayDays, temporaryParts, crv, crvK, at },
  horizonDays = DEFAULT_HORIZON_DAYS,
) {
  // CRV: текущий вес гейджа до четверга, вес следующей эпохи — после (US5)
  const organicApy =
    crv !== undefined && at !== undefined ? organicNow - crv + crvOverHorizon(crv, crvK, at, horizonDays) : organicNow;
  const part = (apy, rd, sustained = 0) => {
    const days = rd === null || rd === undefined ? UNKNOWN_RUNWAY_DAYS : Math.max(rd, 0);
    const paid = Math.min(1, days / horizonDays);
    // после оплаченного срока — устойчивый уровень регулярно пополняемой награды (0, если пополнений нет)
    return apy * paid + sustained * (1 - paid);
  };
  if (temporaryParts?.length)
    return (
      organicApy + temporaryParts.reduce((s, p) => s + part(p.apy, p.runwayDays, p.sustainedApy ?? 0), 0)
    );
  return organicApy + part(temporaryApy, runwayDays);
}

const pp = (x) => `${(x * 100).toFixed(2)} п.п.`;

/**
 * Требуемая надбавка эффективного APY за переход в более рискованный волт: ступени оценки Pharos вниз × премия.
 * Премия не задана → переход в худшую оценку запрещён (Infinity).
 */
export function riskPremiumRequired(fromGrade, toGrade, premiumPerStep) {
  const steps = Math.max(0, gradeRank(toGrade) - gradeRank(fromGrade));
  if (steps === 0) return 0;
  return Number.isFinite(premiumPerStep) && premiumPerStep >= 0 ? steps * premiumPerStep : Infinity;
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
  const horizonDays = settings.horizon_days ?? DEFAULT_HORIZON_DAYS;
  const apyFrom = effectiveApy(from, horizonDays);
  const apyTo = effectiveApy(to, horizonDays);
  const { valueInUsd: vin, valueOutUsd: vout, gasUsd } = quote;

  const swapPnlUsd = vout - vin - gasUsd;
  const costUsd = gasUsd + Math.max(0, vin - vout);
  const dailyGain = (vin * (apyTo - apyFrom)) / 365;
  const paybackDays = dailyGain > 0 ? costUsd / dailyGain : null;
  // выгода за горизонт (имя поля историческое: gain30dUsd = выгода за horizon_days)
  const gain30dUsd = (vin * (apyTo - apyFrom) * horizonDays) / 365 + (vout - vin) - gasUsd;

  // Риск: оценка не хуже — или хуже, но эффективный APY выше на премию за каждую ступень вниз (решение 2026-12-01).
  const riskStepsDown = Math.max(0, gradeRank(to.grade) - gradeRank(from.grade));
  const premiumRequired = riskPremiumRequired(from.grade, to.grade, settings.risk_premium_per_step);
  const riskOk = riskStepsDown === 0 || !!settings.allow_worse_risk || apyTo - apyFrom >= premiumRequired;
  if (!riskOk)
    reasons.push(
      `риск выше (Pharos ${from.grade} → ${to.grade}, ${riskStepsDown} ступ.): премия за риск ${pp(apyTo - apyFrom)} < нужных ${pp(premiumRequired)}`,
    );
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
    riskStepsDown,
    horizonDays,
    riskPremiumRequired: premiumRequired,
  };
}
