// HTTP API страницы подписи (contracts/http-api.md): ссылка с токеном → предложение → свежая котировка с approve на
// точную сумму → подпись в кошельке пользователя → отслеживание транзакции → отчёт в Telegram. Ключей на сервере нет.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { runsRepo } from '../../src/db/runs.js';
import { runCycle } from '../../src/pipeline/run.js';
import { runProposals } from '../../src/pipeline/proposals.js';
import { walletsRepo } from '../../src/db/wallets.js';
import { proposalsRepo } from '../../src/db/proposals.js';
import { loadConfig } from '../../src/config/index.js';
import { defaultSettings } from '../../src/db/settings.js';
import { buildServer } from '../../src/web/server.js';
import { issueLink } from '../../src/web/auth.js';
import { refreshProposal } from '../../src/pipeline/refresh.js';
import { fixtureHttp, ALL_ROUTES } from '../helpers.js';

const { cfg } = loadConfig({ env: {} });
const settings = defaultSettings(cfg);
const W = '0x' + '1'.repeat(40);
const OTHER = '0x' + '2'.repeat(40);
const E18 = 10n ** 18n;
const ROUTER = '0x' + 'e'.repeat(40);
const T0 = 1_796_100_000;

async function setup({ allowance = 0n, receipt = 'success', profitable = true } = {}) {
  const db = openDb(':memory:');
  const cycle = await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, settings, kind: 'manual' });
  walletsRepo(db).add(W, 42, 'main');
  const from = cycle.rows.find((r) => r.vault.name === 'USDT/crvUSD');
  const shares = 100_000n * E18;
  const pos = {
    wallet: W,
    vault: from.vault.address,
    kind: 'vault',
    tokenIn: from.vault.address,
    shares: shares.toString(),
    assets: shares.toString(),
    valueUsd: 100_000 * from.vault.lpPrice,
  };
  let lose = profitable ? 10 : 99_000;
  const quotes = [];
  const chain = {
    now: () => T0,
    scanPositions: async () => [pos],
    quote: async (p) => {
      quotes.push(p);
      const to = cycle.rows.find((r) => r.vault.address === p.vaultOut);
      const lpOut = (pos.valueUsd - lose) / to.vault.lpPrice;
      return {
        routeKind: 'route',
        amountOut: BigInt(Math.floor(lpOut * 1e6)) * 10n ** 12n + '',
        minAmountOut: '1',
        priceImpact: 0.0001,
        gas: 600_000n,
        tx: { to: ROUTER, data: '0xabcdef', value: '0' },
        fetchedAt: T0,
      };
    },
    sharesToAssets: async (_v, s) => BigInt(s),
    gasPriceWei: async () => 3n * 10n ** 9n,
  };
  const notified = [];
  await runProposals({
    db,
    cfg,
    settings,
    cycle,
    deps: { ...chain, notify: async (p) => notified.push(p), alert: async () => {} },
  });
  const p = notified[0];
  const alerts = [];
  const settled = [];
  let release;
  const receiptDone = new Promise((r) => (release = r));
  const app = buildServer({
    runs: runsRepo(db),
    signing: {
      db,
      now: () => T0 + 60,
      refresh: (id, o) => refreshProposal({ db, settings, cycle, proposalId: id, deps: chain, ...o }),
      allowance: async () => allowance,
      waitReceipt: async (hash) => {
        await receiptDone;
        return { status: receipt, transactionHash: hash };
      },
      onSettled: async (s) => {
        settled.push(s);
      },
      alert: async (a) => alerts.push(a),
      chatOf: () => 42,
    },
  });
  const url = issueLink(db, p.id, 'https://bot.example', T0);
  const token = new URL(url).searchParams.get('t');
  const h = { 'x-proposal-token': token };
  const call = (method, path, body, headers = h) =>
    app.inject({ method, url: path, headers, ...(body ? { payload: body } : {}) });
  return {
    db, app, p, token, url, call, alerts, settled, quotes, release,
    setLose: (x) => (lose = x),
    close: async () => (await app.close(), db.close()),
  };
}

test('link: /app?p=&t= with a token whose hash (only) is stored on the proposal', async () => {
  const s = await setup();
  assert.match(s.url, new RegExp(`^https://bot\\.example/app\\?p=${s.p.id}&t=`));
  const row = proposalsRepo(s.db).get(s.p.id);
  assert.match(row.token_hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(row).includes(s.token));
  await s.close();
});

test('GET proposal: 401 without/with a wrong token, 404 unknown id, 200 with the contract fields', async () => {
  const s = await setup();
  assert.equal((await s.call('GET', `/api/proposals/${s.p.id}`, null, {})).statusCode, 401);
  assert.equal(
    (await s.call('GET', `/api/proposals/${s.p.id}`, null, { 'x-proposal-token': 'nope' })).statusCode,
    401,
  );
  assert.equal((await s.call('GET', '/api/proposals/9999')).statusCode, 404);
  const r = await s.call('GET', `/api/proposals/${s.p.id}`);
  assert.equal(r.statusCode, 200);
  const j = r.json();
  assert.equal(j.id, s.p.id);
  assert.equal(j.status, 'sent');
  assert.equal(j.wallet, W);
  assert.equal(j.from.name, 'USDT/crvUSD');
  assert.ok(j.to.name && j.to.apy > 0 && j.to.risk);
  assert.ok(j.value_in_usd > 0 && j.gain_30d_usd > 0);
  await s.close();
});

test('link expires with the proposal', async () => {
  const s = await setup();
  s.db.prepare('UPDATE proposals SET expires_at = ? WHERE id = ?').run(T0, s.p.id);
  assert.equal((await s.call('GET', `/api/proposals/${s.p.id}`)).statusCode, 401);
  await s.close();
});

