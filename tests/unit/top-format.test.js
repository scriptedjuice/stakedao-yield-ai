import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatTop, bestNow } from '../../src/bot/format.js';

const NOW = Date.parse('2026-12-01T00:00:00Z') / 1000;
const row = (name, nominal, eff, grade, o = {}) => ({
  address: '0x' + name.length.toString(16).padStart(40, '0'),
  name,
  apy_entry: nominal,
  apy_effective: eff,
  temporary_share: 0,
  pool_tvl_usd: 5e6,
  worst_grade: grade,
  flags: [],
  rewards_end: null,
  ...o,
});
// Живые данные 2026-12-01 (скриншот пользователя): BOLD/USDC 21 % сейчас, в среднем за неделю 3,7 % — награды до 03.12
const view = {
  run: { id: 9, finished_at: NOW - 120 },
  top: [
    row('PYUSD/crvUSD', 0.2936, 0.2936, 'C+', {
      temporary_share: 0.96,
      rewards_end: Date.parse('2027-07-24T00:00:00Z') / 1000,
      pool_tvl_usd: 32.8e6,
      flags: ['rewards_spike'],
    }),
    row('BOLD/USDC', 0.2114, 0.037, 'A', {
      temporary_share: 0.89,
      rewards_end: Date.parse('2026-12-03T00:00:00Z') / 1000,
      flags: ['rewards_spike'],
    }),
    row('USDC/USG', 0.1294, 0.1294, 'B-', { pool_tvl_usd: 583e3, flags: ['tvl_drop'] }),
    row('USDT/crvUSD', 0.0427, 0.0427, 'C+'),
  ],
  watch: [row('frxUSD/USD3', 0.2201, 0.2201, 'C-*')],
  excluded: new Array(327),
};

test('/top: current APY is the main number, sorted by the 7-day average, ⌛ only when a reward ends within the horizon', () => {
  const t = formatTop(view, { n: 10, minGrade: 'C', positionUsd: 10_000, now: NOW });
  const lines = t.split('\n').filter((l) => /^\d+\. /.test(l));
  assert.equal(lines.length, 4);
  assert.match(lines[0], /PYUSD\/crvUSD.*<b>29\.36%<\/b>.*C\+.*\$32\.8M.*🎁96% до 24\.07/);
  assert.doesNotMatch(lines[0], /⌛/, 'PYUSD reward lasts past the horizon');
  assert.match(lines[1], /USDC\/USG/); // в среднем за неделю 12,9 % выше, чем 3,7 % у BOLD/USDC
  const bold = lines.find((l) => /BOLD\/USDC/.test(l));
  // после 03.12: 21,14 % × (1 − 0,89) ≈ 2,33 %
  assert.match(bold, /<b>21\.14%<\/b>.*⌛ награда до 03\.12, дальше ~2\.33%/);
  assert.doesNotMatch(t, /эфф/);
  assert.match(t, /📉/); // флаг падения TVL
  assert.ok(t.split('\n').length < 22, 'compact');
  assert.match(t, /не инвестиционный совет/);
});

test('/top marks the user position', () => {
  const t = formatTop(view, { n: 10, now: NOW, held: new Set(['PYUSD/crvUSD']) });
  assert.match(
    t.split('\n').find((l) => /PYUSD/.test(l)),
    /★/,
  );
});

test('best now: user holds the best eligible vault', () => {
  const s = bestNow({
    view,
    positions: [{ vault_name: 'PYUSD/crvUSD', apy_current: 0.2889, value_usd: 7862 }],
    settings: { risk_premium_per_step: 0.015 },
  });
  assert.match(s, /✅ Ваша позиция PYUSD\/crvUSD — лучшая/);
  assert.doesNotMatch(s, /эфф/);
});

test('best now: a better vault exists for the position (premium for risk respected)', () => {
  const s = bestNow({
    view,
    positions: [{ vault_name: 'USDT/crvUSD', apy_current: 0.0427, value_usd: 1000 }],
    settings: { risk_premium_per_step: 0.015 },
  });
  assert.match(s, /💡 Лучше вашей USDT\/crvUSD \(4\.27%\): PYUSD\/crvUSD — 29\.36%/);
});

test('best now without positions: overall best', () => {
  assert.match(
    bestNow({ view, positions: [], settings: {} }),
    /🏆 Лучшее сейчас: PYUSD\/crvUSD — 29\.36%, Pharos C\+/,
  );
});

test('best now: a vault whose reward ends within the horizon is marked ⌛', () => {
  const v = { ...view, top: [view.top[1]] };
  assert.match(bestNow({ view: v, positions: [], settings: {} }), /BOLD\/USDC — 21\.14% ⌛ до 03\.12/);
});

test('/top: recurring weekly reward is shown as such, not as "ends on …"', () => {
  const v = {
    ...view,
    top: [
      row('BOLD/USDC', 0.2114, 0.055, 'A', {
        temporary_share: 0.89,
        rewards_end: Date.parse('2026-12-03T00:00:00Z') / 1000,
        rewards_sustained_apy: 0.02,
      }),
    ],
  };
  const line = formatTop(v, { now: NOW })
    .split('\n')
    .find((l) => /BOLD/.test(l));
  assert.match(line, /<b>21\.14%<\/b>/);
  // решение 2026-12-01: сумму следующего пополнения не угадываем — без ⌛ и «дальше ~X%»
  assert.match(line, /🔁 89% — награду докидывают вручную раз в неделю, сумма каждый раз разная/);
  assert.doesNotMatch(line, /⌛|дальше/);
  assert.doesNotMatch(line, /эфф/);
});

test('/top header: APY now, ordered by the average over the horizon', () => {
  assert.match(formatTop(view, { now: NOW, horizonDays: 7 }), /APY сейчас · порядок по средней за 7 дн\./);
});

test('/top: next-epoch forecast 🗓 when CRV weight changes, bribes 🗳 per week', () => {
  const v = {
    ...view,
    top: [row('USDT/crvUSD', 0.0431, 0.04, 'C+', { apy_next_epoch: 0.0284, bribes_weekly_usd: 2332 })],
  };
  const line = formatTop(v, { now: NOW })
    .split('\n')
    .find((l) => /USDT/.test(l));
  assert.match(line, /🗓 чт ~2\.84%/);
  assert.match(line, /🗳\$2K\/нед/);
  const flat = { ...v, top: [row('USDT/crvUSD', 0.0431, 0.0431, 'C+', { apy_next_epoch: 0.043 })] };
  assert.doesNotMatch(formatTop(flat, { now: NOW }), /🗓 чт/);
});
