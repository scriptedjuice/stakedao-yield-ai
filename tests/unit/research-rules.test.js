import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenKeywords, deterministicSignals, mergeVerdict } from '../../src/research/rules.js';

const now = Date.parse('2026-12-01T00:00:00Z') / 1000;
const day = 86_400;
const coins = [
  { symbol: 'PYUSD', pharosId: 'pyusd-paypal' },
  { symbol: 'crvUSD', pharosId: 'crvusd-curve' },
];

test('keywords: symbol and issuer from the Pharos id; generic words dropped', () => {
  const k = tokenKeywords(coins);
  assert.deepEqual(k, [
    { token: 'PYUSD', words: ['pyusd', 'paypal'] },
    { token: 'crvUSD', words: ['crvusd', 'curve'] },
  ]);
  assert.deepEqual(tokenKeywords([{ symbol: 'USD', pharosId: 'usd-finance' }]), [
    { token: 'USD', words: [] },
  ]);
});

test('recent hack of a token issuer ≥ $100K or unknown amount → block', () => {
  const s = deterministicSignals({
    keywords: tokenKeywords(coins),
    hacks: [
      { date: now - 3 * day, name: 'PayPal PYUSD minter', amount: 5_000_000, technique: 'key compromise' },
    ],
    now,
    lookbackDays: 14,
  });
  assert.equal(s.verdict, 'block');
  assert.equal(s.items[0].token, 'PYUSD');
  assert.equal(s.items[0].impact, 'block');
  assert.match(s.items[0].url, /^https:\/\/defillama\.com\//);
});

test('small incident (< $100K) → downgrade; old incidents ignored; unrelated ignored', () => {
  const s = deterministicSignals({
    keywords: tokenKeywords(coins),
    hacks: [
      { date: now - 5 * day, name: 'Curve Finance (CowSwapBurner)', amount: 38_206 },
      { date: now - 30 * day, name: 'PayPal old', amount: 9_000_000 },
      { date: now - 1 * day, name: 'Gonka AI', amount: 1_050_000 },
    ],
    now,
    lookbackDays: 14,
  });
  assert.equal(s.verdict, 'downgrade');
  assert.equal(s.items.length, 1);
});

test('whole-word match only (curve ≠ curvetoken)', () => {
  const s = deterministicSignals({
    keywords: tokenKeywords(coins),
    hacks: [{ date: now - day, name: 'Curvetoken Labs', amount: 2_000_000 }],
    now,
    lookbackDays: 14,
  });
  assert.equal(s.verdict, 'neutral');
});

test('merge: the stricter verdict wins; LLM can only escalate deterministic findings', () => {
  assert.equal(mergeVerdict('neutral', 'block'), 'block');
  assert.equal(mergeVerdict('block', 'neutral'), 'block');
  assert.equal(mergeVerdict('downgrade', 'neutral'), 'downgrade');
  assert.equal(mergeVerdict('neutral', 'neutral'), 'neutral');
});
