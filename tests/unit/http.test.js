import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHttp, SourceError } from '../../src/lib/http.js';

function fakeFetch(responses) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {}), {
      status: r.status ?? 200,
    });
  };
  fn.calls = calls;
  return fn;
}

const sleeps = [];
const sleep = async (ms) => sleeps.push(ms);

test('returns data with source and fetched_at', async () => {
  const http = createHttp({ fetchImpl: fakeFetch([{ body: { a: 1 } }]), sleep, now: () => 1000 });
  const r = await http.json('https://x.test/a', { source: 'x' });
  assert.deepEqual(r, { data: { a: 1 }, source: 'x', fetched_at: 1000, status: 'ok' });
});

test('retries 4 times on network error, 429 and 5xx with 2–8 s pauses', async () => {
  sleeps.length = 0;
  const f = fakeFetch([
    new TypeError('fetch failed'),
    { status: 429 },
    { status: 503 },
    { body: { ok: true } },
  ]);
  const http = createHttp({ fetchImpl: f, sleep });
  const r = await http.json('https://x.test/b', { source: 'x' });
  assert.equal(r.data.ok, true);
  assert.equal(f.calls.length, 4);
  assert.equal(sleeps.length, 3);
  for (const s of sleeps) assert.ok(s >= 2000 && s <= 8000, `pause ${s}`);
});

test('gives up after 4 retries (5 attempts) with SourceError', async () => {
  const f = fakeFetch(Array.from({ length: 5 }, () => ({ status: 502 })));
  const http = createHttp({ fetchImpl: f, sleep });
  await assert.rejects(
    http.json('https://x.test/c', { source: 'curve' }),
    (e) => e instanceof SourceError && e.source === 'curve',
  );
  assert.equal(f.calls.length, 5);
});

test('does not retry 4xx (except 429)', async () => {
  const f = fakeFetch([{ status: 404 }]);
  const http = createHttp({ fetchImpl: f, sleep });
  await assert.rejects(http.json('https://x.test/d', { source: 'x' }), /HTTP 404/);
  assert.equal(f.calls.length, 1);
});

test('invalid JSON is a source error', async () => {
  const http = createHttp({ fetchImpl: fakeFetch([{ body: 'not json' }]), sleep });
  await assert.rejects(http.json('https://x.test/e', { source: 'x' }), SourceError);
});
