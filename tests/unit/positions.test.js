import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanPositions } from '../../src/chain/positions.js';

const W = '0x' + '1'.repeat(40);
const V1 = '0x' + 'a'.repeat(40);
const V2 = '0x' + 'b'.repeat(40);
const LP1 = '0x' + 'c'.repeat(40);
const G1 = '0x' + 'd'.repeat(40);
const E18 = 10n ** 18n;

const vaults = [
  { address: V1, lpToken: LP1, gauge: G1, lpPrice: 1.02, name: 'A/B' },
  { address: V2, lpToken: '0x' + 'e'.repeat(40), gauge: null, lpPrice: 1.0, name: 'C/D' },
];

/** Мок viem-клиента: balanceOf/convertToAssets по таблице. */
function mockClient(balances, assetsPerShare = 1n) {
  const calls = [];
  return {
    calls,
    async multicall({ contracts }) {
      calls.push(contracts.length);
      return contracts.map((c) => {
        if (c.functionName === 'balanceOf')
          return { status: 'success', result: balances[`${c.address}:${c.args[0]}`] ?? 0n };
        if (c.functionName === 'convertToAssets')
          return { status: 'success', result: c.args[0] * assetsPerShare };
        return { status: 'failure', error: new Error('unexpected') };
      });
    },
  };
}

test('finds vault shares, unstaked LP and Curve gauge deposits with USD value', async () => {
  const client = mockClient({
    [`${V1}:${W}`]: 1000n * E18,
    [`${LP1}:${W}`]: 50n * E18,
    [`${G1}:${W}`]: 10n * E18,
  });
  const ps = await scanPositions(client, [W], vaults);
  const byKind = Object.fromEntries(ps.map((p) => [p.kind, p]));
  assert.equal(ps.length, 3);
  assert.equal(byKind.vault.vault, V1);
  assert.equal(byKind.vault.shares, (1000n * E18).toString());
  assert.equal(byKind.vault.assets, (1000n * E18).toString());
  assert.ok(Math.abs(byKind.vault.valueUsd - 1020) < 1e-9);
  assert.equal(byKind.vault.tokenIn, V1);
  assert.equal(byKind.lp_unstaked.tokenIn, LP1);
  assert.ok(Math.abs(byKind.lp_unstaked.valueUsd - 51) < 1e-9);
  assert.equal(byKind.curve_gauge.tokenIn, G1);
  assert.equal(byKind.curve_gauge.wallet, W);
});

test('zero balances produce no positions; dust below $1 is ignored', async () => {
  const client = mockClient({ [`${V2}:${W}`]: 10n ** 17n }); // 0.1 LP ≈ $0.1
  assert.deepEqual(await scanPositions(client, [W], vaults), []);
});

test('failed calls are skipped, not fatal', async () => {
  const client = {
    async multicall({ contracts }) {
      return contracts.map(() => ({ status: 'failure', error: new Error('rpc') }));
    },
  };
  assert.deepEqual(await scanPositions(client, [W], vaults), []);
});
