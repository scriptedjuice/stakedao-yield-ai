import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { runsRepo } from '../../src/db/runs.js';
import { settingsRepo, defaultSettings } from '../../src/db/settings.js';
import { latestRanking } from '../../src/db/ranking-view.js';
import { loadConfig } from '../../src/config/index.js';
import { createBot } from '../../src/bot/index.js';
import { createOwners } from '../../src/bot/owners.js';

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

function harness(db, envIds = []) {
  const runs = runsRepo(db);
  const settings = settingsRepo(db, defaultSettings(cfg));
  const owners = createOwners({ settingsRepo: settings, envIds });
  const sent = [];
  const bot = createBot({
    token: '123:TEST',
    owners,
    botInfo: BOT_INFO,
    db,
    settingsRepo: settings,
    getRanking: () => latestRanking(db),
    getStatus: () => ({ run: runs.last(), lastComplete: runs.last('complete') }),
    runNow: async () => null,
    settings: () => settings.all(),
    positionUsd: 10_000,
  });
  bot.api.config.use(async (_p, method, payload) => {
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
  return { owners, sent, say };
}

test('no owner yet: a one-time pairing link binds the first chat that opens it', async () => {
  const db = openDb(':memory:');
  const h = harness(db);
  assert.equal(h.owners.hasOwner(), false);
  const code = h.owners.pairingCode();
  assert.match(code, /^[A-Za-z0-9_-]{16,64}$/);
  assert.equal(h.owners.link('b_bot'), `https://t.me/b_bot?start=${code}`);

  await h.say(7, '/top');
  await h.say(7, '/start wrong-code');
  assert.equal(h.sent.length, 0, 'strangers get no reply');

  await h.say(42, `/start ${code}`);
  assert.match(h.sent.at(-1).payload.text, /привязан/i);
  assert.ok(h.owners.isAllowed(42));
  assert.equal(h.owners.hasOwner(), true);

  await h.say(99, `/start ${code}`);
  assert.equal(h.sent.filter((s) => s.payload.chat_id === 99).length, 0, 'code is single-use');
  db.close();
});

test('owner survives restart (stored in DB); env ids are pre-authorized', async () => {
  const db = openDb(':memory:');
  const h1 = harness(db);
  await h1.say(42, `/start ${h1.owners.pairingCode()}`);
  const h2 = harness(db);
  assert.ok(h2.owners.isAllowed(42));
  assert.equal(h2.owners.pairingCode(), null, 'no new code once an owner exists');

  const h3 = harness(openDb(':memory:'), [555]);
  assert.ok(h3.owners.isAllowed(555));
  assert.equal(h3.owners.hasOwner(), true);
  db.close();
});

test('owner can create an invite link for another chat with /invite', async () => {
  const db = openDb(':memory:');
  const h = harness(db);
  await h.say(42, `/start ${h.owners.pairingCode()}`);
  await h.say(42, '/invite');
  const m = h.sent.at(-1).payload.text.match(/start=([A-Za-z0-9_-]+)/);
  assert.ok(m, 'invite link sent');
  await h.say(77, `/start ${m[1]}`);
  assert.ok(h.owners.isAllowed(77));
  db.close();
});
