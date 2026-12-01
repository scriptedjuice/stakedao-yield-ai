// @ts-check
// viem-клиент Ethereum: основной RPC пользователя + запасной публичный, multicall3 (батчинг вызовов).
import { createPublicClient, fallback, http } from 'viem';
import { mainnet } from 'viem/chains';

/** @param {{ ETH_RPC_URL?: string, ETH_RPC_FALLBACK_URL?: string }} env */
export function createChainClient(env) {
  const urls = [env.ETH_RPC_URL, env.ETH_RPC_FALLBACK_URL || 'https://ethereum-rpc.publicnode.com'].filter(
    Boolean,
  );
  return createPublicClient({
    chain: mainnet,
    batch: { multicall: { batchSize: 1024, wait: 16 } },
    transport: fallback(
      urls.map((u) => http(u, { timeout: 20_000, retryCount: 2 })),
      { rank: false },
    ),
  });
}

/** @typedef {ReturnType<typeof createChainClient>} ChainClient */
