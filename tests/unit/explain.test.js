import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  explainAlternatives,
  templateRationale,
  checkRationale,
  numbersIn,
} from '../../src/research/explain.js';

const settings = {
  max_payback_days: 2,
  apy_tolerance: 0.005,
  min_swap_profit_usd: 5,
  max_price_impact: 0.003,
  allow_worse_risk: false,
  risk_premium_per_step: 0.015,
};
const prof = (apy, grade) => ({ apy, organicApy: apy, temporaryApy: 0, runwayDays: 0, grade });
const cand = (name, apy, grade) => ({
  row: { vault: { address: name, name }, risk: { worstGrade: grade } },
  profile: prof(apy, grade),
});

// Живой случай 2026-11-30: BOLD/USDC (A, 3,72 % эфф.) → PYUSD/crvUSD
const from = { name: 'BOLD/USDC', profile: prof(0.0372, 'A') };
const candidates = [
  cand('PYUSD/crvUSD', 0.2889, 'C+'),
  cand('USDC/USG', 0.1316, 'B-'),
  cand('frxUSD/USG', 0.1296, 'C'),
  cand('OUSD/USDC', 0.0818, 'B-'),
  cand('USDC/USDT', 0.0215, 'A+'),
];

test('alternatives: chosen first, then each rejected one with a concrete reason', () => {
  const a = explainAlternatives({
    candidates,
    from,
    chosen: 'PYUSD/crvUSD',
    valueUsd: 7862,
    gasPriceWei: 290_000_000n,
    ethUsd: 1627,
    settings,
    quoted: new Map(),
  });
  assert.equal(a[0].name, 'PYUSD/crvUSD');
  assert.equal(a[0].status, 'chosen');
  const by = Object.fromEntries(a.map((x) => [x.name, x]));
  assert.match(by['OUSD/USDC'].reason, /премии не хватает/);
  assert.match(by['USDC/USDT'].reason, /ниже текущ/);
  assert.match(by['USDC/USG'].reason, /окупа|уступает/);
  assert.ok(a.length <= 5);
});

test('quoted candidate that failed the rule shows the rule reason', () => {
  const a = explainAlternatives({
    candidates,
    from,
    chosen: 'PYUSD/crvUSD',
    valueUsd: 7862,
    gasPriceWei: 290_000_000n,
    ethUsd: 1627,
    settings,
    quoted: new Map([['USDC/USG', { pass: false, reasons: ['окупаемость 2.7 дн. > 2'] }]]),
  });
  assert.match(a.find((x) => x.name === 'USDC/USG').reason, /котировка: окупаемость 2.7 дн/);
});

const ctx = {
  from: { name: 'BOLD/USDC', apy: 0.0372, grade: 'A' },
  to: {
    name: 'PYUSD/crvUSD',
    apy: 0.2889,
    grade: 'C+',
    paybackDays: 0.4,
    gain30dUsd: 160.43,
    temporaryShare: 0.95,
  },
  alternatives: [{ name: 'USDC/USG', apy: 0.1316, grade: 'B-', reason: 'по оценке окупается за 2.7 дн.' }],
};

test('template rationale uses only our numbers', () => {
  const t = templateRationale(ctx);
  assert.match(t, /PYUSD\/crvUSD/);
  assert.match(t, /28\.89%/);
  assert.match(t, /USDC\/USG/);
  assert.equal(checkRationale(t, ctx), true);
});

test('LLM text with a number not present in our data is rejected', () => {
  assert.equal(checkRationale('Выбран PYUSD/crvUSD: 28.89% против 3.72%, окупится за 0.4 дн.', ctx), true);
  assert.equal(checkRationale('Выбран PYUSD/crvUSD: доходность 35% и окупится за 1 час.', ctx), false);
  assert.equal(checkRationale('', ctx), false);
  assert.equal(checkRationale('x'.repeat(700), ctx), false);
});

test('numbersIn understands 28,89 and 28.89 and ignores pool names', () => {
  assert.deepEqual(numbersIn('APY 28,89% и 3.72%; frxUSD/USG'), [28.89, 3.72]);
});
