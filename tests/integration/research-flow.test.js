import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../../src/db/index.js';
import { runCycle } from '../../src/pipeline/run.js';
import { runProposals } from '../../src/pipeline/proposals.js';
import { walletsRepo } from '../../src/db/wallets.js';
import { proposalsRepo } from '../../src/db/proposals.js';
import { loadConfig } from '../../src/config/index.js';
import { defaultSettings } from '../../src/db/settings.js';
import { createResearcher } from '../../src/research/researcher.js';
import { LlmUnavailableError } from '../../src/research/openrouter.js';
import { createExplainer } from '../../src/research/explain.js';
import { fixtureHttp, ALL_ROUTES } from '../helpers.js';

const { cfg } = loadConfig({ env: {} });
const settings = defaultSettings(cfg);
const W = '0x' + '1'.repeat(40);
const E18 = 10n ** 18n;
const NOW = Date.parse('2026-12-01T00:00:00Z') / 1000;
const RSS = readFileSync(new URL('../fixtures/googlenews-pyusd.xml', import.meta.url), 'utf8');

/** HTTP для ресерча: лента новостей (text) и база взломов (json). */
function newsHttp(hacks = []) {
  const calls = { text: 0, json: 0 };
  return {
    calls,
    now: () => NOW,
    async text(url) {
      calls.text++;
      assert.match(url, /news\.google\.com\/rss\/search/);
      return { data: RSS, source: 'news', fetched_at: NOW };
    },
    async json(url) {
      calls.json++;
      assert.match(url, /api\.llama\.fi\/hacks/);
      return { data: hacks, source: 'defillama_hacks', fetched_at: NOW };
    },
  };
}

function fakeLlm(answer) {
  const llm = {
    calls: 0,
    async chatJson({ user }) {
      llm.calls++;
      if (answer instanceof Error) throw answer;
      // модель берёт первую ссылку из переданных данных
      const url = user.match(/https:\/\/news\.google\.com\/\S+/)[0];
      return {
        model: 'm:free',
        content: JSON.stringify({ ...answer, items: answer.items ? [{ ...answer.items[0], url }] : [] }),
      };
    },
  };
  return llm;
}

async function setup(researcher) {
  const db = openDb(':memory:');
  const cycle = await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, settings, kind: 'manual' });
  walletsRepo(db).add(W, 42);
  const from = cycle.rows.find((r) => r.vault.name === 'USDT/crvUSD');
  const notified = [];
  const alerts = [];
  const deps = {
    now: () => NOW,
    scanPositions: async () => [
      {
        wallet: W,
        vault: from.vault.address,
        kind: 'vault',
        tokenIn: from.vault.address,
        shares: (100_000n * E18).toString(),
        assets: (100_000n * E18).toString(),
        valueUsd: 100_000 * from.vault.lpPrice,
      },
    ],
    quote: async (p) => {
      const to = cycle.rows.find((r) => r.vault.address === p.vaultOut);
      const lpOut = (100_000 * from.vault.lpPrice - 10) / to.vault.lpPrice;
      return {
        routeKind: 'route',
        amountOut: BigInt(Math.floor(lpOut * 1e6)) * 10n ** 12n + '',
        minAmountOut: '0',
        priceImpact: 0.0001,
        gas: 600_000n,
        tx: { to: '0xr', data: '0x', value: '0' },
      };
    },
    gasPriceWei: async () => 10n ** 8n,
    notify: async (p, ctx) => notified.push({ p, ctx }),
    alert: async (a) => alerts.push(a),
    research: (args) => researcher(db).research(args),
  };
  return { db, cycle, deps, notified, alerts };
}

const mk = (http, llm) => (db) => createResearcher({ db, http, llm, cfg, now: () => NOW });

test('neutral research is attached to the proposal and shown in the message context', async () => {
  const llm = fakeLlm({
    verdict: 'neutral',
    summary: 'Значимых рисков не найдено.',
    items: [{ date: '2026-11-28', title: 't', token: 'PYUSD', impact: 'neutral' }],
  });
  const s = await setup(mk(newsHttp(), llm));
  await runProposals({ db: s.db, cfg, settings, cycle: s.cycle, deps: s.deps });
  assert.equal(s.notified.length, 1);
  const { p, ctx } = s.notified[0];
  assert.ok(p.research_id, 'research_id saved');
  assert.equal(ctx.research.verdict, 'neutral');
  assert.match(ctx.research.items[0].url, /news\.google\.com/);
  s.db.close();
});

