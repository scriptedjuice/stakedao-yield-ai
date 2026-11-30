// @ts-check
// Газ «как в кошельке» (консервативно): maxFeePerGas = 2 × base fee следующего блока + медианный priority fee
// (стандарт EIP-1559, так считают MetaMask/Rabby), газ = оценка Enso для этой котировки + 15 % (см. ниже).
// 2026-12-01: при средней цене бот показал $1,01, Rabby — $1,74 (максимум к списанию). Реально списывается обычно меньше,
// но решение о переходе принимаем по максимуму, чтобы не обещать лишнего.

// Запас к оценке газа Enso. Разбор свопа 2026-11-30 (tx 0xddab3f…, BOLD/USDC → PYUSD/crvUSD): для маршрута этой
// транзакции Enso оценил ≈ 3,43 млн газа, факт 3,69 млн (+8 %). Разница $1,01 → $1,71 была в цене газа
// (0,181 gwei по средней формуле против 0,285 оплаченных), её закрывает maxFee = 2 × base + tip.
// Газ зависит от маршрута, а Enso для одной пары каждый раз строит разный (3–16 КБ calldata, 2,7–3,7 млн газа),
// поэтому единый множитель неверен: берём оценку конкретной котировки + 15 % и сохраняем её для сверки с фактом.
export const GAS_LIMIT_BUFFER_PCT = 115n;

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
