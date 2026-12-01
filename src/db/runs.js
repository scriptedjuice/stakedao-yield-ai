// @ts-check
// Run: цикл сбора. Статусы: running → complete | incomplete | failed (data-model.md Run.status);
// sources — состояние каждого источника (data-model.md Run.sources).
import { toJson, fromJson } from './index.js';

const FINAL = new Set(['complete', 'incomplete', 'failed']);

/** @param {import('./index.js').Db} db */
export function runsRepo(db) {
  return {
    /** @param {'hourly'|'epoch_forecast'|'epoch_actual'|'manual'} kind */
    start(kind, now = Math.floor(Date.now() / 1000)) {
      const r = db
        .prepare("INSERT INTO runs (started_at, kind, status) VALUES (?, ?, 'running')")
        .run(now, kind);
      return Number(r.lastInsertRowid);
    },
    /** @param {number} id @param {'complete'|'incomplete'|'failed'} status @param {Record<string, any>} sources */
    finish(id, status, sources, now = Math.floor(Date.now() / 1000)) {
      if (!FINAL.has(status)) throw new Error(`недопустимый статус ${status}`);
      const r = db
        .prepare(
          "UPDATE runs SET status = ?, sources = ?, finished_at = ? WHERE id = ? AND status = 'running'",
        )
        .run(status, toJson(sources), now, id);
      if (r.changes !== 1) throw new Error(`run ${id} не в статусе running`);
    },
    get(id) {
      return decode(db.prepare('SELECT * FROM runs WHERE id = ?').get(id));
    },
    last(status) {
      const row = status
        ? db.prepare('SELECT * FROM runs WHERE status = ? ORDER BY id DESC LIMIT 1').get(status)
        : db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 1').get();
      return decode(row);
    },
    isRunning() {
      return !!db.prepare("SELECT 1 FROM runs WHERE status = 'running' LIMIT 1").get();
    },
    /** Незавершённые после падения процесса циклы помечаются failed. */
    failStale(now = Math.floor(Date.now() / 1000)) {
      db.prepare("UPDATE runs SET status = 'failed', finished_at = ? WHERE status = 'running'").run(now);
    },
  };
}

function decode(row) {
  return row ? { ...row, sources: fromJson(row.sources, {}) } : null;
}
