import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRatingsMap } from '../../src/sources/llamabox.js';
import { fixture } from '../helpers.js';

test('maps Ethereum token address → pharos id (lowercase)', () => {
  const m = parseRatingsMap(fixture('llamabox-ratings.json'));
  assert.equal(m.get('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'), 'usdc-circle');
  assert.equal(m.get('0xf939e0a03fb07f59a73314e73794be0e57ac1b4e'), 'crvusd-curve');
  for (const k of m.keys()) assert.equal(k, k.toLowerCase());
});

test('ignores other chains and tokens without pharos', () => {
  const m = parseRatingsMap({
    tokens: {
      ['0x' + 'a'.repeat(40)]: { address: '0x' + 'A'.repeat(40), chain: 'base', pharos: { id: 'a' } },
      ['0x' + 'b'.repeat(40)]: { address: '0x' + 'B'.repeat(40), chain: 'ethereum' },
      ['0x' + 'c'.repeat(40)]: { address: '0x' + 'C'.repeat(40), chain: 'ethereum', pharos: { id: 'c' } },
    },
  });
  assert.deepEqual([...m.entries()], [['0x' + 'c'.repeat(40), 'c']]);
});

test('tolerates null chain/address/pharos in real data (live run 2026-11-30)', () => {
  const m = parseRatingsMap({
    tokens: {
      '0xfa9a1e901085e269f6d428f79cd5252d8b919344': { address: null, chain: null, pharos: null },
      '0x00000000000000000000000000000000000000dd': { address: null, chain: 'ethereum', pharos: { id: 'd' } },
      '0x0d57436f2d39c0664c6f0f2e349229483f87ea38': {
        address: '0x0d57',
        chain: 'ethereum',
        pharos: { grade: 'B' },
      },
      '0x00000000000000000000000000000000000000ee': 'garbage',
    },
  });
  assert.deepEqual([...m.entries()], [['0x00000000000000000000000000000000000000dd', 'd']]);
});

test('payload without tokens is rejected', () => {
  assert.throws(() => parseRatingsMap({ foo: 1 }));
});