test('quote: another wallet → 422 wallet_mismatch, nothing quoted', async () => {
  const s = await setup();
  const n = s.quotes.length;
  const r = await s.call('POST', `/api/proposals/${s.p.id}/quote`, { wallet: OTHER });
  assert.equal(r.statusCode, 422);
  assert.equal(r.json().error, 'wallet_mismatch');
  assert.equal(s.quotes.length, n);
  await s.close();
});

test('quote: fresh precise Enso quote, rule re-checked, status signing, approve for the exact amount to the router', async () => {
  const s = await setup({ allowance: 0n });
  const r = await s.call('POST', `/api/proposals/${s.p.id}/quote`, { wallet: W.toUpperCase().replace('0X', '0x') });
  assert.equal(r.statusCode, 200);
  const j = r.json();
  assert.equal(j.status, 'signing');
  assert.equal(j.rule_passed, true);
  assert.equal(s.quotes.at(-1).effort, undefined, 'precise quote, not light');
  assert.deepEqual(j.tx, { to: ROUTER, data: '0xabcdef', value: '0' });
  assert.equal(j.approvals.length, 1);
  const a = j.approvals[0];
  assert.equal(a.spender, ROUTER);
  assert.equal(a.amount, (100_000n * E18).toString());
  // approve(spender, amount) — селектор 0x095ea7b3, адрес роутера и точная сумма
  assert.match(a.tx.data, /^0x095ea7b3/);
  assert.ok(a.tx.data.includes('e'.repeat(40)));
  assert.ok(a.tx.data.endsWith((100_000n * E18).toString(16).padStart(64, '0')));
  assert.equal(a.tx.to, a.token);
  assert.equal(proposalsRepo(s.db).get(s.p.id).status, 'signing');
  await s.close();
});

test('quote: enough allowance → no approve step', async () => {
  const s = await setup({ allowance: 10n ** 30n });
  const j = (await s.call('POST', `/api/proposals/${s.p.id}/quote`, { wallet: W })).json();
  assert.deepEqual(j.approvals, []);
  await s.close();
});

test('quote: no longer profitable → stale, no tx, warnings explain', async () => {
  const s = await setup();
  s.setLose(99_000);
  const r = await s.call('POST', `/api/proposals/${s.p.id}/quote`, { wallet: W });
  const j = r.json();
  assert.equal(j.status, 'stale');
  assert.equal(j.rule_passed, false);
  assert.equal(j.tx, undefined);
  assert.ok(j.warnings.length > 0);
  assert.equal(proposalsRepo(s.db).get(s.p.id).status, 'stale');
  await s.close();
});

test('submitted main → 202, submitted; receipt success → executed + report; reverted → failed', async () => {
  for (const receipt of ['success', 'reverted']) {
    const s = await setup({ receipt });
    assert.equal(
      (await s.call('POST', `/api/proposals/${s.p.id}/submitted`, { kind: 'main', hash: '0x' + 'a'.repeat(64) }))
        .statusCode,
      409,
      'not signing yet',
    );
    await s.call('POST', `/api/proposals/${s.p.id}/quote`, { wallet: W });
    const bad = await s.call('POST', `/api/proposals/${s.p.id}/submitted`, { kind: 'main', hash: 'xyz' });
    assert.equal(bad.statusCode, 422);
    const hash = '0x' + 'a'.repeat(64);
    const r = await s.call('POST', `/api/proposals/${s.p.id}/submitted`, { kind: 'main', hash });
    assert.equal(r.statusCode, 202);
    assert.equal(proposalsRepo(s.db).get(s.p.id).status, 'submitted');
    s.release();
    await new Promise((r) => setTimeout(r, 20));
    const want = receipt === 'success' ? 'executed' : 'failed';
    assert.equal(proposalsRepo(s.db).get(s.p.id).status, want);
    const ex = s.db.prepare('SELECT * FROM executions WHERE proposal_id = ?').get(s.p.id);
    assert.equal(ex.tx_hash, hash);
    assert.equal(ex.status, receipt === 'success' ? 'confirmed' : 'failed');
    assert.equal(s.settled.length, 1);
    assert.equal(s.settled[0].status, want);
    await s.close();
  }
});

test('submitted approve is recorded, status stays signing', async () => {
  const s = await setup();
  await s.call('POST', `/api/proposals/${s.p.id}/quote`, { wallet: W });
  const r = await s.call('POST', `/api/proposals/${s.p.id}/submitted`, { kind: 'approve', hash: '0x' + 'b'.repeat(64) });
  assert.equal(r.statusCode, 202);
  assert.equal(proposalsRepo(s.db).get(s.p.id).status, 'signing');
  await s.close();
});

test('reject → rejected; afterwards quote is 409', async () => {
  const s = await setup();
  assert.equal((await s.call('POST', `/api/proposals/${s.p.id}/reject`)).statusCode, 200);
  assert.equal(proposalsRepo(s.db).get(s.p.id).status, 'rejected');
  assert.equal((await s.call('POST', `/api/proposals/${s.p.id}/quote`, { wallet: W })).statusCode, 409);
  await s.close();
});

test('static signing page and healthz', async () => {
  const s = await setup();
  const page = await s.app.inject({ method: 'GET', url: `/app?p=${s.p.id}&t=${s.token}` });
  assert.equal(page.statusCode, 200);
  assert.match(page.headers['content-type'], /text\/html/);
  assert.match(page.body, /app\.js/);
  const js = await s.app.inject({ method: 'GET', url: '/app/app.js' });
  assert.equal(js.statusCode, 200);
  assert.match(js.body, /eth_sendTransaction/);
  assert.equal((await s.app.inject({ method: 'GET', url: '/healthz' })).json().ok, true);
  await s.close();
});
