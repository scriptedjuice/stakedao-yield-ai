import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCurvePoolRewards } from '../../src/sources/curve.js';
import { curveOnlyPools } from '../../src/domain/curve-only.js';
import { formatTop } from '../../src/bot/format.js';

const BOLD = '0x6440f144b7e50d6a8439336510312d2f54beb01d';
const LUSD = '0x5f98805a4e8be255a32880fdec7f6728c6568ba0';
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const SCAM = '0x' + '9'.repeat(40);

const pool = (address, gauge, coins, extra = {}) => ({
  address,
  name: `Curve.fi ${coins.map((c) => c[1]).join('/')}`,
  gaugeAddress: gauge,
  usdTotal: 1_500_000,
  coins: coins.map(([a, symbol]) => ({ address: a, symbol, usdPrice: 1.0 })),
  gaugeCrvApy: [0, 0],
  gaugeRewards: [],
  ...extra,
});

const RAW = {
  data: {
    poolData: [
      // BOLD/LUSD 02.12.2026: CRV нет, весь доход — награда BOLD в гейдже
      pool(
        '0x7ed17e037b7d88a8270c89b3afa9c38e5218f12b',
        '0xa37c',
        [
          [BOLD, 'BOLD'],
          [LUSD, 'LUSD'],
        ],
        {
          gaugeRewards: [
            { symbol: 'BOLD', tokenAddress: BOLD, apy: 23.27 },
            { symbol: 'LUSD', tokenAddress: LUSD, apy: 0 },
          ],
        },
      ),
      // дубль из другого реестра
      pool('0x7ED17e037B7d88A8270c89B3aFA9C38e5218F12b', '0xa37c', [
        [BOLD, 'BOLD'],
        [LUSD, 'LUSD'],
      ]),
      // у StakeDao есть волт на этот гейдж
      pool(
        '0x' + '1'.repeat(40),
        '0xsd',
        [
          [BOLD, 'BOLD'],
          [USDC, 'USDC'],
        ],
        { gaugeCrvApy: [5, 12.5] },
      ),
      // монета без оценки Pharos
      pool(
        '0x' + '2'.repeat(40),
        '0xnr',
        [
          [SCAM, 'XUSD'],
          [USDC, 'USDC'],
        ],
        { gaugeCrvApy: [30, 75] },
      ),
      // без гейджа
      pool('0x' + '3'.repeat(40), null, [
        [LUSD, 'LUSD'],
        [USDC, 'USDC'],
      ]),
      // аномальные комиссии
      pool('0x' + '4'.repeat(40), '0xfee', [
        [LUSD, 'LUSD'],
        [USDC, 'USDC'],
      ]),
    ],
  },
};

const ctx = {
  ratingsMap: new Map([
    [BOLD, 'bold-liquity'],
    [LUSD, 'lusd-liquity'],
    [USDC, 'usdc-circle'],
  ]),
  pharos: new Map([
    ['bold-liquity', { grade: 'A' }],
    ['lusd-liquity', { grade: 'A' }],
    ['usdc-circle', { grade: 'A+' }],
  ]),
  lpCoins: new Map(),
  depeg: null,
};
const cfg = {
  universe: { min_tvl_usd: 500_000, position_usd: 10_000 },
  risk: {
    min_pharos_grade: 'C',
    block_flags: ['depeg', 'killed_gauge'],
    source_mismatch_pp: 0.005,
    rewards_spike_share: 0.7,
    tvl_drop_14d: -0.3,
    new_pool_days: 14,
  },
};

test('parseCurvePoolRewards: percent → fraction, no gauge skipped, duplicates collapsed', () => {
  const list = parseCurvePoolRewards(RAW);
  assert.equal(list.length, 4);
  const b = list[0];
  assert.equal(b.name, 'BOLD/LUSD');
  assert.equal(b.crvApy, 0);
  assert.deepEqual(b.rewards, [{ symbol: 'BOLD', token: BOLD, apy: 0.2327 }]);
});

test('curveOnlyPools: skips StakeDao gauges and unrated coins, adds fees, flags anomalous fees', () => {
  const list = curveOnlyPools({
    curvePools: parseCurvePoolRewards(RAW),
    stakedaoGauges: new Set(['0xsd']),
    gauges: new Map(),
    poolsIdx: {
      byGauge: new Map([
        ['0xa37c', { weeklyApy: 0.23 }],
        ['0xfee', { weeklyApy: 84 }],
      ]),
    },
    ctx,
    cfg,
  });
  assert.deepEqual(
    list.map((x) => x.name),
    ['LUSD/USDC', 'BOLD/LUSD'],
  );
  const bold = list[1];
  assert.ok(Math.abs(bold.total - 0.235) < 1e-9);
  assert.equal(bold.risk.worstGrade, 'A');
  assert.ok(bold.rewardsShare > 0.99);
  assert.ok(list[0].risk.flags.includes('fees_anomaly'));
  assert.ok(!bold.risk.flags.includes('fees_anomaly'));
});

test('curveOnlyPools: killed gauge is skipped', () => {
  const list = curveOnlyPools({
    curvePools: parseCurvePoolRewards(RAW),
    stakedaoGauges: new Set(),
    gauges: new Map([['0xa37c', { isKilled: true }]]),
    poolsIdx: { byGauge: new Map() },
    ctx,
    cfg,
  });
  assert.ok(!list.some((x) => x.name === 'BOLD/LUSD'));
});

test('/top: separate "only on Curve" block with Curve link and reward breakdown', () => {
  const view = {
    run: { finished_at: 1_796_100_000, sources: {} },
    top: [],
    watch: [],
    excluded: [],
    curveOnly: [
      {
        pool: '0x7ed17e037b7d88a8270c89b3afa9c38e5218f12b',
        name: 'BOLD/LUSD',
        pool_tvl_usd: 1_547_873,
        apy_fees: 0.0023,
        apy_crv: 0,
        apy_total: 0.235,
        rewards: [{ symbol: 'BOLD', apy: 0.2327 }],
        worst_grade: 'A',
        flags: ['fees_anomaly'],
      },
    ],
  };
  const text = formatTop(view, { now: 1_796_100_000 });
  assert.match(text, /Есть только на Curve/);
  assert.match(text, /curve\.finance\/dex\/ethereum\/pools\/0x7ed17e/);
  assert.match(text, /<b>23\.50%<\/b> · A · \$1\.5M · 🎁 BOLD 23\.27% \+ комиссии 0\.23% ❗/);
});

test('/top: no block when the list is empty', () => {
  const text = formatTop(
    { run: { finished_at: 1_796_100_000, sources: {} }, top: [], watch: [], excluded: [] },
    { now: 1_796_100_000 },
  );
  assert.doesNotMatch(text, /только на Curve/);
});
