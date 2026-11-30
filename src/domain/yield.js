// @ts-check
// APY на вход с депозитом D — перенос формул stable-yield-scout (references/formulas.md, «С вашим депозитом»).
// Все APY — доли. Чистые функции, без I/O (конституция IV).

export const CRV_UNBOOSTED = 0.4;
const WEEKS_PER_YEAR = 52.1429;
const MAX_BOOST = 2.5;

/** Недельная эмиссия CRV гейджа в USD. inflationRate — CRV/с, weight — доля (0..1). */
export const emissionUsdWeek = (crvPrice, inflationRate, weight) =>
  crvPrice * inflationRate * weight * 604_800;

/** CRV APR депозита D в гейдже (Native): доля в working supply × годовая эмиссия / D. Пустой гейдж → вся эмиссия ваша. */
export function crvWithMe(emissionWeekUsd, workingSupplyUsd, deposit, boost = 1) {
  const mine = CRV_UNBOOSTED * Math.min(boost, MAX_BOOST) * deposit;
  return (emissionWeekUsd * WEEKS_PER_YEAR * mine) / (workingSupplyUsd + mine) / deposit;
}

/** Множитель CRV APR агрегатора от вашего депозита. */
export const dilution = (workingSupplyUsd, deposit, boost = 1) =>
  workingSupplyUsd / (workingSupplyUsd + CRV_UNBOOSTED * Math.min(boost, MAX_BOOST) * deposit);

/** Поток с постоянным годовым доходом R = apr × S после притока S × grow и вашего депозита. */
export const baseWithMe = (apr, denom, deposit, grow = 1) =>
  denom > 0 ? (apr * denom) / (denom * grow + deposit) : apr;

/**
 * APY волта StakeDao на вход с депозитом D.
 * - комиссии (и Lending) делятся по TVL пула;
 * - CRV StakeDao (нетто, с бустом) × k (смена эпохи) × разбавление working supply;
 * - временные награды (Merkl, награды гейджа, extra) делятся по застейканным LP — нижняя оценка working supply.
 * @param {{ vault: {apr:{fees:number, crv:number, extras:number, total:number}, boost:number, tvl:number},
 *           gauge?: {workingSupply:number, lpPrice:number, weightNow:number, weightNext:number}|null,
 *           pool?: {tvl:number}|null, deposit:number, epoch?: 'now'|'next' }} p
 */
export function entryApy({ vault, gauge, pool, deposit, epoch = 'now' }) {
  const D = Math.max(deposit, 1e-9);
  const poolTvl = pool?.tvl > 0 ? pool.tvl : vault.tvl;
  const wsUsd = gauge ? gauge.workingSupply * (gauge.lpPrice || 1) : 0;
  const staked = wsUsd > 0 ? Math.min(wsUsd, poolTvl || wsUsd) : poolTvl;
  const k = epoch === 'next' && gauge ? (gauge.weightNow > 0 ? gauge.weightNext / gauge.weightNow : 0) : 1;

  const fees = baseWithMe(vault.apr.fees, poolTvl, D);
  const crv = vault.apr.crv * k * (wsUsd > 0 ? dilution(wsUsd, D, vault.boost) : 1);
  const extras = baseWithMe(vault.apr.extras, staked, D);
  const total = fees + crv + extras;
  return { fees, crv, extras, total, temporaryShare: total > 0 ? extras / total : 0, k };
}
