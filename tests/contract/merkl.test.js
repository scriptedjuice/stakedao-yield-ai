// Merkl (2026-12-01): StakeDao показывал ybwcrvUSD-награду PYUSD/crvUSD 24–34 %, тогда как кампания Merkl
// (голландский аукцион, ставка плавает) платила в разы меньше. Ставку Merkl берём из первоисточника — Merkl API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMerkl, capMerkl } from '../../src/sources/merkl.js';
import { parseStrategies } from '../../src/sources/stakedao.js';
import { fixture } from '../helpers.js';

const PY = '0x0f67c05a034fec0183ad74d3be42c8ba27f6c4c4';

test('Merkl: only live Stake DAO opportunities, keyed by vault address, APR as a fraction', () => {
  const m = parseMerkl(fixture('merkl-stakedao.json'));
  assert.ok(m.has(PY));
  assert.ok(Math.abs(m.get(PY).apr - 0.01586715821393175) < 1e-12);
  assert.equal(Math.round(m.get(PY).dailyUsd), 850);
  // Morpho-кампании на волты StakeDao — не наши гейджи
  assert.ok(!m.has('0xeb94eb6befbca98a0a1268e96f9690db0fd2a8b4'));
});

test('cap: StakeDao Merkl APR above Merkl own APR is lowered to Merkl; totals and reward tokens follow', () => {
  const v = parseStrategies(fixture('stakedao-strategies.json')).find((x) => x.address === PY);
  const sd = v.apr.extrasDetail.find((x) => /merkl/i.test(x.label)).apr; // 24 % в фикстуре
  assert.ok(sd > 0.2);
  const c = capMerkl(v, parseMerkl(fixture('merkl-stakedao.json')).get(PY));
  const merkl = c.apr.extrasDetail.find((x) => /merkl/i.test(x.label)).apr;
  assert.ok(Math.abs(merkl - 0.01586715821393175) < 1e-12);
  assert.ok(Math.abs(c.apr.extras - (v.apr.extras - sd + merkl)) < 1e-12);
  assert.ok(Math.abs(c.apr.total - (v.apr.total - sd + merkl)) < 1e-12);
  assert.deepEqual(c.merklCap, { stakedao: sd, merkl });
  const yb = c.rewardsDetail.find((r) => r.symbol === 'ybwcrvUSD');
  if (yb) assert.ok(Math.abs(yb.apr - merkl) < 1e-9);
  assert.equal(v.apr.extrasDetail.find((x) => /merkl/i.test(x.label)).apr, sd, 'input not mutated');
});

test('cap: Merkl higher than StakeDao or no Merkl data → vault unchanged', () => {
  const v = parseStrategies(fixture('stakedao-strategies.json')).find((x) => x.address === PY);
  assert.equal(capMerkl(v, undefined), v);
  assert.equal(capMerkl(v, { apr: 5, dailyUsd: 1 }), v);
});

test('cycle: PYUSD/crvUSD entry APY uses the Merkl rate, Merkl down → cycle still complete', async () => {
  const { openDb } = await import('../../src/db/index.js');
  const { runCycle } = await import('../../src/pipeline/run.js');
  const { loadConfig } = await import('../../src/config/index.js');
  const { fixtureHttp, ALL_ROUTES, MERKL_ROUTE } = await import('../helpers.js');
  const { cfg } = loadConfig({ env: {} });
  const run = async (routes) => {
    const db = openDb(':memory:');
    const c = await runCycle({ db, http: fixtureHttp(routes), cfg, kind: 'manual' });
    db.close();
    return c;
  };
  const plain = await run(ALL_ROUTES);
  const capped = await run({ ...ALL_ROUTES, ...MERKL_ROUTE });
  const py = (c) => c.rows.find((r) => r.vault.address === PY);
  assert.ok(py(plain).yield.total > 0.2, 'StakeDao 24 % Merkl without cap');
  assert.ok(py(capped).yield.total < 0.05, String(py(capped).yield.total));
  assert.ok(py(capped).vault.merklCap);
  assert.equal(capped.sources.merkl.status, 'ok');
  assert.equal(plain.status, 'complete');
  assert.equal(plain.sources.merkl.status, 'down');
});
