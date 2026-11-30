import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectCandidates, estimateCostUsd, EST_GAS_UNITS } from '../../src/pipeline/proposals.js';

// Экономия кредитов Enso (2026-12-01): котировка ~220–309 кредитов, лимит 100 тыс. навсегда.
const settings = {
  max_payback_days: 2,
  apy_tolerance: 0.005,
  min_swap_profit_usd: 5,
  max_price_impact: 0.003,
  allow_worse_risk: false,
  risk_premium_per_step: 0.015,
  top_n_candidates: 5,
};
const prof = (apy, grade) => ({ apy, organicApy: apy, temporaryApy: 0, runwayDays: 0, grade });
const cand = (name, apy, grade) => ({
  row: { vault: { address: name, name }, risk: { worstGrade: grade } },
  profile: prof(apy, grade),
});

// Живой случай: BOLD/USDC A, 3,77 % эфф., $7 862
const from = prof(0.0377, 'A');
const list = [
  cand('PYUSD/crvUSD', 0.2445, 'C+'),
  cand('USDC/USG', 0.1316, 'B-'),
  cand('frxUSD/USG', 0.1296, 'C'),
  cand('USDC/USDT', 0.0215, 'A+'),
];

test('estimated cost: ~1.9M gas at the current gas price plus 5 bps slippage', () => {
  const c = estimateCostUsd({ valueUsd: 10_000, gasPriceWei: 10n ** 9n, ethUsd: 2000 });
  assert.ok(Math.abs(c.gasUsd - Number(EST_GAS_UNITS) * 1.15 * 1e-9 * 2000) < 1e-6); // запас +15 % к оценке
  assert.ok(Math.abs(c.slippageUsd - 5) < 1e-9);
});

test('only candidates whose estimated payback fits are quoted, best estimated gain first', () => {
  // газ 0,24 gwei, ETH $1627 → ~$0,74 газа + $3,9 проскальзывания на $7 862
  const s = selectCandidates({
    candidates: list,
    fromProfile: from,
    valueUsd: 7862,
    gasPriceWei: 240_000_000n,
    ethUsd: 1627,
    settings,
  });
  assert.equal(s[0].row.vault.name, 'PYUSD/crvUSD');
  assert.ok(s.every((c) => c.kind === 'a_estimated' || c.kind === 'b_comparable'));
  // USDC/USDT ниже текущего APY — не кандидат
  assert.ok(!s.some((c) => c.row.vault.name === 'USDC/USDT'));
});

test('expensive gas: nothing passes the estimate, no quotes for rule (a)', () => {
  const s = selectCandidates({
    candidates: list,
    fromProfile: from,
    valueUsd: 7862,
    gasPriceWei: 500n * 10n ** 9n,
    ethUsd: 1627,
    settings,
  });
  assert.ok(!s.some((c) => c.kind === 'a_estimated'));
});

test('comparable-APY candidates with no worse risk are kept for rule (b) after rule (a) ones', () => {
  const s = selectCandidates({
    candidates: [cand('SAME', 0.039, 'A'), cand('BETTER', 0.2, 'A')],
    fromProfile: from,
    valueUsd: 7862,
    gasPriceWei: 240_000_000n,
    ethUsd: 1627,
    settings,
  });
  assert.deepEqual(
    s.map((c) => [c.row.vault.name, c.kind]),
    [
      ['BETTER', 'a_estimated'],
      ['SAME', 'b_comparable'],
    ],
  );
});

test('risk premium still applies before estimation', () => {
  const s = selectCandidates({
    candidates: [cand('OUSD/USDC', 0.0818, 'B-')], // +4,4 п.п. < 6 п.п. за 4 ступени
    fromProfile: from,
    valueUsd: 7862,
    gasPriceWei: 240_000_000n,
    ethUsd: 1627,
    settings,
  });
  assert.equal(s.length, 0);
});
