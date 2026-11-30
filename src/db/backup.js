// @ts-check
// Резервные копии и восстановление базы (отключение света на Raspberry Pi, запрос 2026-12-01).
// Копия — онлайн-бэкап SQLite (согласованный снимок без остановки), раз в сутки и при старте, хранится keep штук.
// При старте база проверяется (PRAGMA quick_check); повреждённая переименовывается и восстанавливается из новейшей
// копии; копий нет — начинаем с чистой базы, а не падаем (бот привяжется заново ссылкой из консоли).
import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, renameSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { openDb } from './index.js';

const NAME = /^app-(\d{4}-\d{2}-\d{2})\.db$/;

/** Копии, новые первыми. */
export function listBackups(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => NAME.test(f))
    .sort()
    .reverse()
    .map((f) => join(dir, f));
}

/** Онлайн-копия базы в dir/app-YYYY-MM-DD.db (одна на сутки), старые сверх keep удаляются. */
export async function backupDb(db, dir, now = Math.floor(Date.now() / 1000), keep = 7) {
  mkdirSync(dir, { recursive: true });
  const day = new Date(now * 1000).toISOString().slice(0, 10);
  const path = join(dir, `app-${day}.db`);
  const tmp = `${path}.tmp`;
  await sqliteBackup(db, tmp);
  renameSync(tmp, path); // атомарно: обрыв питания не оставит полукопию под рабочим именем
  for (const old of listBackups(dir).slice(keep)) rmSync(old, { force: true });
  return path;
}

function healthy(path) {
  let db;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    return db.prepare('PRAGMA quick_check').get()?.quick_check === 'ok';
  } catch {
    return false;
  } finally {
    try {
      db?.close(); // иначе файл остаётся занят (Windows: EBUSY при переименовании)
    } catch {
      /* уже закрыта */
    }
  }
}

/**
 * Открыть базу с проверкой целостности; при повреждении — восстановить из копии.
 * @returns {{ db: import('./index.js').Db, restoredFrom: string|null, reset: boolean }}
 */
export function openDbSafe(path, backupsDir, log) {
  if (!existsSync(path) || healthy(path)) return { db: openDb(path), restoredFrom: null, reset: false };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  mkdirSync(dirname(path), { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(path + suffix)) renameSync(path + suffix, `${path}.corrupt-${stamp}${suffix}`);
  }
  const good = listBackups(backupsDir).find((b) => healthy(b));
  if (good) {
    copyFileSync(good, path);
    log?.error({ from: good }, 'база повреждена — восстановлена из резервной копии');
    return { db: openDb(path), restoredFrom: good, reset: false };
  }
  log?.error('база повреждена, резервных копий нет — начинаю с чистой базы');
  return { db: openDb(path), restoredFrom: null, reset: true };
}
