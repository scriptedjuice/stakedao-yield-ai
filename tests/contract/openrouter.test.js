import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { settingsRepo, defaultSettings } from '../../src/db/settings.js';
import { loadConfig } from '../../src/config/index.js';
import { createOpenRouter, LlmUnavailableError } from '../../src/research/openrouter.js';

const { cfg } = loadConfig({ env: {} });
const completion = (content) => ({
  id: 'x',
  model: 'm',
  choices: [{ message: { role: 'assistant', content } }],
});

function http(handlers) {
  const calls = [];
  return {
    calls,
    now: () => 1_796_100_000,
    async json(url, opts) {
      calls.push({ url, model: opts.body?.model, headers: opts.headers, body: opts.body });
      const h = handlers.shift();
      if (h instanceof Error) throw h;
      return { data: h, source: 'openrouter', fetched_at: 1 };
    },
  };
}

test('chat completion with strict json_schema, key in Authorization header', async () => {
  const db = openDb(':memory:');
  const h = http([completion('{"a":1}')]);
  const llm = createOpenRouter({
    http: h,
    key: 'KEY',
    models: ['m1:free'],
    settingsRepo: settingsRepo(db, defaultSettings(cfg)),
    maxPerDay: 40,
  });
  const r = await llm.chatJson({ system: 's', user: 'u', schema: { type: 'object' } });
  assert.equal(r.content, '{"a":1}');
  assert.equal(r.model, 'm1:free');
  assert.equal(h.calls[0].headers.authorization, 'Bearer KEY');
  assert.equal(h.calls[0].body.response_format.type, 'json_schema');
  assert.equal(h.calls[0].body.response_format.json_schema.strict, true);
  assert.ok(!h.calls[0].url.includes('KEY'));
  db.close();
});

test('falls back to the next model on 429 / provider error', async () => {
  const db = openDb(':memory:');
  const h = http([
    Object.assign(new Error('openrouter: HTTP 429'), { status: 429 }),
    completion('{"ok":true}'),
  ]);
  const llm = createOpenRouter({
    http: h,
    key: 'K',
    models: ['ultra:free', 'super:free'],
    settingsRepo: settingsRepo(db, defaultSettings(cfg)),
    maxPerDay: 40,
  });
  const r = await llm.chatJson({ system: 's', user: 'u', schema: {} });
  assert.deepEqual(
    h.calls.map((c) => c.model),
    ['ultra:free', 'super:free'],
  );
  assert.equal(r.model, 'super:free');
  db.close();
});

test('error body inside a 200 response also falls back', async () => {
  const db = openDb(':memory:');
  const h = http([{ error: { code: 429, message: 'rate-limited upstream' } }, completion('{}')]);
  const llm = createOpenRouter({
    http: h,
    key: 'K',
    models: ['a:free', 'b:free'],
    settingsRepo: settingsRepo(db, defaultSettings(cfg)),
    maxPerDay: 40,
  });
  assert.equal((await llm.chatJson({ system: 's', user: 'u', schema: {} })).model, 'b:free');
  db.close();
});

test('all models failing → LlmUnavailableError; daily cap counts every attempt', async () => {
  const db = openDb(':memory:');
  const s = settingsRepo(db, defaultSettings(cfg));
  const fail = () => Object.assign(new Error('HTTP 503'), { status: 503 });
  const llm = createOpenRouter({
    http: http([fail(), fail()]),
    key: 'K',
    models: ['a', 'b'],
    settingsRepo: s,
    maxPerDay: 3,
  });
  await assert.rejects(llm.chatJson({ system: 's', user: 'u', schema: {} }), LlmUnavailableError);
  assert.equal(llm.usedToday(), 2);
  const llm2 = createOpenRouter({
    http: http([completion('{}'), completion('{}')]),
    key: 'K',
    models: ['a'],
    settingsRepo: s,
    maxPerDay: 3,
  });
  await llm2.chatJson({ system: 's', user: 'u', schema: {} });
  await assert.rejects(llm2.chatJson({ system: 's', user: 'u', schema: {} }), /лимит/);
  db.close();
});
