import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsCycleOnStart } from '../../src/scheduler/index.js';

test('on start: run a cycle when there is none or the last complete one is older than 1 h', () => {
  const now = 1_800_000_000;
  assert.equal(needsCycleOnStart(null, now), true);
  assert.equal(needsCycleOnStart({ finished_at: now - 30 * 60 }, now), false);
  assert.equal(needsCycleOnStart({ finished_at: now - 61 * 60 }, now), true);
});
