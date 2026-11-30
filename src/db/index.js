// @ts-check
// SQLite через встроенный node:sqlite. Интерфейс узкий (prepare/exec/close/transaction), чтобы при необходимости
// заменить драйвер на better-sqlite3 (plan.md, «Риски»).
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

/** @param {string} path ':memory:' или путь к файлу */
export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // WAL + synchronous=FULL: каждая завершённая транзакция на диске до ответа — переживает внезапное отключение
  // питания Raspberry Pi (запрос 2026-12-01). Нагрузка на запись маленькая, цена FULL незаметна.
  db.exec(
    'PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;',
  );
  migrate(db);
  return db;
}

/** @param {DatabaseSync} db */
export function migrate(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)',
  );
  const done = new Set(
    db
      .prepare('SELECT name FROM schema_migrations')
      .all()
      .map((r) => r.name),
  );
  for (const f of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    if (done.has(f)) continue;
    transaction(db, () => {
      db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(
        f,
        Math.floor(Date.now() / 1000),
      );
    });
  }
}

/** @template T @param {DatabaseSync} db @param {() => T} fn @returns {T} */
export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const toJson = (v) => JSON.stringify(v ?? null);
export const fromJson = (s, fallback = null) => {
  if (s === null || s === undefined) return fallback;
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};

/** @typedef {DatabaseSync} Db */
