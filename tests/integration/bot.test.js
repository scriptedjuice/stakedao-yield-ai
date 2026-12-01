import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { runsRepo } from '../../src/db/runs.js';
import { latestRanking } from '../../src/db/ranking-view.js';
import { runCycle } from '../../src/pipeline/run.js';
import { loadConfig } from '../../src/config/index.js';
import { createBot } from '../../src/bot/index.js';
import { createScheduler } from '../../src/scheduler/index.js';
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

function harness(db, allowed = [42], runNow = async () => null) {
  const runs = runsRepo(db);
  const sent = [];
  const bot = createBot({
    token: '123:TEST',
    allowedChatIds: allowed,
    botInfo: BOT_INFO,
    getRanking: () => latestRanking(db),
    getStatus: () => ({ run: runs.last(), lastComplete: runs.last('complete') }),
    runNow,
    settings: () => ({ min_pharos_grade: 'C+' }),
    positionUsd: 10_000,
  });
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload });
    return {
      ok: true,
      result: { message_id: sent.length, date: 0, chat: { id: payload.chat_id, type: 'private' } },
    };
  });
  let uid = 1;
  const say = (chatId, text) =>
    bot.handleUpdate({
      update_id: uid++,
      message: {
        message_id: uid,
        date: 0,
        chat: { id: chatId, type: 'private', first_name: 'u' },
        from: { id: chatId, is_bot: false, first_name: 'u' },
        text,
        entities: text.startsWith('/')
          ? [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }]
          : [],
      },
    });
  return { bot, sent, say };
}

test('non-whitelisted chat gets no reply', async () => {
  const db = openDb(':memory:');
  const { sent, say } = harness(db);
  await say(7, '/top');
  assert.equal(sent.length, 0);
  db.close();
});

test('/top before any cycle and after a cycle on fixtures', async () => {
  const db = openDb(':memory:');
  const { sent, say } = harness(db);
  await say(42, '/top');
  assert.match(sent.at(-1).payload.text, /Ещё нет полного цикла/);

  await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, kind: 'manual' });
  await say(42, '/top 3');
  const text = sent.at(-1).payload.text;
  assert.equal(sent.at(-1).payload.parse_mode, 'HTML');
  assert.match(text, /Топ стейбл-волтов StakeDao/);
  assert.match(text, /1\. <a href="https:\/\/app\.stakedao\.org/);
  assert.ok(!/^4\. /m.test(text), 'limited to 3');
  assert.match(text, /Pharos C\+|Pharos A/);
  assert.match(text, /не инвестиционный совет/);
  db.close();
});

test('/top shows a separate near-miss block, not offered for switching', async () => {
  const db = openDb(':memory:');
  const { sent, say } = harness(db);
  await runCycle({
    db,
    http: fixtureHttp(ALL_ROUTES),
    cfg,
    kind: 'manual',
    settings: { min_pharos_grade: 'C' },
  });
  await say(42, '/top');
  const text = sent.at(-1).payload.text;
  const [main, watch] = text.split('На грани');
  assert.ok(watch, 'near-miss block present');
  assert.match(watch, /не для переходов/);
  assert.match(watch, / (C-|D)\*?( ·|<|$)/);
  const mainLines = main.split('\n').filter((l) => /^\d+\. /.test(l));
  assert.ok(!mainLines.some((l) => / · (C-|D)\*? · /.test(l)), 'main list has only grades ≥ C');
  db.close();
});

test('/status lists sources with required marker; incomplete run points to last complete data', async () => {
  const db = openDb(':memory:');
  const { sent, say } = harness(db);
  await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, kind: 'manual' });
  await runCycle({
    db,
    http: fixtureHttp({ ...ALL_ROUTES, 'safety-grades': new Error('HTTP 503') }),
    cfg,
    kind: 'manual',
  });
  await say(42, '/status');
  const text = sent.at(-1).payload.text;
  assert.match(text, /incomplete/);
  assert.match(text, /❌ pharos \(обяз\.\)/);
  assert.match(text, /Последние полные данные/);
  db.close();
});

test('/run has a 10 minute cooldown', async () => {
  const db = openDb(':memory:');
  let calls = 0;
  const { sent, say } = harness(db, [42], async () => ({ runId: ++calls, status: 'complete' }));
  await say(42, '/run');
  await say(42, '/run');
  assert.equal(calls, 1);
  assert.match(sent.at(-1).payload.text, /не чаще раза в 10 мин/);
  db.close();
});

test('scheduler does not overlap cycles', async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  let n = 0;
  const s = createScheduler({
    cfg,
    runCycle: async () => (n++, await gate, { runId: n, status: 'complete' }),
  });
  const a = s.trigger('hourly');
  const b = await s.trigger('manual');
  assert.equal(b, null);
  release();
  await a;
  assert.equal(n, 1);
});

test('/run reply says what is best now', async () => {
  const db = openDb(':memory:');
  await runCycle({ db, http: fixtureHttp(ALL_ROUTES), cfg, kind: 'manual' });
  const { sent, say } = harness(db, [42], async () => ({
    runId: 7,
    status: 'complete',
    proposals: { sent: [] },
  }));
  await say(42, '/run');
  const text = sent.at(-1).payload.text;
  assert.match(text, /Цикл #7: complete/);
  assert.match(text, /🏆 Лучшее сейчас:|✅ Ваша позиция|💡 Лучше вашей/);
  db.close();
});
