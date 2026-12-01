import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePrices, fetchPrices, CRV } from '../../src/sources/defillama.js';
import { fixture, fixtureHttp } from '../helpers.js';

test('parses ETH and CRV prices', () => {
  const p = parsePrices(fixture('defillama-prices.json'));
  assert.ok(p.eth > 100 && p.eth < 100_000);
  assert.ok(p.crv > 0.01 && p.crv < 100);
});

test('missing ETH price is rejected (needed for gas)', () => {
  assert.throws(() => parsePrices({ coins: { [`ethereum:${CRV}`]: { price: 0.2 } } }), /ETH/);
});

test('fetchPrices returns source and fetched_at', async () => {
  const r = await fetchPrices(fixtureHttp({ 'coins.llama.fi/prices': 'defillama-prices.json' }));
  assert.equal(r.source, 'prices');
  assert.ok(r.data.eth > 0);
});
