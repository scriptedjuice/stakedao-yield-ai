import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveApy, evaluateSwitch } from '../../src/domain/switch-rule.js';

const settings = {
  max_payback_days: 2,
  apy_tolerance: 0.005,
  min_swap_profit_usd: 5,
  max_price_impact: 0.003,
  allow_worse_risk: false,
};
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

const from = { apy: 0.04, organicApy: 0.04, temporaryApy: 0, runwayDays: null, grade: 'B' };
const to = (o = {}) => ({ apy: 0.08, organicApy: 0.08, temporaryApy: 0, runwayDays: null, grade: 'B', ...o });
const quote = (o = {}) => ({
  valueInUsd: 100_000,
  valueOutUsd: 99_990,
  gasUsd: 4,
  priceImpact: 0.0001,
  ...o,
});

test('temporary rewards count only for their paid runway within the horizon', () => {
  close(effectiveApy({ organicApy: 0.02, temporaryApy: 0.1, runwayDays: 60 }, 30), 0.12);
  close(effectiveApy({ organicApy: 0.02, temporaryApy: 0.1, runwayDays: 15 }, 30), 0.02 + 0.1 * 0.5);
  close(effectiveApy({ organicApy: 0.02, temporaryApy: 0.1, runwayDays: 0 }, 30), 0.02);
  // срок неизвестен → считаем одну эпоху (7 дней)
  close(effectiveApy({ organicApy: 0.02, temporaryApy: 0.1, runwayDays: null }, 30), 0.02 + (0.1 * 7) / 30);
});

test('rule (a): higher APY, same risk, payback ≤ 2 days → proposal', () => {
  const r = evaluateSwitch({ from, to: to(), quote: quote(), settings });
  assert.equal(r.pass, true);
  assert.equal(r.rule, 'a_yield');
  // издержки: газ 4 + потери свопа 10 = 14; доп. доход в день 100000 × 0.04 / 365 ≈ 10.96
  close(r.costUsd, 14);
  close(r.paybackDays, 14 / ((100_000 * 0.04) / 365));
  close(r.swapPnlUsd, 99_990 - 100_000 - 4);
  close(r.gain30dUsd, (100_000 * 0.04 * 30) / 365 - 14);
});

test('rule (a) fails when payback exceeds the limit', () => {
  const r = evaluateSwitch({ from, to: to({ apy: 0.041, organicApy: 0.041 }), quote: quote(), settings });
  assert.equal(r.pass, false);
  assert.ok(r.reasons.some((x) => /окупаемость/.test(x)));
});

test('rule (b): comparable APY and the swap itself earns ≥ $5 → proposal', () => {
  const r = evaluateSwitch({
    from,
    to: to({ apy: 0.038, organicApy: 0.038 }),
    quote: quote({ valueOutUsd: 100_020 }),
    settings,
  });
  assert.equal(r.pass, true);
  assert.equal(r.rule, 'b_swap_profit');
  close(r.swapPnlUsd, 16);
});

test('rule (b) fails when swap profit is below the minimum or APY drop exceeds tolerance', () => {
  assert.equal(
    evaluateSwitch({
      from,
      to: to({ apy: 0.038, organicApy: 0.038 }),
      quote: quote({ valueOutUsd: 100_007 }),
      settings,
    }).pass,
    false,
  );
  assert.equal(
    evaluateSwitch({
      from,
      to: to({ apy: 0.03, organicApy: 0.03 }),
      quote: quote({ valueOutUsd: 100_500 }),
      settings,
    }).pass,
    false,
  );
});

test('worse Pharos grade blocks unless allow_worse_risk', () => {
  const worse = to({ grade: 'C' });
  const r = evaluateSwitch({ from, to: worse, quote: quote(), settings });
  assert.equal(r.pass, false);
  assert.ok(r.reasons.some((x) => /риск/.test(x)));
  assert.equal(
    evaluateSwitch({ from, to: worse, quote: quote(), settings: { ...settings, allow_worse_risk: true } })
      .pass,
    true,
  );
});

test('price impact above 0.3 % blocks; unknown impact (null) is allowed but noted', () => {
  assert.equal(
    evaluateSwitch({ from, to: to(), quote: quote({ priceImpact: 0.004 }), settings }).pass,
    false,
  );
  const r = evaluateSwitch({ from, to: to(), quote: quote({ priceImpact: null }), settings });
  assert.equal(r.pass, true);
  assert.ok(r.warnings.some((x) => /price impact/.test(x)));
});

test('reward-driven APY with short runway does not pass rule (a)', () => {
  // кандидат 30 % почти целиком из наград, оплачено 0 дней → эффективно 2 %
  const r = evaluateSwitch({
    from,
    to: to({ apy: 0.3, organicApy: 0.02, temporaryApy: 0.28, runwayDays: 0 }),
    quote: quote(),
    settings,
  });
  assert.equal(r.pass, false);
  close(r.apyTo, 0.02);
});
