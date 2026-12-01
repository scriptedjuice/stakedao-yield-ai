import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateResearch, RESEARCH_JSON_SCHEMA } from '../../src/research/schema.js';

const allowed = new Set(['https://news.google.com/a', 'https://news.google.com/b']);
const ok = {
  verdict: 'neutral',
  summary: 'Строка 1',
  items: [
    {
      date: '2026-11-28',
      title: 'PYUSD news',
      url: 'https://news.google.com/a',
      token: 'PYUSD',
      impact: 'neutral',
    },
  ],
};

test('valid answer passes; JSON in a markdown fence is accepted', () => {
  assert.deepEqual(validateResearch(JSON.stringify(ok), allowed).items.length, 1);
  assert.equal(validateResearch('```json\n' + JSON.stringify(ok) + '\n```', allowed).verdict, 'neutral');
});

test('items without url or with a url not from our data are dropped (no invented links)', () => {
  const r = validateResearch(
    JSON.stringify({
      ...ok,
      items: [
        ...ok.items,
        { date: '2026-11-29', title: 'x', url: '', token: 'PYUSD', impact: 'block' },
        { date: '2026-11-29', title: 'y', url: 'https://evil.example/z', token: 'PYUSD', impact: 'block' },
      ],
    }),
    allowed,
  );
  assert.equal(r.items.length, 1);
});

test('block/downgrade verdict needs at least one sourced item, otherwise it is neutral', () => {
  const r = validateResearch(JSON.stringify({ verdict: 'block', summary: 'взлом!', items: [] }), allowed);
  assert.equal(r.verdict, 'neutral');
});

test('summary is limited to 8 lines and 800 chars', () => {
  const long = Array.from({ length: 20 }, (_, i) => `строка ${i}`).join('\n');
  const r = validateResearch(JSON.stringify({ ...ok, summary: long }), allowed);
  assert.ok(r.summary.split('\n').length <= 8);
  assert.ok(r.summary.length <= 800);
});

test('garbage or wrong verdict is rejected', () => {
  assert.throws(() => validateResearch('not json', allowed));
  assert.throws(() => validateResearch(JSON.stringify({ ...ok, verdict: 'buy now' }), allowed));
});

test('JSON schema for structured outputs is strict', () => {
  assert.equal(RESEARCH_JSON_SCHEMA.additionalProperties, false);
  assert.deepEqual(RESEARCH_JSON_SCHEMA.properties.verdict.enum, ['block', 'downgrade', 'neutral']);
});
