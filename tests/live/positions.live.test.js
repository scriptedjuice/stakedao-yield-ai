// Живая проверка чтения позиций через RPC (публичный, если ETH_RPC_URL не задан): multicall по всем стейбл-волтам
// для пустого адреса проходит без ошибок, convertToAssets волта StakeDao отвечает (ERC4626).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDotEnv } from '../../src/config/index.js';
import { createChainClient } from '../../src/chain/client.js';
import { scanPositions, sharesToAssets } from '../../src/chain/positions.js';
import { createHttp } from '../../src/lib/http.js';
import { fetchStrategies } from '../../src/sources/stakedao.js';
import { currentGasPrice } from '../../src/chain/gas.js';

loadDotEnv();

test('RPC: positions multicall, ERC4626 convertToAssets, gas price', { timeout: 120_000 }, async () => {
  const chain = createChainClient(process.env);
  const { data: vaults } = await fetchStrategies(createHttp());
  const stable = vaults.filter((v) => v.tokensFilter.includes('usd')).slice(0, 60);
  const ps = await scanPositions(chain, ['0x000000000000000000000000000000000000dead'], stable);
  assert.ok(Array.isArray(ps));
  const assets = await sharesToAssets(chain, '0x0f67c05a034fec0183ad74d3be42c8ba27f6c4c4', 10n ** 18n);
  assert.ok(assets > 9n * 10n ** 17n && assets < 11n * 10n ** 17n, `1 доля ≈ 1 LP, получено ${assets}`);
  const gp = await currentGasPrice(chain);
  assert.ok(gp > 0n);
});
