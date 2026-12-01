import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedupeDecision } from '../../src/domain/dedupe.js';

const now = 1_800_000_000;
const settings = { dedupe_hours: 24 };
const prev = (o) => ({ status: 'sent', sent_at: now - 3600, gain_30d_usd: 100, ...o });

test('no previous proposal → send', () => {
  assert.deepEqual(dedupeDecision({ previous: [], gain30dUsd: 100, now, settings }), {
    send: true,
    expire: [],
  });
});

test('active sent/signing for the same pair → skip', () => {
  assert.equal(dedupeDecision({ previous: [prev({ id: 1 })], gain30dUsd: 300, now, settings }).send, false);
  assert.equal(
    dedupeDecision({ previous: [prev({ id: 1, status: 'signing' })], gain30dUsd: 300, now, settings }).send,
    false,
  );
});

test('active proposal older than dedupe window with changed gain → resend and expire the old one', () => {
  const d = dedupeDecision({
    previous: [prev({ id: 7, sent_at: now - 25 * 3600 })],
    gain30dUsd: 150,
    now,
    settings,
  });
  assert.deepEqual(d, { send: true, expire: [7] });
});

test('recently rejected/expired with gain changed < 20 % → skip; ≥ 20 % → send', () => {
  const p = [prev({ id: 2, status: 'rejected' })];
  assert.equal(dedupeDecision({ previous: p, gain30dUsd: 110, now, settings }).send, false);
  assert.equal(dedupeDecision({ previous: p, gain30dUsd: 130, now, settings }).send, true);
});

test('old history (outside window) does not block', () => {
  const p = [prev({ id: 3, status: 'rejected', sent_at: now - 48 * 3600 })];
  assert.equal(dedupeDecision({ previous: p, gain30dUsd: 100, now, settings }).send, true);
});
