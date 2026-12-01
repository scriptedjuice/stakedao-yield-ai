// @ts-check
// Текущее разрешение ERC-20 (для шага approve на странице подписи: approve только если разрешения не хватает).
import { erc20Abi } from 'viem';

/** @param {import('./client.js').ChainClient} chain @returns {Promise<bigint>} */
export async function erc20Allowance(chain, token, owner, spender) {
  return /** @type {bigint} */ (
    await chain.readContract({
      address: /** @type {`0x${string}`} */ (token),
      abi: erc20Abi,
      functionName: 'allowance',
      args: [/** @type {`0x${string}`} */ (owner), /** @type {`0x${string}`} */ (spender)],
    })
  );
}
