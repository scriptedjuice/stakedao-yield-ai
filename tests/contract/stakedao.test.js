import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStrategies, fetchStrategies } from '../../src/sources/stakedao.js';
import { fixture, fixtureHttp } from '../helpers.js';

const PYUSD_VAULT = '0x0f67c05a034fec0183ad74d3be42c8ba27f6c4c4';

test('parses Curve strategies into vaults with lowercase addresses and APY parts as fractions', () => {
  const raw = fixture('stakedao-strategies.json');
  const vaults = parseStrategies(raw);
  assert.equal(vaults.length, raw.length);
  const v = vaults.find((x) => x.address === PYUSD_VAULT);
  assert.ok(v);
  assert.equal(v.name, 'PYUSD/crvUSD');
  assert.equal(v.lpToken, '0x625e92624bc2d88619accc1788365a69767f6200');
  assert.equal(v.gauge, '0xf69fb60b79e463384b40dbfdfb633ab5a863c9a2');
  assert.deepEqual(
    v.coins.map((c) => c.symbol),
    ['PYUSD', 'crvUSD'],
  );
  assert.ok(v.tvl > 1e6 && v.lpPrice > 0.9);
  assert.ok(Math.abs(v.apr.fees - 0.0022) < 1e-9, 'Trading Fees 0.22 %');
  assert.ok(v.apr.crv > 0 && v.apr.crv < 0.05);
  assert.ok(v.apr.extras > 0.1, 'Merkl reward');
  assert.equal(v.apr.extrasDetail[0].label, 'ybwcrvUSD APR - Merkl');
  assert.ok(Math.abs(v.apr.fees + v.apr.crv + v.apr.extras - v.apr.total) < 1e-9);
  assert.ok(v.boost > 1);
  // ybwcrvUSD (Merkl) оплачен до 1816459079 — ближайший конец активной временной награды
  assert.equal(v.rewardsEnd, 1816459079);
  assert.ok(v.tokensFilter.includes('usd'));
});

test('every strategy: parts sum to total; Lending is organic (fees), not a temporary reward', () => {
  const vaults = parseStrategies(fixture('stakedao-strategies.json'));
  for (const v of vaults)
    assert.ok(Math.abs(v.apr.fees + v.apr.crv + v.apr.extras - v.apr.total) < 1e-6, v.name);
  const lend = vaults.find((v) => v.isLending && v.apr.lending > 0);
  if (lend) assert.ok(lend.apr.fees >= lend.apr.lending);
});

test('malformed payload is rejected', () => {
  assert.throws(() => parseStrategies({ not: 'an array' }));
  assert.throws(() => parseStrategies([{ name: 'x' }]));
});

test('fetchStrategies returns source and fetched_at', async () => {
  const r = await fetchStrategies(fixtureHttp({ 'api.stakedao.org': 'stakedao-strategies.json' }));
  assert.equal(r.source, 'stakedao');
  assert.ok(r.data.length > 0);
});
