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
      '0x1': { address: '0xAA', chain: 'base', pharos: { id: 'a' } },
      '0x2': { address: '0xBB', chain: 'ethereum' },
      '0x3': { address: '0xCC', chain: 'ethereum', pharos: { id: 'c' } },
    },
  });
  assert.deepEqual([...m.entries()], [['0xcc', 'c']]);
});

test('payload without tokens is rejected', () => {
  assert.throws(() => parseRatingsMap({ foo: 1 }));
});
