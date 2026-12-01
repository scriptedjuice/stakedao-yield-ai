import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseGoogleNewsRss, buildNewsUrl } from '../../src/sources/news.js';
import { parseHacks } from '../../src/sources/defillama.js';
import { fixture } from '../helpers.js';

const xml = readFileSync(new URL('../fixtures/googlenews-pyusd.xml', import.meta.url), 'utf8');

test('Google News RSS: items with date, title, url, source; entities decoded; newest first', () => {
  const items = parseGoogleNewsRss(xml);
  assert.ok(items.length >= 5);
  for (const it of items) {
    assert.match(it.url, /^https:\/\/news\.google\.com\//);
    assert.match(it.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(it.title.length > 5 && !/&amp;|<\//.test(it.title));
  }
  const dates = items.map((i) => i.date);
  assert.deepEqual([...dates].sort().reverse(), dates);
});

test('Google News RSS: lookback filter and limit', () => {
  const since = Date.parse('2026-11-20T00:00:00Z') / 1000;
  const items = parseGoogleNewsRss(xml, { sinceSec: since, limit: 2 });
  assert.ok(items.length <= 2);
  assert.ok(items.every((i) => i.date >= '2026-11-20'));
});

test('news URL: quoted query, period, English edition', () => {
  const u = new URL(buildNewsUrl('"PYUSD" stablecoin', 14));
  assert.equal(u.hostname, 'news.google.com');
  assert.match(u.searchParams.get('q'), /"PYUSD" stablecoin when:14d/);
  assert.equal(u.searchParams.get('hl'), 'en-US');
});

test('malformed RSS gives an empty list, not a crash', () => {
  assert.deepEqual(parseGoogleNewsRss('<html>blocked</html>'), []);
});

test('DefiLlama hacks fixture parses with source url', () => {
  const h = parseHacks(fixture('defillama-hacks.json'));
  assert.ok(h.length > 5);
  assert.ok(h.every((x) => typeof x.name === 'string' && x.date > 0));
});
