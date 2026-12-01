// Регулярные награды гейджей (проверка 2026-12-01): BOLD/USDC получает BOLD от Liquity (CurveV2GaugeRewards)
// каждую среду 80 недель подряд — «конец периода 03.12» это конец недели, а не конец наград.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGaugeDeposits } from '../../src/sources/blockscout.js';
import { analyzeRecurring } from '../../src/domain/recurring.js';
import { effectiveApy } from '../../src/domain/switch-rule.js';
import { fixture } from '../helpers.js';

const G = '0x07a01471fa544d9c6531b631e6a96a79a9ad05e9';
const NOW = Date.parse('2026-12-01T00:00:00Z') / 1000;
const DAY = 86_400;

test('Blockscout: deposits of the reward token into the gauge, newest first, amounts in tokens', () => {
  const d = parseGaugeDeposits(fixture('blockscout-bold-gauge.json'), G);
  assert.ok(d.length >= 30);
  assert.equal(d[0].date, '2026-11-26');
  assert.equal(Math.round(d[0].amount), 49943);
  assert.match(d[0].fromName ?? '', /CurveV2GaugeRewards/);
  assert.ok(d.every((x, i) => i === 0 || x.ts <= d[i - 1].ts));
});

test('BOLD/USDC: weekly, regular, median of the last 8 weeks ignores the 2-week spike', () => {
  const r = analyzeRecurring(parseGaugeDeposits(fixture('blockscout-bold-gauge.json'), G), NOW);
  assert.equal(r.recurring, true);
  assert.ok(r.weeks >= 8);
  assert.ok(r.medianWeekly > 5_000 && r.medianWeekly < 6_500, String(r.medianWeekly));
  assert.equal(Math.round(r.lastAmount), 49943);
  assert.ok(Math.abs(r.intervalDays - 7) < 0.5);
});

test('irregular or stale top-ups are not treated as recurring', () => {
  const dep = (daysAgo, amount) => ({ ts: NOW - daysAgo * DAY, amount });
  assert.equal(analyzeRecurring([dep(2, 100), dep(40, 100), dep(90, 100)], NOW).recurring, false, 'gaps');
  assert.equal(
    analyzeRecurring([dep(20, 100), dep(27, 100), dep(34, 100), dep(41, 100)], NOW).recurring,
    false,
    'stopped 20 days ago',
  );
  assert.equal(analyzeRecurring([dep(3, 100)], NOW).recurring, false, 'single deposit');
});

test('effective APY: current reward for its paid days, then the sustained (median) rate', () => {
  // BOLD/USDC 01.12: органика 2,4 %, награда 18,8 % ещё 2 дня, обычный уровень ≈ 2,0 %
  const eff = effectiveApy(
    {
      organicApy: 0.024,
      temporaryApy: 0.188,
      runwayDays: 2,
      temporaryParts: [{ apy: 0.188, runwayDays: 2, sustainedApy: 0.02 }],
    },
    30,
  );
  assert.ok(Math.abs(eff - (0.024 + (0.188 * 2) / 30 + (0.02 * 28) / 30)) < 1e-12);
  // без регулярности — как раньше: после конца периода ноль
  const old = effectiveApy({ organicApy: 0.024, temporaryApy: 0.188, runwayDays: 2 }, 30);
  assert.ok(Math.abs(old - (0.024 + (0.188 * 2) / 30)) < 1e-12);
});
