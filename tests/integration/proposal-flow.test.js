import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { runCycle } from '../../src/pipeline/run.js';
import { runProposals } from '../../src/pipeline/proposals.js';
import { walletsRepo } from '../../src/db/wallets.js';
import { proposalsRepo } from '../../src/db/proposals.js';
import { loadConfig } from '../../src/config/index.js';
import { defaultSettings } from '../../src/db/settings.js';
import { fixtureHttp, ALL_ROUTES } from '../helpers.js';

const { cfg } = loadConfig({ env: {} });
const settings = defaultSettings(cfg);
const W = '0x' + '1'.repeat(40);
const E18 = 10n ** 18n;

async function setup() {
  const db = openDb(':memory:');
  const cycle = await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, settings, kind: 'manual' });
  walletsRepo(db).add(W, 42, 'main');
  // позиция в USDT/crvUSD (≈4.3 %); кандидаты выше по APY — в рейтинге фикстуры
  const from = cycle.rows.find((r) => r.vault.name === 'USDT/crvUSD');
  const shares = 100_000n * E18;
  const notified = [];
  const quotes = [];
  const deps = {
    now: () => 1_796_100_000,
    scanPositions: async () => [
      {
        wallet: W,
        vault: from.vault.address,
        kind: 'vault',
        tokenIn: from.vault.address,
        shares: shares.toString(),
        assets: shares.toString(),
        valueUsd: 100_000 * from.vault.lpPrice,
      },
    ],
    // своп теряет $10 из ~$100K стоимости, газ ~ $3
    quote: async (p) => {
      quotes.push(p);
      const to = cycle.rows.find((r) => r.vault.address === p.vaultOut);
      const valueIn = 100_000 * from.vault.lpPrice;
      const lpOut = (valueIn - 10) / to.vault.lpPrice;
      return {
        routeKind: 'route',
        amountOut: BigInt(Math.floor(lpOut * 1e6)) * 10n ** 12n + '',
        minAmountOut: '0',
        priceImpact: 0.0001,
        gas: 600_000n,
        tx: { to: '0xrouter', data: '0x', value: '0' },
        fetchedAt: 1_796_100_000,
      };
    },
    sharesToAssets: async (_vault, s) => BigInt(s),
    gasPriceWei: async () => 3n * 10n ** 9n, // 3 gwei
    notify: async (p) => notified.push(p),
    alert: async () => {},
  };
  return { db, cycle, deps, notified, quotes, from };
}

test('position → quotes for top candidates → one proposal sent with numbers from the rule', async () => {
  const { db, cycle, deps, notified, quotes, from } = await setup();
  const r = await runProposals({ db, cfg, settings, cycle, deps });
  assert.ok(quotes.length >= 1 && quotes.length <= settings.top_n_candidates);
  assert.ok(
    quotes.every((q) => q.vaultOut !== from.vault.address),
    'never quote into itself',
  );
  assert.equal(notified.length, 1);
  const p = notified[0];
  assert.equal(p.status, 'sent');
  assert.equal(p.from_vault, from.vault.address);
  assert.ok(['a_yield', 'b_swap_profit'].includes(p.rule));
  assert.ok(p.apy_to > p.apy_from || p.rule === 'b_swap_profit');
  assert.ok(p.payback_days === null || p.payback_days <= settings.max_payback_days);
  assert.ok(p.gain_30d_usd > 0);
  assert.equal(p.research_id, null, 'US3 research not yet attached');
  assert.equal(r.sent.length, 1);
  // данные сохранены
  const saved = proposalsRepo(db).get(p.id);
  assert.equal(saved.status, 'sent');
  assert.ok(saved.quote_id);
  db.close();
});

test('second run with unchanged conditions does not resend (SC-006)', async () => {
  const { db, cycle, deps, notified } = await setup();
  await runProposals({ db, cfg, settings, cycle, deps });
  await runProposals({ db, cfg, settings, cycle, deps });
  assert.equal(notified.length, 1);
  db.close();
});

test('no proposal when quotes lose too much (payback > 2 days and no swap profit)', async () => {
  const { db, cycle, deps, notified } = await setup();
  const base = deps.quote;
  deps.quote = async (p) => ({ ...(await base(p)), amountOut: '1' }); // почти всё теряется
  await runProposals({ db, cfg, settings, cycle, deps });
  assert.equal(notified.length, 0);
  db.close();
});

