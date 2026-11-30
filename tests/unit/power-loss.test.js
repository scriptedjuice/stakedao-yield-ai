// Отключение света на Raspberry Pi (запрос пользователя 2026-12-01): база должна пережить обесточивание,
// повреждённая база — восстановиться из копии, неверное время после загрузки (у Pi нет RTC) — не ломать расписание.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../src/db/index.js';
import { backupDb, openDbSafe, listBackups } from '../../src/db/backup.js';
import { clockIsSane } from '../../src/lib/time.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'sya-'));

test('file database uses WAL with synchronous=FULL (committed data survives power loss)', () => {
  const dir = tmp();
  const db = openDb(join(dir, 'app.db'));
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  assert.equal(db.prepare('PRAGMA synchronous').get().synchronous, 2); // FULL
  db.close();
});

test('backup: consistent copy, newest first, old ones rotated', async () => {
  const dir = tmp();
  const db = openDb(join(dir, 'app.db'));
  db.prepare("INSERT INTO settings (key, value) VALUES ('_x', '1')").run();
  const bdir = join(dir, 'backups');
  for (let d = 1; d <= 9; d++) await backupDb(db, bdir, Date.parse(`2026-12-0${d}T03:00:00Z`) / 1000, 7);
  const list = listBackups(bdir);
  assert.equal(list.length, 7);
  assert.match(list[0], /app-2026-12-09\.db$/);
  const copy = openDb(list[0]);
  assert.equal(copy.prepare("SELECT value FROM settings WHERE key = '_x'").get().value, '1');
  copy.close();
  db.close();
});

test('corrupted database is restored from the newest backup on start', async () => {
  const dir = tmp();
  const path = join(dir, 'app.db');
  const bdir = join(dir, 'backups');
  const db = openDb(path);
  db.prepare("INSERT INTO settings (key, value) VALUES ('_owner', '42')").run();
  await backupDb(db, bdir, Date.parse('2026-12-01T03:00:00Z') / 1000, 7);
  db.close();
  writeFileSync(path, 'not a sqlite database, power was cut mid-write'.repeat(200));
  const r = openDbSafe(path, bdir);
  assert.ok(r.restoredFrom, 'restored');
  assert.equal(r.db.prepare("SELECT value FROM settings WHERE key = '_owner'").get().value, '42');
  assert.ok(
    readdirSync(dir).some((f) => f.startsWith('app.db.corrupt-')),
    'broken file kept for analysis',
  );
  r.db.close();
});

test('corrupted database without backups: start clean instead of crashing', () => {
  const dir = tmp();
  const path = join(dir, 'app.db');
  writeFileSync(path, 'garbage');
  const r = openDbSafe(path, join(dir, 'backups'));
  assert.equal(r.restoredFrom, null);
  assert.equal(r.reset, true);
  assert.ok(r.db.prepare('SELECT count(*) n FROM runs').get().n === 0);
  assert.ok(existsSync(path));
  r.db.close();
});

test('clock sanity after boot: not before the build year and not before the last saved run', () => {
  const last = Date.parse('2026-12-01T00:00:00Z') / 1000;
  assert.equal(clockIsSane(Date.parse('1970-01-01T00:01:00Z') / 1000, last), false);
  assert.equal(clockIsSane(last - 3600, last), false);
  assert.equal(clockIsSane(last + 60, last), true);
  assert.equal(clockIsSane(Date.parse('2026-12-02T00:00:00Z') / 1000, null), true);
});
