import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { runsRepo } from '../../src/db/runs.js';
import { buildServer } from '../../src/web/server.js';
import { gasPriceFromHistory, gasUsd } from '../../src/chain/gas.js';

test('GET /healthz reports last run without sensitive data', async () => {
  const db = openDb(':memory:');
  const runs = runsRepo(db);
  const app = buildServer({ runs });
  let res = await app.inject({ method: 'GET', url: '/healthz' });
  assert.deepEqual(res.json(), { ok: true, last_run: null });
  const id = runs.start('hourly', 100);
  runs.finish(id, 'complete', { pharos: { status: 'ok' } }, 200);
  res = await app.inject({ method: 'GET', url: '/healthz' });
  assert.deepEqual(res.json().last_run, { id, status: 'complete', kind: 'hourly', finished_at: 200 });
  assert.ok(!('sources' in res.json().last_run));
  await app.close();
  db.close();
});

test('run status transitions are enforced', () => {
  const db = openDb(':memory:');
  const runs = runsRepo(db);
  const id = runs.start('hourly');
  assert.ok(runs.isRunning());
  runs.finish(id, 'incomplete', {});
  assert.throws(() => runs.finish(id, 'complete', {}));
  assert.throws(() => runs.finish(runs.start('manual'), /** @type {any} */ ('running'), {}));
  db.close();
});

test('gas price from feeHistory and USD cost', () => {
  const p = gasPriceFromHistory({ baseFeePerGas: [10n ** 9n, 2n * 10n ** 9n], reward: [[1n], [3n], [2n]] });
  assert.equal(p, (2n * 10n ** 9n * 12n) / 10n + 2n);
  assert.ok(Math.abs(gasUsd(500_000, 10n ** 9n * 10n, 2000) - 10) < 1e-9);
});
