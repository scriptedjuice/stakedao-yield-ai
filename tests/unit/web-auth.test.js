// Ссылка на страницу подписи: случайный токен в URL, в БД — только его SHA-256 (data-model.md Proposal.token_hash).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mintToken, tokenMatches } from '../../src/web/auth.js';

test('token: random, url-safe, only the hash is meant for storage', () => {
  const a = mintToken();
  const b = mintToken();
  assert.notEqual(a.token, b.token);
  assert.match(a.token, /^[A-Za-z0-9_-]{32,}$/);
  assert.match(a.hash, /^[0-9a-f]{64}$/);
  assert.ok(!a.hash.includes(a.token));
});

test('token check: exact token only, constant-time compare, empty or missing → false', () => {
  const { token, hash } = mintToken();
  assert.equal(tokenMatches(token, hash), true);
  assert.equal(tokenMatches(token + 'x', hash), false);
  assert.equal(tokenMatches('', hash), false);
  assert.equal(tokenMatches(undefined, hash), false);
  assert.equal(tokenMatches(token, null), false);
});
