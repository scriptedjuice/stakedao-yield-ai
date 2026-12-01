import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseStakedaoJson,
  parseCache,
  parseRunway,
  parseNewIncentives,
  parseTvlHistory,
  parseDepeg,
  tvlGrowth14d,
} from '../../src/sources/llamabox.js';
import { fixture } from '../helpers.js';

const PYUSD_GAUGE = '0xf69fb60b79e463384b40dbfdfb633ab5a863c9a2';

test('stakedao.json: gauge → net APY parts as fractions', () => {
  const m = parseStakedaoJson(fixture('llamabox-stakedao.json'));
  const v = m.get(PYUSD_GAUGE);
  assert.ok(v);
  assert.ok(v.total > 0.2 && v.total < 0.3);
  assert.ok(Math.abs(v.fees + v.crv + v.extras - v.total) < 1e-4);
  assert.ok(v.boost > 1);
});

test('cache.json: pools by gauge and by LP, LP of a base pool resolves to its coins', () => {
  const c = parseCache(fixture('llamabox-cache.json'));
  const p = c.byGauge.get(PYUSD_GAUGE);
  assert.ok(p && p.tvl > 1e6);
  assert.ok(Number.isFinite(p.weeklyApy) && Number.isFinite(p.dailyApy));
  assert.ok(p.coins.every((x) => x.address === x.address.toLowerCase()));
  assert.ok(!p.coins.some((x) => /^0x0{40}$/.test(x.address)), 'zero addresses dropped');
  // MUSD/crv2pool: crv2pool — LP базового пула USDC/USDT
  const musd = [...c.byGauge.values()].find((x) => x.coins.some((k) => k.symbol === 'crv2pool'));
  if (musd) {
    const lp = musd.coins.find((k) => k.symbol === 'crv2pool').address;
    assert.ok((c.lpCoins.get(lp) || []).length >= 2, 'base pool coins known');
  }
});

test('incentive runway, new incentives, depeg, tvl history', () => {
  const rw = parseRunway(fixture('llamabox-incentive_runway.json'));
  const [g, r] = [...rw.entries()][0];
  assert.match(g, /^0x[0-9a-f]{40}$/);
  assert.ok(r.weeks > 0 && r.endTs > 0 && Array.isArray(r.sources));

  const ni = parseNewIncentives(fixture('llamabox-new_incentives.json'));
  assert.ok([...ni.values()].every((v) => v === 'this' || v === 'last'));

  const dp = parseDepeg(fixture('llamabox-depeg.json'));
  assert.equal(dp.band, 0.05);
  assert.ok(dp.coins.size > 10);

  const h = parseTvlHistory(fixture('llamabox-tvl_history.json'));
  const series = [...h.values()][0];
  assert.equal(series.length, 21);
});

test('tvl growth over ~14 days needs 13+ points', () => {
  assert.equal(tvlGrowth14d([1, 2, 3]), null);
  const s = Array.from({ length: 21 }, (_, i) => 100 + i * 10);
  assert.ok(Math.abs(tvlGrowth14d(s) - (300 / 160 - 1)) < 1e-12);
});

test('malformed files are rejected', () => {
  assert.throws(() => parseStakedaoJson({ vaults: 'x' }));
  assert.throws(() => parseCache({ pools: null }));
});
