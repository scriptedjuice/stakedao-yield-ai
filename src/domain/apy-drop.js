// @ts-check
// Резкое падение APY позиции относительно пика за последние сутки (PYUSD/crvUSD 01.12.2026: 34 % → 10,8 %).
export const DROP_REL = 0.3;
export const DROP_ABS = 0.03;

/** @param {number|null|undefined} peak @param {number} current */
export function apyDrop(peak, current) {
  const drop =
    typeof peak === 'number' && peak > 0 && current <= peak * (1 - DROP_REL) && peak - current >= DROP_ABS;
  return { drop, peak: peak ?? null, current };
}
