// US5: прогноз эпохи (вес гейджа в следующей эпохе), брайбы Votemarket, отчёты в среду и в четверг.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { runCycle } from '../../src/pipeline/run.js';
import { latestRanking } from '../../src/db/ranking-view.js';
import { forecastReport, actualReport } from '../../src/pipeline/epoch.js';
import { loadConfig } from '../../src/config/index.js';
import { fixtureHttp, fixture, ALL_ROUTES, VOTEMARKET_ROUTE } from '../helpers.js';

const { cfg } = loadConfig({ env: {} });
const USDT_GAUGE = '0x4e6bb6b7447b7b2aa268c16ab87f4bb48bf57939';

/** Curve getAllGauges, где вес гейджа USDT/crvUSD в следующей эпохе = factor × текущий. */
const gaugesWith = (factor) => () => {
  const d = structuredClone(fixture('curve-gauges.json'));
  for (const g of Object.values(d.data))
    if (String(g.gauge).toLowerCase() === USDT_GAUGE)
      g.gauge_controller.gauge_future_relative_weight = String(
        BigInt(g.gauge_controller.gauge_relative_weight) / BigInt(1 / factor),
      );
  return d;
};
const cycle = (db, kind, routes = {}) =>
  runCycle({ db, http: fixtureHttp({ ...ALL_ROUTES, ...routes }), cfg, kind });
const snap = (db, runId, name) =>
  db
    .prepare('SELECT s.* FROM yield_snapshots s JOIN vaults v ON v.address = s.vault WHERE s.run_id = ? AND v.name = ?')
    .get(runId, name);

test('every cycle stores the next-epoch APY; a gauge losing half its weight forecasts lower CRV (scenario 1)', async () => {
  const db = openDb(':memory:');
  const c = await cycle(db, 'hourly', { getAllGauges: gaugesWith(0.5) });
  const s = snap(db, c.runId, 'USDT/crvUSD');
  assert.ok(s.apy_next_epoch !== null, 'hourly run has a forecast too');
  // CRV-часть вдвое меньше: прогноз ниже ровно на половину CRV APY
  assert.ok(Math.abs(s.apy_entry - s.apy_next_epoch - s.apy_crv / 2) < 1e-9);
  const other = snap(db, c.runId, 'USDC/crvUSD');
  assert.ok(Math.abs(other.apy_entry - other.apy_next_epoch) < 0.001, 'unchanged weight → same APY');
  db.close();
});

test('weekly APY for decisions: CRV at the current weight until Thursday, the future weight after', async () => {
  const db = openDb(':memory:');
  const flat = await cycle(db, 'hourly');
  const cut = await cycle(db, 'hourly', { getAllGauges: gaugesWith(0.5) });
  const eff = (c) => snap(db, c.runId, 'USDT/crvUSD').apy_effective;
  assert.ok(eff(cut) < eff(flat), 'the drop after Thursday lowers the 7-day average');
  db.close();
});

test('Votemarket bribes are stored per vault and reach /top data; source down → cycle complete', async () => {
  const db = openDb(':memory:');
  const c = await cycle(db, 'hourly', VOTEMARKET_ROUTE);
  assert.equal(c.sources.votemarket.status, 'ok');
  const usg = latestRanking(db).top.find((x) => x.name === 'frxUSD/USG');
  assert.ok(Math.abs(usg.bribes_weekly_usd - (2400 * 0.9932460240982455 + 1091.5 * 0.19319124621255904)) < 0.01);
  assert.equal(usg.bribes_end, 1796860800);
  const plain = await cycle(db, 'hourly');
  assert.equal(plain.status, 'complete');
  assert.equal(plain.sources.votemarket.status, 'down');
  db.close();
});

test('Wednesday report: forecast for the new epoch, held positions first; Thursday: forecast vs actual', async () => {
  const db = openDb(':memory:');
  const f = await cycle(db, 'epoch_forecast', { getAllGauges: gaugesWith(0.5), ...VOTEMARKET_ROUTE });
  const held = new Set(['USDT/crvUSD']);
  const w = forecastReport(db, f.runId, { held });
  assert.match(w, /Прогноз на эпоху с 03\.12/);
  const line = w.split('\n').find((l) => /USDT\/crvUSD/.test(l));
  assert.match(line, /★/);
  assert.match(line, /4\.\d\d% → [23]\.\d\d%/);
  assert.match(w, /🗳/); // брайбы
  assert.match(w, /не инвестиционный совет/);

  const a = await cycle(db, 'epoch_actual', { getAllGauges: gaugesWith(0.5) });
  const t = actualReport(db, a.runId, { held });
  assert.match(t, /Новая эпоха/);
  assert.match(t.split('\n').find((l) => /USDT\/crvUSD/.test(l)), /прогноз [\d.]+% · факт [\d.]+%/);
  db.close();
});

test('Thursday report without a Wednesday forecast says so', async () => {
  const db = openDb(':memory:');
  const a = await cycle(db, 'epoch_actual');
  assert.match(actualReport(db, a.runId, { held: new Set() }), /прогноза не было/);
  db.close();
});

test('proposal message shows APY after Thursday weight change and target-gauge bribes', async () => {
  const { formatProposal } = await import('../../src/bot/format.js');
  const db = openDb(':memory:');
  const c = await cycle(db, 'hourly', VOTEMARKET_ROUTE);
  const from = c.rows.find((r) => r.vault.name === 'USDT/crvUSD');
  const to = c.rows.find((r) => r.vault.name === 'frxUSD/USG');
  const p = { id: 1, rule: 'a_yield', apy_from: 0.04, apy_to: 0.12, payback_days: 1, gain_30d_usd: 10, swap_pnl_usd: -2, risk_from: 'C+', risk_to: 'C', status: 'sent' };
  const { text } = formatProposal(p, {
    wallet: '0x' + '1'.repeat(40),
    fromRow: from,
    toRow: to,
    position: { valueUsd: 8000 },
    quote: { gas_usd: 2, value_in_usd: 8000, value_out_usd: 7999, route_kind: 'route' },
    cycleFinishedAt: 1_796_060_000,
  });
  assert.match(text, /🗓 после смены весов в чт: [\d.]+% → [\d.]+%/);
  assert.match(text, /🗳 брайбы гейджа \$3K\/нед до 10\.12/);
  assert.doesNotMatch(text, /\n\n\n/);
  db.close();
});
