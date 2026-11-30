import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute, buildRouteUrl, buildBundle, quoteSwitch, NoRouteError } from '../../src/sources/enso.js';
import { fixture } from '../helpers.js';

const W = '0x' + '1'.repeat(40);
const A = '0x0f67c05a034fec0183ad74d3be42c8ba27f6c4c4';
const B = '0x8d7f1b3a2f0b9d4e1c5a6b7c8d9e0f1a2b3c4d5e';

// Фикстура — живой ответ Enso 2026-12-01: 1000 долей PYUSD/crvUSD → волт USDT/crvUSD (T048).
test('parses route: amounts as bigint strings, priceImpact bps → fraction, gas, tx', () => {
  const r = parseRoute(fixture('enso-route.json'));
  assert.equal(r.amountOut, '980230373215930351852');
  assert.equal(r.minAmountOut, '977289682096282560796');
  assert.equal(r.priceImpact, 0.0001); // 1 bps
  assert.equal(r.gas, 1835777n);
  assert.equal(r.tx.to, '0xf75584ef6673ad213a685a1b58cc0330b8ea22cf'); // роутер Enso
  assert.deepEqual(
    r.route.map((h) => h.action),
    ['redeem', 'redeem', 'deposit', 'deposit'],
  );
  assert.equal(r.route[0].protocol, 'stakedao-curve-vault-v2');
});

test('null priceImpact stays null; missing amountOut is rejected', () => {
  const raw = fixture('enso-route.json');
  assert.equal(parseRoute({ ...raw, priceImpact: null }).priceImpact, null);
  assert.throws(() => parseRoute({ ...raw, amountOut: null }), NoRouteError);
});

test('route URL: repeated array params, slippage in bps, router strategy, receiver = wallet', () => {
  const u = new URL(
    buildRouteUrl({ fromAddress: W, tokenIn: A, tokenOut: B, amountIn: '1000', slippageBps: 30 }),
  );
  assert.equal(u.pathname, '/api/v1/shortcuts/route');
  assert.equal(u.searchParams.get('chainId'), '1');
  assert.equal(u.searchParams.get('fromAddress'), W);
  assert.equal(u.searchParams.get('receiver'), W);
  assert.deepEqual(u.searchParams.getAll('tokenIn'), [A]);
  assert.deepEqual(u.searchParams.getAll('amountIn'), ['1000']);
  assert.equal(u.searchParams.get('slippage'), '30');
  assert.equal(u.searchParams.get('routingStrategy'), 'router');
  assert.ok(!u.search.includes('apikey'), 'key goes in the Authorization header, not the URL');
});

test('fallback bundle: redeem vault A → route LP A → LP B → deposit into vault B', () => {
  const b = buildBundle({
    wallet: W,
    vaultIn: A,
    lpIn: '0xaa',
    lpOut: '0xbb',
    vaultOut: B,
    shares: '5',
    slippageBps: 30,
  });
  assert.deepEqual(
    b.map((x) => x.action),
    ['redeem', 'route', 'deposit'],
  );
  assert.equal(b[0].args.primaryAddress, A);
  assert.deepEqual(b[1].args.amountIn, { useOutputOfCallAt: 0 });
  assert.equal(b[1].args.slippage, '30');
  assert.deepEqual(b[2].args.amountIn, { useOutputOfCallAt: 1 });
  assert.equal(b[2].args.primaryAddress, B);
});

test('quoteSwitch tries route, falls back to bundle on no-route, then manual', async () => {
  const calls = [];
  const http = {
    now: () => 1000,
    async json(url, opts) {
      calls.push(url.includes('/bundle') ? 'bundle' : 'route');
      assert.match(opts.headers.authorization, /^Bearer /);
      if (url.includes('/route')) throw Object.assign(new Error('enso: HTTP 400'), { status: 400 });
      return {
        data: { ...fixture('enso-route.json'), amountsOut: { [B]: '77' } },
        source: 'enso',
        fetched_at: 1000,
      };
    },
  };
  const q = await quoteSwitch(http, 'KEY', {
    wallet: W,
    vaultIn: A,
    lpIn: '0xaa',
    lpOut: '0xbb',
    vaultOut: B,
    shares: '5',
    slippageBps: 30,
  });
  assert.deepEqual(calls, ['route', 'bundle']);
  assert.equal(q.routeKind, 'bundle');
  assert.equal(q.amountOut, '77');

  const failAll = {
    now: () => 1,
    json: async () => Promise.reject(Object.assign(new Error('HTTP 400'), { status: 400 })),
  };
  const m = await quoteSwitch(failAll, 'KEY', {
    wallet: W,
    vaultIn: A,
    lpIn: '0xaa',
    lpOut: '0xbb',
    vaultOut: B,
    shares: '5',
    slippageBps: 30,
  });
  assert.equal(m.routeKind, 'manual');
  assert.equal(m.amountOut, null);
});

test('effort=light goes into the route URL; default effort is omitted', () => {
  const base = { fromAddress: W, tokenIn: A, tokenOut: B, amountIn: '1', slippageBps: 30 };
  assert.equal(new URL(buildRouteUrl({ ...base, effort: 'light' })).searchParams.get('effort'), 'light');
  assert.equal(new URL(buildRouteUrl(base)).searchParams.get('effort'), null);
});

test('quoteSwitch reports remaining Enso credits from response headers', async () => {
  const http = {
    now: () => 1,
    async json(url) {
      assert.match(url, /effort=light/);
      const r = { data: fixture('enso-route.json'), source: 'enso', fetched_at: 1 };
      Object.defineProperty(r, 'headers', {
        value: new Headers({ 'x-enso-credits-remaining': '93352', 'x-enso-credits-request': '220' }),
      });
      return r;
    },
  };
  const q = await quoteSwitch(http, 'KEY', {
    wallet: W,
    vaultIn: A,
    lpIn: '0xaa',
    lpOut: '0xbb',
    vaultOut: B,
    shares: '5',
    slippageBps: 30,
    effort: 'light',
  });
  assert.equal(q.creditsRemaining, 93352);
  assert.equal(q.creditsCost, 220);
});
