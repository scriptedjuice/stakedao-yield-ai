import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGauges, parseFallbackPools } from '../../src/sources/curve.js';
import { fixture } from '../helpers.js';

test('getAllGauges: gauge → weights, inflation, working supply, LP price, killed, CRV APY as fractions', () => {
  const m = parseGauges(fixture('curve-gauges.json'));
  assert.ok(m.size > 10);
  const g = m.get('0x4e6bb6b7447b7b2aa268c16ab87f4bb48bf57939');
  assert.ok(g);
  assert.ok(g.weightNow > 0 && g.weightNow < 1);
  assert.ok(g.weightNext > 0 && g.weightNext < 1);
  assert.ok(g.inflationRate > 1 && g.inflationRate < 10, 'CRV/sec');
  assert.ok(g.workingSupply > 0);
  assert.ok(g.lpPrice > 0.9 && g.lpPrice < 1.2);
  assert.equal(g.isKilled, false);
  assert.ok(g.crvApy[0] > 0 && g.crvApy[0] < 1);
  assert.equal(g.pool, '0x390f3595bca2df7d23783dfd126427cceb997bf4');
});

test('payload without data is rejected', () => {
  assert.throws(() => parseGauges({ success: false }));
});

test('fallback pools from getPools + getBaseApys map to the cache.json shape', () => {
  const pools = parseFallbackPools(
    {
      data: {
        poolData: [
          {
            address: '0xAbC0000000000000000000000000000000000001',
            gaugeAddress: '0xDeF0000000000000000000000000000000000002',
            lpTokenAddress: '0xAbC0000000000000000000000000000000000001',
            usdTotal: 1234,
            coins: [
              {
                address: '0x1111111111111111111111111111111111111111',
                symbol: 'USDC',
                usdPrice: 1,
                decimals: '6',
                poolBalance: '1',
              },
            ],
          },
        ],
      },
    },
    {
      data: {
        baseApys: [
          {
            address: '0xabc0000000000000000000000000000000000001',
            latestWeeklyApyPcent: 1.5,
            latestDailyApyPcent: 1.2,
          },
        ],
      },
    },
  );
  const p = pools.byGauge.get('0xdef0000000000000000000000000000000000002');
  assert.equal(p.tvl, 1234);
  assert.equal(p.weeklyApy, 1.5);
  assert.equal(p.coins[0].address, '0x1111111111111111111111111111111111111111');
});
