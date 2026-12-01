import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsCycleOnStart } from '../../src/scheduler/index.js';

test('on start: run a cycle when there is none or the last complete one is older than 1 h', () => {
  const now = 1_800_000_000;
  assert.equal(needsCycleOnStart(null, now), true);
  assert.equal(needsCycleOnStart({ finished_at: now - 30 * 60 }, now), false);
  assert.equal(needsCycleOnStart({ finished_at: now - 61 * 60 }, now), true);
});

test('scheduler: hourly cycle plus Wednesday forecast and Thursday actual epoch jobs (UTC)', async () => {
  const { createScheduler } = await import('../../src/scheduler/index.js');
  const s = createScheduler({
    cfg: { schedule: { hourly: '5 * * * *', epoch_forecast: '0 20 * * 3', epoch_actual: '30 0 * * 4' } },
    runCycle: async () => null,
  }).start();
  const [, wed, thu] = s.nextRuns().map((x) => new Date(/** @type {string} */ (x)));
  s.stop();
  assert.equal(wed.getUTCDay(), 3);
  assert.equal(wed.getUTCHours(), 20);
  assert.equal(thu.getUTCDay(), 4);
  assert.equal(thu.getUTCMinutes(), 30);
});
