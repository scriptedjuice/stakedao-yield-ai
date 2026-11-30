import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { settingsRepo, defaultSettings } from '../../src/db/settings.js';
import { loadConfig } from '../../src/config/index.js';
import { createEnsoBudget } from '../../src/sources/enso-budget.js';

const { cfg } = loadConfig({ env: {} });

test('budget: automatic quotes stop below the floor; crossing is reported once; manual stays allowed', () => {
  const db = openDb(':memory:');
  const b = createEnsoBudget({ settingsRepo: settingsRepo(db, defaultSettings(cfg)), floor: 10_000 });
  assert.equal(b.allowAuto(), true, 'unknown remaining → allowed');
  assert.equal(b.record(93_352), null);
  assert.equal(b.remaining(), 93_352);
  assert.equal(b.allowAuto(), true);
  const crossed = b.record(9_800);
  assert.match(crossed, /9800|9 800/);
  assert.equal(b.allowAuto(), false);
  assert.equal(b.record(9_500), null, 'reported once');
  assert.equal(b.allowManual(), true);
  assert.equal(b.record(0) !== null || b.allowManual() === false, true);
  assert.equal(b.allowManual(), false, 'nothing left → manual refresh off too');
  db.close();
});

test('budget survives restart (stored in DB)', () => {
  const db = openDb(':memory:');
  const s = settingsRepo(db, defaultSettings(cfg));
  createEnsoBudget({ settingsRepo: s, floor: 10_000 }).record(5_000);
  assert.equal(createEnsoBudget({ settingsRepo: s, floor: 10_000 }).allowAuto(), false);
  db.close();
});
