// Живой случай 2026-12-01: PYUSD/crvUSD 34 % вечером → 10,8 % утром (награда Merkl упала втрое), бот промолчал.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apyDrop } from '../../src/domain/apy-drop.js';

test('sharp drop: relative ≥ 30 % and absolute ≥ 3 pp', () => {
  assert.deepEqual(apyDrop(0.3421, 0.1081), { drop: true, peak: 0.3421, current: 0.1081 });
  assert.equal(apyDrop(0.06, 0.035).drop, false, '2.5 pp is noise');
  assert.equal(apyDrop(0.2, 0.17).drop, false, '−15 % is noise');
  assert.equal(apyDrop(null, 0.1).drop, false, 'no history');
});
