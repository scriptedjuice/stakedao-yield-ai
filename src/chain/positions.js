// @ts-check
// Позиции пользователя: multicall balanceOf по волтам StakeDao (ERC4626), LP-токенам Curve без стейкинга и гейджам Curve;
// доли волта → LP через convertToAssets. Стоимость = LP × цена LP StakeDao (data-model.md Position.kind, Position.value_usd).
import { erc20Abi, erc4626Abi } from 'viem';

const MIN_USD = 1; // пыль не считаем позицией
const E18 = 10n ** 18n;
const toNum = (wei) => Number(wei / 10n ** 12n) / 1e6; // wei(1e18) → число с точностью 1e-6

/**
 * @param {{ multicall: (args: any) => Promise<{status:string, result?:any}[]> }} client
 * @param {string[]} wallets lowercase
 * @param {{address:string, lpToken:string, gauge:string|null, lpPrice:number|null}[]} vaults
 */
export async function scanPositions(client, wallets, vaults) {
  if (!wallets.length || !vaults.length) return [];
  /** @type {{wallet:string, vault:any, kind:'vault'|'lp_unstaked'|'curve_gauge', token:string}[]} */
  const probes = [];
  const seenLp = new Set();
  for (const w of wallets) {
    for (const v of vaults) {
      probes.push({ wallet: w, vault: v, kind: 'vault', token: v.address });
      // LP и гейдж общие для одного пула — проверяем один раз на кошелёк
      const key = `${w}:${v.lpToken}`;
      if (seenLp.has(key)) continue;
      seenLp.add(key);
      probes.push({ wallet: w, vault: v, kind: 'lp_unstaked', token: v.lpToken });
      if (v.gauge) probes.push({ wallet: w, vault: v, kind: 'curve_gauge', token: v.gauge });
    }
  }
  const balances = await client.multicall({
    allowFailure: true,
    contracts: probes.map((p) => ({
      address: p.token,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [p.wallet],
    })),
  });
  const held = probes
    .map((p, i) => ({ ...p, balance: balances[i]?.status === 'success' ? BigInt(balances[i].result) : 0n }))
    .filter((p) => p.balance > 0n);
  if (!held.length) return [];

  const vaultHeld = held.filter((p) => p.kind === 'vault');
  const assets = vaultHeld.length
    ? await client.multicall({
        allowFailure: true,
        contracts: vaultHeld.map((p) => ({
          address: p.token,
          abi: erc4626Abi,
          functionName: 'convertToAssets',
          args: [p.balance],
        })),
      })
    : [];
  const assetsOf = new Map(
    vaultHeld.map((p, i) => [p, assets[i]?.status === 'success' ? BigInt(assets[i].result) : null]),
  );

  const out = [];
  for (const p of held) {
    const lp = p.kind === 'vault' ? assetsOf.get(p) : p.balance; // LP гейджа Curve 1:1
    if (lp === null || lp === undefined) continue;
    const valueUsd = toNum(lp) * (p.vault.lpPrice ?? 1);
    if (valueUsd < MIN_USD) continue;
    out.push({
      wallet: p.wallet,
      vault: p.vault.address,
      kind: p.kind,
      tokenIn: p.token,
      shares: p.balance.toString(),
      assets: lp.toString(),
      valueUsd,
    });
  }
  return out;
}

/** Доли волта → LP (для оценки котировки). @param {any} client */
export async function sharesToAssets(client, vault, shares) {
  return /** @type {bigint} */ (
    await client.readContract({
      address: vault,
      abi: erc4626Abi,
      functionName: 'convertToAssets',
      args: [BigInt(shares)],
    })
  );
}

export { E18 };
