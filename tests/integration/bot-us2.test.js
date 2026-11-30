import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { runsRepo } from '../../src/db/runs.js';
import { settingsRepo, defaultSettings } from '../../src/db/settings.js';
import { walletsRepo } from '../../src/db/wallets.js';
import { proposalsRepo } from '../../src/db/proposals.js';
import { latestRanking } from '../../src/db/ranking-view.js';
import { loadConfig } from '../../src/config/index.js';
import { createBot } from '../../src/bot/index.js';
import { formatProposal } from '../../src/bot/format.js';
import { runCycle } from '../../src/pipeline/run.js';
import { runProposals } from '../../src/pipeline/proposals.js';
import { fixtureHttp, ALL_ROUTES } from '../helpers.js';

const { cfg } = loadConfig({ env: {} });
const BOT_INFO = {
  id: 1,
  is_bot: true,
  first_name: 'b',
  username: 'b_bot',
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
};
const W = '0x' + '1'.repeat(40);
const WC = '0x1111111111111111111111111111111111111111';

function harness(db) {
  const runs = runsRepo(db);
  const settings = settingsRepo(db, defaultSettings(cfg));
  const sent = [];
  const bot = createBot({
    token: '123:TEST',
    allowedChatIds: [42],
    botInfo: BOT_INFO,
    db,
    getRanking: () => latestRanking(db),
    getStatus: () => ({ run: runs.last(), lastComplete: runs.last('complete') }),
    runNow: async () => null,
    settingsRepo: settings,
    settings: () => settings.all(),
    positionUsd: 10_000,
    now: () => 1_796_100_000,
  });
  bot.api.config.use(async (_p, method, payload) => {
    sent.push({ method, payload });
    return {
      ok: true,
      result:
        method === 'answerCallbackQuery'
          ? true
          : { message_id: sent.length, date: 0, chat: { id: 42, type: 'private' } },
    };
  });
  let uid = 1;
  const msg = (text) => ({
    message_id: uid,
    date: 0,
    chat: { id: 42, type: 'private', first_name: 'u' },
    from: { id: 42, is_bot: false, first_name: 'u' },
    text,
    entities: text.startsWith('/')
      ? [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }]
      : [],
  });
  const say = (text) => bot.handleUpdate({ update_id: uid++, message: msg(text) });
  const click = (data) =>
    bot.handleUpdate({
      update_id: uid++,
      callback_query: {
        id: String(uid),
        from: { id: 42, is_bot: false, first_name: 'u' },
        chat_instance: 'x',
        data,
        message: msg('x'),
      },
    });
  const last = () => sent.filter((s) => s.method === 'sendMessage').at(-1)?.payload.text ?? '';
  return { bot, sent, say, click, last, settings };
}

test('/wallet add|list|rm with checksum validation (read-only addresses)', async () => {
  const db = openDb(':memory:');
  const h = harness(db);
  await h.say('/wallet add 0xnot-an-address');
  assert.match(h.last(), /Некорректный адрес/);
  await h.say(`/wallet add ${WC} main`);
  assert.match(h.last(), /Добавлен/);
  assert.equal(walletsRepo(db).active().length, 1);
  await h.say('/wallet list');
  assert.match(h.last(), /0x1111…1111/);
  assert.match(h.last(), /main/);
  await h.say(`/wallet rm ${WC}`);
  assert.equal(walletsRepo(db).active().length, 0);
  db.close();
});

test('/settings and /set validate keys and ranges; /pause and /resume', async () => {
  const db = openDb(':memory:');
  const h = harness(db);
  await h.say('/settings');
  assert.match(h.last(), /max_payback_days: 2/);
  await h.say('/set max_payback_days 3');
  assert.equal(h.settings.all().max_payback_days, 3);
  await h.say('/set max_payback_days -1');
  assert.match(h.last(), /недопустимое/);
  await h.say('/set min_pharos_grade B');
  assert.equal(h.settings.all().min_pharos_grade, 'B');
  await h.say('/pause 6');
  assert.equal(h.settings.all().notifications_paused_until, 1_796_100_000 + 6 * 3600);
  await h.say('/resume');
  assert.equal(h.settings.all().notifications_paused_until, 0);
  db.close();
});

async function withProposal(db) {
  const settings = defaultSettings(cfg);
  const cycle = await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, settings, kind: 'manual' });
  walletsRepo(db).add(W, 42);
  const from = cycle.rows.find((r) => r.vault.name === 'USDT/crvUSD');
  const E18 = 10n ** 18n;
  const notified = [];
  await runProposals({
    db,
    cfg,
    settings,
    cycle,
    deps: {
      now: () => 1_796_100_000,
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
      gasPriceWei: async () => 3n * 10n ** 9n,
      notify: async (p, ctx) => notified.push({ p, ctx }),
      alert: async () => {},
    },
  });
  return notified[0];
}

test('proposal message follows the contract: numbers from the proposal, research not done, disclaimer', async () => {
  const db = openDb(':memory:');
  const n = await withProposal(db);
  assert.ok(n, 'proposal created');
  const { text, keyboard } = formatProposal(n.p, n.ctx);
  assert.match(text, /Переход: .+ → .+/);
  assert.match(text, /правило: (доходность|своп с прибылью)/);
  assert.match(text, /APY: [\d.]+% → [\d.]+%/);
  assert.match(text, /окупаемость/);
  assert.match(text, /Риск: Pharos/);
  assert.match(text, /ресерч не выполнен/i);
  assert.match(text, /не инвестиционный совет/);
  assert.match(text, new RegExp(`${n.p.apy_to * 100 > 0 ? (n.p.apy_to * 100).toFixed(2) : ''}%`));
  const buttons = keyboard.inline_keyboard.flat().map((b) => b.text);
  assert.ok(buttons.some((b) => /Отклонить/.test(b)));
  assert.ok(buttons.some((b) => /Детали/.test(b)));
  db.close();
});

test('reject button moves proposal to rejected; /proposals lists it', async () => {
  const db = openDb(':memory:');
  const n = await withProposal(db);
  const h = harness(db);
  await h.click(`reject:${n.p.id}`);
  assert.equal(proposalsRepo(db).get(n.p.id).status, 'rejected');
  await h.click(`reject:${n.p.id}`); // повторно — без ошибки
  await h.say('/proposals');
  assert.match(h.last(), /rejected|отклонено/);
  db.close();
});
