import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePharos, fetchPharos } from '../../src/sources/pharos.js';
import { fixture, fixtureHttp } from '../helpers.js';

test('parses safety-grades: id → grade, score, partial evidence as *', () => {
  const raw = fixture('pharos-grades.json');
  const { grades, updatedAt } = parsePharos(raw);
  assert.ok(grades.size > 100);
  assert.ok(updatedAt > 0);
  const usdc = grades.get('usdc-circle');
  assert.ok(usdc, 'usdc-circle present');
  assert.match(usdc.grade, /^[A-F][+-]?\*?$|^NR$/);
  const partial = raw.grades.find((g) => g.partialEvidence);
  if (partial && partial.grade !== 'NR') assert.ok(grades.get(partial.id).grade.endsWith('*'));
});

test('unknown letter becomes NR; malformed payload is rejected', () => {
  const { grades } = parsePharos({
    updatedAt: 1,
    grades: [{ id: 'x', grade: 'Q', score: 1, partialEvidence: null }],
  });
  assert.equal(grades.get('x').grade, 'NR');
  assert.throws(() => parsePharos({ grades: 'nope' }));
});

test('fetchPharos returns data with source and fetched_at', async () => {
  const http = fixtureHttp({ 'safety-grades': 'pharos-grades.json' });
  const r = await fetchPharos(http);
  assert.equal(r.source, 'pharos');
  assert.equal(r.fetched_at, http.now());
  assert.ok(r.data.grades.size > 0);
});
