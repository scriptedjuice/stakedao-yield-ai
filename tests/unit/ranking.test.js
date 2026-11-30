import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rank } from '../../src/domain/ranking.js';

const row = (name, apy, excludedReason = null, extra = {}) => ({
  vault: { address: name, name },
  yield: { total: apy },
  risk: { excludedReason, worstGrade: 'A', flags: [] },
  ...extra,
});

test('sorts eligible vaults by entry APY, collects excluded with reasons', () => {
  const r = rank([row('a', 0.05), row('b', 0.12), row('c', 0.3, 'оценка Pharos D ниже C+'), row('d', 0.08)]);
  assert.deepEqual(
    r.top.map((x) => x.vault.name),
    ['b', 'd', 'a'],
  );
  assert.deepEqual(r.excluded, [{ vault: 'c', name: 'c', reason: 'оценка Pharos D ниже C+' }]);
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
