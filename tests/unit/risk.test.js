import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coinGrade, assessRisk } from '../../src/domain/risk.js';

const A = '0x' + 'a'.repeat(40);
const B = '0x' + 'b'.repeat(40);
const C = '0x' + 'c'.repeat(40);
const LP = '0x' + 'd'.repeat(40);
const X = '0x' + 'e'.repeat(40);

const ctx = {
  ratingsMap: new Map([
    [A, 'usdc'],
    [B, 'crvusd'],
    [C, 'weird'],
  ]),
  pharos: new Map([
    ['usdc', { grade: 'A+' }],
    ['crvusd', { grade: 'C+' }],
    ['weird', { grade: 'C-*' }],
  ]),
  lpCoins: new Map([[LP, [A, B]]]),
  depeg: { band: 0.05, coins: new Map([[C, { price: 0.9 }]]) },
};

const cfg = {
  universe: { min_tvl_usd: 500_000, position_usd: 10_000 },
  risk: {
    min_pharos_grade: 'C+',
    block_flags: ['depeg', 'killed_gauge', 'paused', 'hack_recent'],
    source_mismatch_pp: 0.005,
    rewards_spike_share: 0.7,
    tvl_drop_14d: -0.3,
    new_pool_days: 14,
  },
};

const base = {
  coins: [
    { address: A, symbol: 'USDC', price: 1 },
    { address: B, symbol: 'crvUSD', price: 1 },
  ],
  tokensFilter: ['usd'],
  gauge: { isKilled: false },
  temporaryShare: 0.2,
  tvlGrowth14d: 0.05,
  historyLen: 21,
  sdTotal: 0.05,
  lbTotal: 0.051,
  poolTvl: 5e6,
  vaultTvl: 2e6,
  deposit: 10_000,
};

test('coin grade: Pharos via ratings map; base-pool LP = worst of its coins; unknown = NR', () => {
  assert.equal(coinGrade(A, ctx), 'A+');
  assert.equal(coinGrade(LP, ctx), 'C+');
  assert.equal(coinGrade(X, ctx), 'NR');
});

test('clean stable pool passes with worst grade and no flags', () => {
  const r = assessRisk(base, ctx, cfg);
  assert.equal(r.isStable, true);
  assert.equal(r.worstGrade, 'C+');
  assert.deepEqual(r.flags, []);
  assert.equal(r.excludedReason, null);
  assert.equal(r.coinGrades.length, 2);
});

test('grade below C+ is excluded; NR is excluded with the coin named', () => {
  const low = assessRisk({ ...base, coins: [base.coins[0], { address: C, symbol: 'WRD', price: 1 }] }, ctx, {
    ...cfg,
    risk: { ...cfg.risk, block_flags: [] },
  });
  assert.equal(low.worstGrade, 'C-*');
  assert.match(low.excludedReason, /C-\*.*C\+/);
  assert.ok(low.flags.includes('partial_rating'));

  const nr = assessRisk(
    { ...base, coins: [base.coins[0], { address: X, symbol: 'NEW', price: 1 }] },
    ctx,
    cfg,
  );
  assert.equal(nr.worstGrade, 'NR');
  assert.match(nr.excludedReason, /NEW/);
});

test('min grade comes from settings when given', () => {
  const r = assessRisk(base, ctx, cfg, { min_pharos_grade: 'B' });
  assert.match(r.excludedReason, /C\+.*B/);
});

test('flags: depeg, killed gauge, rewards spike, tvl drop, new pool, low exit, source mismatch', () => {
  const r = assessRisk(
    {
      ...base,
      coins: [base.coins[0], { address: C, symbol: 'WRD', price: 1 }],
      gauge: { isKilled: true },
      temporaryShare: 0.9,
      tvlGrowth14d: -0.5,
      historyLen: 5,
      lbTotal: 0.07,
      poolTvl: 50_000,
    },
    ctx,
    cfg,
  );
  for (const f of [
    'depeg',
    'killed_gauge',
    'rewards_spike',
    'tvl_drop',
    'new_pool',
    'low_exit_liquidity',
    'source_mismatch',
  ])
    assert.ok(r.flags.includes(f), f);
  assert.ok(r.excludedReason);
});