test('block (recent issuer hack) → proposal blocked, alert sent, nothing notified — without asking the LLM', async () => {
  const hacks = [
    {
      date: NOW - 2 * 86_400,
      name: 'PayPal PYUSD bridge',
      amount: 3_000_000,
      chain: ['Ethereum'],
      source: 'https://example.org/h',
    },
  ];
  const llm = fakeLlm({ verdict: 'neutral', summary: '-', items: [] });
  const s = await setup(mk(newsHttp(hacks), llm));
  const r = await runProposals({ db: s.db, cfg, settings, cycle: s.cycle, deps: s.deps });
  assert.equal(s.notified.length, 0);
  assert.equal(s.alerts.length, 1);
  assert.match(s.alerts[0].text, /заблокировано|PayPal/);
  const all = s.db.prepare('SELECT * FROM proposals').all();
  assert.equal(all[0].status, 'blocked');
  assert.equal(r.sent.length, 0);
  assert.equal(llm.calls, 0, 'deterministic block does not spend LLM quota');
  s.db.close();
});

test('LLM unavailable → proposal still sent, research marked unavailable', async () => {
  const s = await setup(mk(newsHttp(), fakeLlm(new LlmUnavailableError('все модели недоступны'))));
  await runProposals({ db: s.db, cfg, settings, cycle: s.cycle, deps: s.deps });
  assert.equal(s.notified.length, 1);
  assert.equal(s.notified[0].ctx.research.verdict, 'unavailable');
  assert.equal(proposalsRepo(s.db).get(s.notified[0].p.id).status, 'sent');
  s.db.close();
});

test('research for the same tokens is cached for 12 h', async () => {
  const http = newsHttp();
  const llm = fakeLlm({ verdict: 'neutral', summary: 'ok', items: [] });
  const db = openDb(':memory:');
  const r = createResearcher({ db, http, llm, cfg, now: () => NOW });
  const toRow = {
    vault: { name: 'X' },
    risk: { coinGrades: [{ symbol: 'PYUSD', pharosId: 'pyusd-paypal' }] },
  };
  const a = await r.research({ toRow });
  const b = await r.research({ toRow });
  assert.equal(llm.calls, 1);
  assert.equal(a.researchId, b.researchId);
  assert.ok(http.calls.text >= 1);
  const textCalls = http.calls.text;
  await r.research({ toRow });
  assert.equal(http.calls.text, textCalls, 'news not refetched while cached');
  db.close();
});

test('proposal explains the choice: alternatives with reasons + neural-network summary (or template fallback)', async () => {
  const llm = {
    calls: [],
    async chatJson({ user, name }) {
      this.calls.push(name);
      if (name === 'research')
        return { model: 'm:free', content: JSON.stringify({ verdict: 'neutral', summary: 'ok', items: [] }) };
      // объяснение: модель пересказывает только наши числа
      const nums = user.match(/\d+\.\d+%/g) ?? [];
      return {
        model: 'm:free',
        content: JSON.stringify({
          summary: `Выбран лучший по выгоде вариант: ${nums[0] ?? ''} эфф. доходности.`,
        }),
      };
    },
  };
  const s = await setup((db) => createResearcher({ db, http: newsHttp(), llm, cfg, now: () => NOW }));
  s.deps.explain = (input) => createExplainer({ llm }).explain(input);
  await runProposals({ db: s.db, cfg, settings, cycle: s.cycle, deps: s.deps });
  const { ctx } = s.notified[0];
  assert.ok(ctx.rationale, 'rationale in message context');
  assert.ok(ctx.rationale.alternatives.length >= 1);
  assert.equal(ctx.rationale.alternatives[0].status, 'chosen');
  assert.match(ctx.rationale.text, /Выбран/);
  assert.equal(ctx.rationale.source, 'llm');
  assert.ok(llm.calls.includes('rationale'));

  // нейросеть недоступна → шаблон
  const s2 = await setup((db) => createResearcher({ db, http: newsHttp(), llm: null, cfg, now: () => NOW }));
  s2.deps.explain = (input) =>
    createExplainer({ llm: { chatJson: async () => Promise.reject(new Error('down')) } }).explain(input);
  await runProposals({ db: s2.db, cfg, settings, cycle: s2.cycle, deps: s2.deps });
  assert.equal(s2.notified[0].ctx.rationale.source, 'template');
  s.db.close();
  s2.db.close();
});
