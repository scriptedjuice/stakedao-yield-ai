// @ts-check
// Цена газа по eth_feeHistory: base fee следующего блока + медианный priority fee (50-й перцентиль, 5 блоков).

/** Чистая функция: из ответа feeHistory → maxFeePerGas (wei, bigint) с запасом 1.2× на base fee. */
export function gasPriceFromHistory(h) {
  const nextBase = BigInt(h.baseFeePerGas[h.baseFeePerGas.length - 1]);
  const tips = (h.reward || []).map((r) => BigInt(r[0])).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const tip = tips.length ? tips[Math.floor(tips.length / 2)] : 1_000_000_000n;
  return (nextBase * 12n) / 10n + tip;
}

/** Стоимость газа в USD. @param {bigint|number} gasUnits @param {bigint} gasPriceWei @param {number} ethUsd */
export function gasUsd(gasUnits, gasPriceWei, ethUsd) {
  return (Number(BigInt(gasUnits) * gasPriceWei) / 1e18) * ethUsd;
}

/** @param {import('./client.js').ChainClient} client */
export async function currentGasPrice(client) {
  const h = await client.getFeeHistory({ blockCount: 5, rewardPercentiles: [50], blockTag: 'latest' });
  return gasPriceFromHistory(h);
}
