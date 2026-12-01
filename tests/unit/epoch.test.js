// Эпоха Curve: веса гейджей меняются в четверг 00:00 UTC. На недельном горизонте CRV-доход считается
// по текущему весу до смены эпохи и по будущему весу (gauge_future_relative_weight) — после.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextEpochStart, crvOverHorizon } from '../../src/domain/epoch.js';

const at = (iso) => Date.parse(iso) / 1000;

test('next epoch starts on Thursday 00:00 UTC', () => {
  assert.equal(nextEpochStart(at('2026-12-01T17:00:00Z')), at('2026-12-03T00:00:00Z')); // вторник
  assert.equal(nextEpochStart(at('2026-12-02T20:00:00Z')), at('2026-12-03T00:00:00Z')); // среда, прогноз
  assert.equal(nextEpochStart(at('2026-12-03T00:00:00Z')), at('2026-12-10T00:00:00Z')); // ровно смена → следующая
  assert.equal(nextEpochStart(at('2026-12-03T00:30:00Z')), at('2026-12-10T00:00:00Z'));
});

test('CRV over the horizon: current weight until Thursday, future weight after', () => {
  const now = at('2026-12-01T00:00:00Z'); // 2 дня до смены
  // CRV 4 %, вес в следующей эпохе вдвое ниже: 2/7 × 4 % + 5/7 × 2 %
  assert.ok(Math.abs(crvOverHorizon(0.04, 0.5, now, 7) - ((2 / 7) * 0.04 + (5 / 7) * 0.02)) < 1e-12);
  assert.equal(crvOverHorizon(0.04, 1, now, 7), 0.04, 'unchanged weight');
  assert.equal(crvOverHorizon(0.04, 0.5, now, 1), 0.04, 'horizon ends before the epoch');
  assert.equal(crvOverHorizon(0.04, null, now, 7), 0.04, 'no future weight known');
});
