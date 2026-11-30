import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveApy, evaluateSwitch } from '../../src/domain/switch-rule.js';

const settings = {
  max_payback_days: 2,
  apy_tolerance: 0.005,
  min_swap_profit_usd: 5,
  max_price_impact: 0.003,
  allow_worse_risk: false,
  horizon_days: 30, // эти тесты считают выгоду за 30 дн.; горизонт 7 дн. — отдельный тест ниже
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

// Премия за риск (решение 2026-12-01): более рискованный волт допустим, если эффективный APY выше
// на risk_premium_per_step за каждую ступень оценки Pharos вниз.
const withPremium = { ...settings, risk_premium_per_step: 0.015 };

test('riskPremiumRequired: steps between grades × premium; better or equal grade → 0', async () => {
  const { riskPremiumRequired } = await import('../../src/domain/switch-rule.js');
  close(riskPremiumRequired('A', 'B-', 0.015), 4 * 0.015); // A → A- → B+ → B → B-
  close(riskPremiumRequired('A', 'A+', 0.015), 0);
  close(riskPremiumRequired('B', 'B', 0.015), 0);
});

test('worse grade passes when the APY premium covers the risk steps (USDC/USG case)', () => {
  // BOLD/USDC A, 3,78 % эфф → USDC/USG B-, 13,16 %: премия 9,38 п.п. ≥ 4 × 1,5 = 6 п.п.
  const r = evaluateSwitch({
    from: { ...from, apy: 0.0378, organicApy: 0.0378, grade: 'A' },
    to: to({ apy: 0.1316, organicApy: 0.1316, grade: 'B-' }),
    // издержки малы, чтобы тест проверял только премию за риск (окупаемость — отдельные тесты)
    quote: quote({ valueInUsd: 8000, valueOutUsd: 8000, gasUsd: 2 }),
    settings: withPremium,
  });
  assert.equal(r.pass, true, r.reasons.join('; '));
  assert.equal(r.riskStepsDown, 4);
  close(r.riskPremiumRequired, 0.06);
});

test('worse grade fails when the premium is not enough (OUSD/USDC case)', () => {
  // A → B- (4 ступени), 3,78 % → 8,18 %: +4,4 п.п. < 6 п.п.
  const r = evaluateSwitch({
    from: { ...from, apy: 0.0378, organicApy: 0.0378, grade: 'A' },
    to: to({ apy: 0.0818, organicApy: 0.0818, grade: 'B-' }),
    quote: quote({ valueInUsd: 8000, valueOutUsd: 7998, gasUsd: 9 }),
    settings: withPremium,
  });
  assert.equal(r.pass, false);
  assert.ok(
    r.reasons.some((x) => /премия за риск/.test(x)),
    r.reasons.join('; '),
  );
});

test('rule (b) never moves to a worse grade (comparable APY cannot pay a risk premium)', () => {
  const r = evaluateSwitch({
    from,
    to: to({ apy: 0.04, organicApy: 0.04, grade: 'B-' }),
    quote: quote({ valueOutUsd: 100_050 }),
    settings: withPremium,
  });
  assert.equal(r.pass, false);
});

// Горизонт (решение 2026-12-01): пользователь перекладывается примерно раз в неделю → 7 дней по умолчанию.
test('horizon 7 days: a reward ending in 2 days counts 2/7, gain is over 7 days', () => {
  const p = { organicApy: 0.024, temporaryApy: 0.188, runwayDays: 2 };
  close(effectiveApy(p, 7), 0.024 + (0.188 * 2) / 7);
  const rec = { ...p, temporaryParts: [{ apy: 0.188, runwayDays: 2, sustainedApy: 0.02 }] };
  close(effectiveApy(rec, 7), 0.024 + (0.188 * 2) / 7 + (0.02 * 5) / 7);
  const r = evaluateSwitch({ from, to: to(), quote: quote(), settings: { ...settings, horizon_days: 7 } });
  close(r.gain30dUsd, (100_000 * 0.04 * 7) / 365 + (99_990 - 100_000) - 4);
  assert.equal(r.horizonDays, 7);
});
