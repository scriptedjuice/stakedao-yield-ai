// @ts-check
// Эпоха Curve: веса гейджей меняются в четверг 00:00 UTC (недели от 01.01.1970 — четверга).
const WEEK = 7 * 86_400;

/** Начало следующей эпохи (unix), строго позже now. */
export const nextEpochStart = (now) => (Math.floor(now / WEEK) + 1) * WEEK;

/**
 * Средний CRV APR на горизонт: текущий вес до смены эпохи, затем вес следующей эпохи (k = будущий / текущий).
 * @param {number} crv @param {number|null|undefined} k @param {number} now @param {number} horizonDays
 */
export function crvOverHorizon(crv, k, now, horizonDays) {
  if (k === null || k === undefined || !Number.isFinite(k) || k === 1) return crv;
  const before = Math.min(1, (nextEpochStart(now) - now) / 86_400 / horizonDays);
  return crv * before + crv * k * (1 - before);
}