test('blocking flag excludes even a well-rated pool; small TVL excluded', () => {
  const killed = assessRisk({ ...base, gauge: { isKilled: true } }, ctx, cfg);
  assert.match(killed.excludedReason, /killed_gauge/);
  const small = assessRisk({ ...base, vaultTvl: 100_000, poolTvl: 100_000 }, ctx, cfg);
  assert.match(small.excludedReason, /TVL пула/);
});

test('min TVL is checked on the Curve pool (exit liquidity), not on the StakeDao vault share', () => {
  // USDC/USDT 30.11.2026: пул $6M, доля StakeDao $479K — раньше ошибочно отсеивался
  const r = assessRisk({ ...base, vaultTvl: 479_000, poolTvl: 6_000_000 }, ctx, cfg);
  assert.equal(r.excludedReason, null);
  const empty = assessRisk({ ...base, vaultTvl: 0, poolTvl: 20_000_000 }, ctx, cfg);
  assert.equal(empty.excludedReason, null);
});

test('near miss: excluded only by grade, 1–2 steps below the minimum', () => {
  const W = '0x' + '9'.repeat(40);
  const c2 = { ...ctx, ratingsMap: new Map([...ctx.ratingsMap, [W, 'w']]) };
  const mk = (g) => {
    c2.pharos = new Map([...ctx.pharos, ['w', { grade: g }]]);
    return assessRisk({ ...base, coins: [base.coins[0], { address: W, symbol: 'W', price: 1 }] }, c2, cfg, {
      min_pharos_grade: 'C',
    });
  };
  assert.equal(mk('C').nearMiss, false); // проходит
  assert.equal(mk('C-').nearMiss, true); // на 1 ступень ниже
  assert.equal(mk('D').nearMiss, true); // на 2 ступени ниже
  assert.equal(mk('F').nearMiss, false); // слишком низко
  // исключён и по другой причине (killed gauge) → не «на грани»
  c2.pharos = new Map([...ctx.pharos, ['w', { grade: 'C-' }]]);
  const killed = assessRisk(
    { ...base, gauge: { isKilled: true }, coins: [base.coins[0], { address: W, symbol: 'W', price: 1 }] },
    c2,
    cfg,
    { min_pharos_grade: 'C' },
  );
  assert.equal(killed.nearMiss, false);
});

test('rated non-USD stablecoins (EUR ~$1.16) are not USD-stable', () => {
  const r = assessRisk(
    {
      ...base,
      tokensFilter: ['eur'],
      coins: [
        { address: A, symbol: 'EURC', price: 1.16 },
        { address: B, symbol: 'EURA', price: 1.16 },
      ],
    },
    ctx,
    cfg,
  );
  assert.equal(r.isStable, false);
  assert.match(r.excludedReason, /стейбл/);
  // реальные пулы 2026-11-30: EUR по $1.087 и KRWQ с ценой 0 у StakeDao
  for (const coins of [
    [
      { address: A, symbol: 'EURA', price: 1.087 },
      { address: B, symbol: 'EURC', price: 1.0896 },
    ],
    [
      { address: A, symbol: 'frxUSD', price: 0.9998 },
      { address: B, symbol: 'KRWQ', price: 0 },
    ],
  ]) {
    assert.equal(assessRisk({ ...base, tokensFilter: [], coins }, ctx, cfg).isStable, false, coins[1].symbol);
  }
});

test('non-stable pool (unrated coins, no usd filter) is excluded as not stable', () => {
  const r = assessRisk(
    { ...base, tokensFilter: ['eth'], coins: [{ address: X, symbol: 'WETH', price: 1600 }] },
    ctx,
    cfg,
  );
  assert.equal(r.isStable, false);
  assert.match(r.excludedReason, /стейбл/);
});
