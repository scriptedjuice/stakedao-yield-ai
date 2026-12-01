import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { runCycle } from '../../src/pipeline/run.js';
import { loadConfig } from '../../src/config/index.js';
import { fixtureHttp, ALL_ROUTES } from '../helpers.js';

const { cfg } = loadConfig({ env: {} });

test('full cycle on fixtures: complete run, stable ranking with sources, persisted snapshots', async () => {
  const db = openDb(':memory:');
  const http = fixtureHttp(ALL_ROUTES);
  const r = await runCycle({ db, http, cfg, kind: 'manual' });
  assert.equal(r.status, 'complete');
  assert.ok(r.ranking.top.length >= 3, `top ${r.ranking.top.length}`); // на фикстуре 25 стейбл-волтов, C+ пропускает 4
  for (const x of r.ranking.top) {
    assert.ok(x.yield.total > 0);
    assert.equal(x.risk.excludedReason, null);
    assert.ok(x.risk.isStable);
    assert.ok(x.sources.stakedao > 0, 'source timestamp');
  }
  // нестейбл пулы (msETH/WETH) и пулы без оценки (evaUSDT/evaUSDC) — в «отсеяно»
  const excluded = new Map(r.ranking.excluded.map((e) => [e.name, e.reason]));
  assert.match(excluded.get('msETH/WETH'), /стейбл/);
  assert.match(excluded.get('evaUSDT/evaUSDC'), /оценк/);
  // сортировка по APY на вход
  const apys = r.ranking.top.map((x) => x.yield.total);
  assert.deepEqual(
    [...apys].sort((a, b) => b - a),
    apys,
  );

  const runRow = db.prepare('SELECT * FROM runs WHERE id = ?').get(r.runId);
  assert.equal(runRow.status, 'complete');
  const snaps = db.prepare('SELECT count(*) n FROM yield_snapshots WHERE run_id = ?').get(r.runId).n;
  assert.ok(snaps >= r.ranking.top.length);
  const risk = db
    .prepare('SELECT count(*) n FROM risk_assessments WHERE run_id = ? AND excluded_reason IS NOT NULL')
    .get(r.runId).n;
  assert.equal(risk, r.ranking.excluded.length);
  db.close();
});

test('LP price for valuation comes from one source (Curve gauge lpTokenPrice) for every vault', async () => {
  // 2026-12-01: StakeDao lpPriceInUsd PYUSD/crvUSD 1,00648 против Curve 1,00634 — при оценке свопа BOLD/USDC → PYUSD/crvUSD
  // стороны считались разными источниками, и своп выглядел прибыльным (+$0,79) при −$0,92 у кошелька (Rabby).
  const db = openDb(':memory:');
  const r = await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, kind: 'manual' });
  const withGauge = r.rows.filter((x) => x.gauge?.lpPrice > 0);
  assert.ok(withGauge.length > 5);
  for (const x of withGauge) assert.equal(x.vault.lpPrice, x.gauge.lpPrice, x.vault.name);
  assert.ok(
    r.rows.every((x) => x.vault.lpPriceStakedao !== undefined),
    'StakeDao price kept for reference',
  );
  db.close();
});

test('required source down → run incomplete, no ranking, failing source named', async () => {
  const db = openDb(':memory:');
  const http = fixtureHttp({ ...ALL_ROUTES, 'safety-grades': new Error('pharos: HTTP 503') });
  const r = await runCycle({ db, http, cfg, kind: 'manual' });
  assert.equal(r.status, 'incomplete');
  assert.equal(r.ranking, null);
  assert.equal(r.sources.pharos.status, 'down');
  assert.match(r.sources.pharos.error, /503/);
  db.close();
});

test('optional source down → still complete, marked degraded', async () => {
  const db = openDb(':memory:');
  const http = fixtureHttp({ ...ALL_ROUTES, 'curvedex/incentive_runway.json': new Error('HTTP 500') });
  const r = await runCycle({ db, http, cfg, kind: 'manual' });
  assert.equal(r.status, 'complete');
  assert.equal(r.sources.llamabox_runway.status, 'down');
  db.close();
});

test('llama.box cache.json down → Curve fallback keeps the run complete', async () => {
  const db = openDb(':memory:');
  const http = fixtureHttp({
    ...ALL_ROUTES,
    'curvedex/cache.json': new Error('timeout'),
    'getPools/all/ethereum': { data: { poolData: [] } },
    'getBaseApys/ethereum': { data: { baseApys: [] } },
  });
  const r = await runCycle({ db, http, cfg, kind: 'manual' });
  assert.equal(r.status, 'complete');
  assert.equal(r.sources.llamabox_or_curve_pools.via, 'curve');
  db.close();
});

test('weekly-refilled gauge reward keeps its current rate over the horizon, no guessing from past top-ups (BOLD/USDC)', async () => {
  const { buildRows } = await import('../../src/pipeline/run.js');
  const { yieldProfile } = await import('../../src/pipeline/proposals.js');
  const { effectiveApy } = await import('../../src/domain/switch-rule.js');
  const db = openDb(':memory:');
  const r = await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, kind: 'manual' });
  const bold = r.rows.find((x) => x.vault.name === 'BOLD/USDC');
  assert.ok(bold, 'BOLD/USDC in fixture');
  const now = Math.floor(Date.parse('2026-12-01T00:00:00Z') / 1000);
  const plain = effectiveApy(yieldProfile(bold, 10_000, now));
  // те же данные + сведения о регулярности награды BOLD
  const withRec = {
    ...bold,
    recurring: new Map([['BOLD', { recurring: true, medianWeekly: 5300, lastAmount: 49943 }]]),
  };
  const prof = yieldProfile(withRec, 10_000, now);
  const eff = effectiveApy(prof);
  assert.ok(eff > plain + 0.01, `${eff} vs ${plain}`);
  // решение 2026-12-01: награды докидывают эвристически, перекладка еженедельная — считаем по текущей ставке
  assert.ok(Math.abs(eff - prof.apy) < 0.002, `${eff} vs current ${prof.apy}`);
  const bigger = { ...bold, recurring: new Map([['BOLD', { recurring: true, medianWeekly: 99_999, lastAmount: 1 }]]) };
  assert.ok(Math.abs(effectiveApy(yieldProfile(bigger, 10_000, now)) - eff) < 1e-12, 'history does not matter');
  assert.ok(buildRows);
  db.close();
});
