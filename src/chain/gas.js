// @ts-check
// Газ «как в кошельке» (консервативно): maxFeePerGas = 2 × base fee следующего блока + медианный priority fee
// (стандарт EIP-1559, так считают MetaMask/Rabby), газ = оценка Enso × 2 (фактический расход, см. ниже).
// 2026-12-01: при средней цене бот показал $1,01, Rabby — $1,74 (максимум к списанию). Реально списывается обычно меньше,
// но решение о переходе принимаем по максимуму, чтобы не обещать лишнего.

// Реальный расход газа маршрута Enso волт→волт вдвое выше его оценки: своп 2026-11-30 (tx 0xddab3f…) — 3 694 404 газа
// при оценке Enso 1 835 777. Поэтому газ перехода = оценка Enso × 2.
export const GAS_LIMIT_BUFFER_PCT = 200n;

/** Чистая функция: из ответа feeHistory → maxFeePerGas (wei, bigint). */
export function gasPriceFromHistory(h) {
  const nextBase = BigInt(h.baseFeePerGas[h.baseFeePerGas.length - 1]);
  const tips = (h.reward || []).map((r) => BigInt(r[0])).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const tip = tips.length ? tips[Math.floor(tips.length / 2)] : 1_000_000_000n;
  return 2n * nextBase + tip;
}

/** Максимальная стоимость газа в USD: лимит (единицы × 1,25) × maxFeePerGas. @param {bigint|number} gasUnits @param {bigint} gasPriceWei @param {number} ethUsd */
export function gasUsd(gasUnits, gasPriceWei, ethUsd) {
  const limit = (BigInt(Math.round(Number(gasUnits))) * GAS_LIMIT_BUFFER_PCT) / 100n;
  return (Number(limit * gasPriceWei) / 1e18) * ethUsd;
}

/** @param {import('./client.js').ChainClient} client */
export async function currentGasPrice(client) {
  const h = await client.getFeeHistory({ blockCount: 5, rewardPercentiles: [50], blockTag: 'latest' });
  return gasPriceFromHistory(h);
}
