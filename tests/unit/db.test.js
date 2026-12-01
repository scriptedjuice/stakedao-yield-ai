import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { openDb, migrate } from '../../src/db/index.js';

const TABLES = [
  'runs',
  'vaults',
  'yield_snapshots',
  'gauge_rewards',
  'risk_assessments',
  'wallets',
  'positions',
  'swap_quotes',
  'proposals',
  'research_summaries',
  'executions',
  'settings',
];

test('migrations create every data-model table', () => {
  const db = openDb(':memory:');
  const names = db
    .prepare("select name from sqlite_master where type='table'")
    .all()
    .map((r) => r.name);
  for (const t of TABLES) assert.ok(names.includes(t), `missing table ${t}`);
  db.close();
});

test('migrations are idempotent', () => {
  const db = openDb(':memory:');
  assert.doesNotThrow(() => migrate(db));
  const n = db.prepare('select count(*) as n from schema_migrations').get().n;
  assert.equal(
    n,
    readdirSync(new URL('../../src/db/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql'))
      .length,
  );
  db.close();
});