test('candidates are pre-filtered by effective APY: expiring rewards do not hide better organic yield', async () => {
  // Живой случай 2026-12-01: BOLD/USDC 21 % номинально, из них 18,8 % — награда гейджа до 03.12 (2 дня) → ~3,8 % эфф.
  const { db, cycle, deps, quotes, from } = await setup();
  const now = deps.now();
  from.vault = {
    ...from.vault,
    apr: { ...from.vault.apr, extras: 0.5, total: from.vault.apr.total + 0.5 },
    rewardsEnd: now + 2 * 86_400,
  };
  await runProposals({ db, cfg, settings: { ...settings, horizon_days: 30 }, cycle, deps });
  assert.ok(quotes.length > 0, 'candidates with higher effective APY are quoted');
  db.close();
});

test('huge risk premium = never quote a worse-grade vault (premium logic: unit tests select-candidates)', async () => {
  // позиция USDT/crvUSD (C+); с премией 1 (100 п.п. за ступень) кандидаты C/C- не котируются
  const b = await setup();
  await runProposals({
    db: b.db,
    cfg,
    settings: { ...settings, risk_premium_per_step: 1 },
    cycle: b.cycle,
    deps: b.deps,
  });
  const grades = b.quotes.map(
    (q) => b.cycle.rows.find((r) => r.vault.address === q.vaultOut).risk.worstGrade,
  );
  assert.ok(!grades.some((g) => g === 'C' || g === 'C-'), grades.join(','));
  b.db.close();
});

test('Enso credits: at most one quote per position per cycle', async () => {
  const { db, cycle, deps, quotes } = await setup();
  await runProposals({ db, cfg, settings: { ...settings, top_n_candidates: 5 }, cycle, deps });
  assert.equal(quotes.length, 1);
  db.close();
});

test('Enso credits: active proposal for the position → no new quotes', async () => {
  const { db, cycle, deps, quotes } = await setup();
  await runProposals({ db, cfg, settings, cycle, deps }); // предложение отправлено
  const n = quotes.length;
  await runProposals({ db, cfg, settings, cycle, deps });
  assert.equal(quotes.length, n);
  db.close();
});

test('Enso credits: the same pair is not re-quoted within 6 h when the position barely changed', async () => {
  const { db, cycle, deps, quotes } = await setup();
  const base = deps.quote;
  deps.quote = async (p) => ({ ...(await base(p)), amountOut: '1' }); // невыгодно → предложения нет
  await runProposals({ db, cfg, settings, cycle, deps });
  assert.equal(quotes.length, 1);
  await runProposals({ db, cfg, settings, cycle, deps }); // через «час» — та же пара в кэше
  assert.equal(quotes.length, 1, 'cached pair skipped');
  const t = deps.now();
  deps.now = () => t + 7 * 3600; // прошло 7 ч
  await runProposals({ db, cfg, settings, cycle, deps });
  assert.equal(quotes.length, 2);
  db.close();
});

test('Enso credits: hourly cycle asks Enso for a light quote', async () => {
  const { db, cycle, deps, quotes } = await setup();
  await runProposals({ db, cfg, settings, cycle, deps });
  assert.equal(quotes[0].effort, 'light');
  db.close();
});

test('no wallets → nothing scanned', async () => {
  const db = openDb(':memory:');
  const cycle = await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, settings, kind: 'manual' });
  let scanned = false;
  const r = await runProposals({
    db,
    cfg,
    settings,
    cycle,
    deps: {
      scanPositions: async () => ((scanned = true), []),
      notify: async () => {},
      alert: async () => {},
    },
  });
  assert.equal(scanned, false);
  assert.deepEqual(r.sent, []);
  db.close();
});

test('position in an excluded vault (killed gauge/depeg) raises an urgent alert', async () => {
  const { db, cycle, deps } = await setup();
  const bad = cycle.rows.find((r) => r.vault.name === 'USDT/crvUSD');
  bad.risk = { ...bad.risk, flags: [...bad.risk.flags, 'depeg'], excludedReason: 'флаги: depeg' };
  const alerts = [];
  deps.alert = async (a) => alerts.push(a);
  await runProposals({ db, cfg, settings, cycle, deps });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'position_risk');
  assert.match(alerts[0].text, /депег/);
  db.close();
});

