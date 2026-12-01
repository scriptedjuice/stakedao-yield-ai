// Votemarket v2 (hub.stakedao.org, 2026-12-01): кампании живут на Arbitrum (chainId 42161), а гейджи — на Ethereum
// (gaugeChainId 1). Брайбы платятся голосующим veCRV, не LP: для LP они поддерживают вес гейджа → CRV-доход.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVotemarket } from '../../src/sources/votemarket.js';
import { fixture } from '../helpers.js';

const NOW = 1_796_124_000; // 2026-12-01 17:00 UTC
const lc = (s) => s.toLowerCase();

test('Votemarket: Ethereum gauges, current period only, weekly USD summed across campaigns', () => {
  const m = parseVotemarket(fixture('votemarket-campaigns.json'), NOW);
  const usg = m.get(lc('0x39b1df92f9485A73cAdF4846aBDe59eac0901A94')); // frxUSD/USG: USG + WFRAX
  assert.ok(usg);
  assert.equal(usg.campaigns, 2);
  assert.ok(Math.abs(usg.weeklyUsd - (2400 * 0.9932460240982455 + 1091.5 * 0.19319124621255904)) < 1e-6);
  assert.deepEqual(usg.tokens.sort(), ['USG', 'WFRAX']);
  assert.equal(usg.end, 1796860800);
  const usdt = m.get(lc('0x4e6bB6B7447B7B2Aa268C16AB87F4Bb48BF57939'));
  assert.equal(Math.round(usdt.weeklyUsd), 2332);
});

test('Votemarket: closed, ended or non-Ethereum gauges are ignored', () => {
  const raw = fixture('votemarket-campaigns.json');
  const m = parseVotemarket(raw, NOW);
  for (const c of raw.campaigns.filter((c) => c.gaugeChainId !== 1)) {
    const other = raw.campaigns.filter((x) => x.gaugeChainId === 1 && lc(x.gauge) === lc(c.gauge));
    if (!other.length) assert.ok(!m.has(lc(c.gauge)));
  }
  const closed = { campaigns: raw.campaigns.slice(0, 1).map((c) => ({ ...c, isClosed: true })) };
  assert.equal(parseVotemarket(closed, NOW).size, 0);
  assert.equal(parseVotemarket({ campaigns: raw.campaigns.slice(0, 1) }, 2_000_000_000).size, 0);
});

test('Votemarket: malformed payload → empty map (optional source)', () => {
  assert.equal(parseVotemarket({}, NOW).size, 0);
  assert.equal(parseVotemarket(null, NOW).size, 0);
});
