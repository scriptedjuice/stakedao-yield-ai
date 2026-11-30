import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { runCycle } from '../../src/pipeline/run.js';
import { runProposals } from '../../src/pipeline/proposals.js';
import { refreshProposal } from '../../src/pipeline/refresh.js';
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
  walletsRepo(db).add(W, 42);
  const from = cycle.rows.find((r) => r.vault.name === 'USDT/crvUSD');
  let lossUsd = 10;
  const shares = 100_000n * E18;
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
    quote: async (p) => {
      const to = cycle.rows.find((r) => r.vault.address === p.vaultOut);
      const lpOut = (100_000 * from.vault.lpPrice - lossUsd) / to.vault.lpPrice;
      return {
        routeKind: 'route',
        amountOut: BigInt(Math.floor(lpOut * 1e6)) * 10n ** 12n + '',
        minAmountOut: '0',
        priceImpact: 0.0001,
        gas: 600_000n,
        tx: { to: '0xr', data: '0x', value: '0' },
      };
    },
    gasPriceWei: async () => 3n * 10n ** 9n,
    notify: async () => {},
    alert: async () => {},
    setLoss: (v) => (lossUsd = v),
  };
  const r = await runProposals({ db, cfg, settings, cycle, deps });
  return { db, cycle, deps, proposal: r.sent[0] };
}

test('refresh re-reads the position, re-quotes and updates the proposal numbers when still profitable', async () => {
  const { db, cycle, deps, proposal } = await setup();
  deps.setLoss(2); // своп подешевел
  const r = await refreshProposal({ db, settings, cycle, proposalId: proposal.id, deps });
  assert.equal(r.ok, true);
  assert.equal(r.ev.pass, true);
  const after = proposalsRepo(db).get(proposal.id);
  assert.notEqual(after.quote_id, proposal.quote_id, 'new quote stored');
  assert.ok(after.gain_30d_usd > proposal.gain_30d_usd, 'numbers updated');
  assert.equal(after.status, 'sent');
  db.close();
});

test('refresh reports reasons and keeps the old numbers when no longer profitable', async () => {
  const { db, cycle, deps, proposal } = await setup();
  deps.setLoss(5_000); // своп стал дорогим
  const r = await refreshProposal({ db, settings, cycle, proposalId: proposal.id, deps });
  assert.equal(r.ok, true);
  assert.equal(r.ev.pass, false);
  assert.ok(r.ev.reasons.length > 0);
  const after = proposalsRepo(db).get(proposal.id);
  assert.equal(after.gain_30d_usd, proposal.gain_30d_usd);
  db.close();
});

test('refresh of a closed proposal or a vanished position explains why', async () => {
  const { db, cycle, deps, proposal } = await setup();
  proposalsRepo(db).transition(proposal.id, 'rejected');
  let r = await refreshProposal({ db, settings, cycle, proposalId: proposal.id, deps });
  assert.equal(r.ok, false);
  assert.match(r.reason, /отклонено/);

  const s2 = await setup();
  s2.deps.scanPositions = async () => [];
  r = await refreshProposal({
    db: s2.db,
    settings,
    cycle: s2.cycle,
    proposalId: s2.proposal.id,
    deps: s2.deps,
  });
  assert.equal(r.ok, false);
  assert.match(r.reason, /позиц/);
  db.close();
  s2.db.close();
});

test('refresh button asks Enso for a light quote (≈220 credits; full quote cost 599 on 2026-12-01)', async () => {
  const { db, cycle, deps, proposal } = await setup();
  const seen = [];
  const base = deps.quote;
  deps.quote = async (p) => (seen.push(p.effort), base(p));
  await refreshProposal({ db, settings, cycle, proposalId: proposal.id, deps });
  assert.deepEqual(seen, ['light']);
  db.close();
});