test('quote stores gas units and gas price for later calibration against the real transaction', async () => {
  const { db, cycle, deps } = await setup();
  await runProposals({ db, cfg, settings, cycle, deps });
  const q = db.prepare('SELECT gas_units, gas_price_wei FROM swap_quotes ORDER BY id DESC LIMIT 1').get();
  assert.equal(q.gas_units, '600000');
  assert.equal(q.gas_price_wei, String(3n * 10n ** 9n));
  db.close();
});

test('/positions data: the latest scan wins even when it found nothing (no stale positions)', async () => {
  const { positionsRepo } = await import('../../src/db/positions.js');
  const { db, cycle, deps } = await setup();
  await runProposals({ db, cfg, settings, cycle, deps }); // позиция найдена
  assert.equal(positionsRepo(db).latestFor([W]).length, 1);
  const cycle2 = await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, settings, kind: 'manual' });
  deps.scanPositions = async () => []; // позицию вывели
  await runProposals({ db, cfg, settings, cycle: cycle2, deps });
  const latest = positionsRepo(db).latestFor([W]);
  assert.equal(latest.length, 0, 'old positions are not shown after a scan that found nothing');
  assert.equal(positionsRepo(db).lastScan().runId, cycle2.runId);
  db.close();
});

test('manual swap detected: position moved into the proposed vault → proposal executed + report', async () => {
  const { db, cycle, deps, notified } = await setup();
  const alerts = [];
  deps.alert = async (a) => alerts.push(a);
  await runProposals({ db, cfg, settings, cycle, deps });
  const p = notified[0];
  const to = cycle.rows.find((r) => r.vault.address === p.to_vault);
  // пользователь сам перешёл (например, через сайт StakeDao)
  deps.scanPositions = async () => [
    {
      wallet: W,
      vault: to.vault.address,
      kind: 'vault',
      tokenIn: to.vault.address,
      shares: (99_000n * E18).toString(),
      assets: (99_000n * E18).toString(),
      valueUsd: 99_000 * to.vault.lpPrice,
    },
  ];
  const cycle2 = await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, settings, kind: 'manual' });
  await runProposals({ db, cfg, settings, cycle: cycle2, deps });
  assert.equal(proposalsRepo(db).get(p.id).status, 'executed');
  const ex = db.prepare('SELECT * FROM executions WHERE proposal_id = ?').get(p.id);
  assert.equal(ex.status, 'confirmed');
  assert.ok(ex.received_value_usd > 0);
  const rep = alerts.find((a) => a.kind === 'executed');
  assert.ok(rep, 'report sent');
  assert.match(rep.text, /выполнен/);
  db.close();
});

test('position gone and not in the target vault → proposal expires quietly', async () => {
  const { db, cycle, deps, notified } = await setup();
  await runProposals({ db, cfg, settings, cycle, deps });
  deps.scanPositions = async () => [];
  const cycle2 = await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, settings, kind: 'manual' });
  await runProposals({ db, cfg, settings, cycle: cycle2, deps });
  assert.equal(proposalsRepo(db).get(notified[0].id).status, 'expired');
  db.close();
});

test('held position APY drops sharply vs the last 24 h → alert once (not every cycle)', async () => {
  // Живой случай 2026-12-01: PYUSD/crvUSD 34 % → 10,8 % за ночь, уведомления не было
  const { db, cycle, deps } = await setup();
  const alerts = [];
  deps.alert = async (a) => alerts.push(a);
  delete deps.quote; // только скан позиций
  await runProposals({ db, cfg, settings, cycle, deps });
  const cut = async () => {
    const c = await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, settings, kind: 'manual' });
    const r = c.rows.find((x) => x.vault.name === 'USDT/crvUSD');
    r.vault = { ...r.vault, apr: { ...r.vault.apr, fees: 0.001, crv: 0.001, extras: 0, total: 0.002 } };
    return c;
  };
  await runProposals({ db, cfg, settings, cycle: await cut(), deps });
  const drop = alerts.filter((a) => a.kind === 'apy_drop');
  assert.equal(drop.length, 1);
  assert.match(drop[0].text, /USDT\/crvUSD/);
  assert.match(drop[0].text, /→ 0\.\d\d%/);
  await runProposals({ db, cfg, settings, cycle: await cut(), deps });
  assert.equal(alerts.filter((a) => a.kind === 'apy_drop').length, 1, 'deduped');
  db.close();
});
