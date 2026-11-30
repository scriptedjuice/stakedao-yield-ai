import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rank } from '../../src/domain/ranking.js';

const row = (name, apy, excludedReason = null, extra = {}) => ({
  vault: { address: name, name },
  yield: { total: apy },
  risk: { excludedReason, worstGrade: 'A', flags: [], nearMiss: false, ...(extra.risk ?? {}) },
  ...extra,
  ...(extra.risk
    ? { risk: { excludedReason, worstGrade: 'A', flags: [], nearMiss: false, ...extra.risk } }
    : {}),
});

test('sorts eligible vaults by entry APY, collects excluded with reasons', () => {
  const r = rank([row('a', 0.05), row('b', 0.12), row('c', 0.3, 'оценка Pharos F ниже C'), row('d', 0.08)]);
  assert.deepEqual(
    r.top.map((x) => x.vault.name),
    ['b', 'd', 'a'],
  );
  assert.deepEqual(r.excluded, [{ vault: 'c', name: 'c', reason: 'оценка Pharos F ниже C' }]);
  assert.deepEqual(r.watch, []);
});

test('near-miss vaults go to a separate watch list sorted by APY (and stay excluded)', () => {
  const r = rank([
    row('a', 0.05),
    row('w1', 0.08, 'оценка Pharos C- ниже C', { risk: { nearMiss: true } }),
    row('w2', 0.22, 'оценка Pharos D ниже C', { risk: { nearMiss: true } }),
    row('w0', 0, 'оценка Pharos C- ниже C', { risk: { nearMiss: true } }),
  ]);
  assert.deepEqual(
    r.top.map((x) => x.vault.name),
    ['a'],
  );
  assert.deepEqual(
    r.watch.map((x) => x.vault.name),
    ['w2', 'w1'],
  );
  assert.equal(r.excluded.length, 3);
});

test('non-finite or non-positive APY is excluded', () => {
  const r = rank([row('a', NaN), row('b', 0), row('c', 0.01)]);
  assert.deepEqual(
    r.top.map((x) => x.vault.name),
    ['c'],
  );
  assert.equal(r.excluded.length, 2);
});

test('ties keep the higher TVL first', () => {
  const r = rank([row('a', 0.05, null, { tvl: 1 }), row('b', 0.05, null, { tvl: 2 })]);
  assert.deepEqual(
    r.top.map((x) => x.vault.name),
    ['b', 'a'],
  );
});
