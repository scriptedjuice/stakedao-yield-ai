import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { settingsRepo, defaultSettings } from '../../src/db/settings.js';
import { loadConfig } from '../../src/config/index.js';
import { createNotifier } from '../../src/bot/alerts.js';

const { cfg } = loadConfig({ env: {} });

test('degradation alert is throttled to once per 6 hours; pause flag', async () => {
  const db = openDb(':memory:');
  const settings = settingsRepo(db, defaultSettings(cfg));
  const sent = [];
  let t = 1_000_000;
  const n = createNotifier({
    api: { sendMessage: async (chatId, text) => sent.push({ chatId, text }) },
    settingsRepo: settings,
    allowedChatIds: [42],
    now: () => t,
  });
  assert.equal(await n.degraded({ missingRequired: ['pharos'] }), true);
  assert.match(sent[0].text, /pharos/);
  t += 3600;
  assert.equal(await n.degraded({ missingRequired: ['pharos'] }), false);
  t += 6 * 3600;
  assert.equal(await n.degraded({ missingRequired: ['pharos'] }), true);
  assert.equal(sent.length, 2);

  assert.equal(n.isPaused(), false);
  settings.set('notifications_paused_until', t + 100);
  assert.equal(n.isPaused(), true);
  // внутренние ключи не попадают в пользовательские настройки
  assert.ok(!('_last_degraded_alert' in settings.all()));
  db.close();
});
