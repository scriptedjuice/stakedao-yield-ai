// @ts-check
// Рейтинг последнего полного цикла из БД (для /top после перезапуска).
import { fromJson } from './index.js';

/** @param {import('./index.js').Db} db */
export function latestRanking(db) {
  const run = db.prepare("SELECT * FROM runs WHERE status = 'complete' ORDER BY id DESC LIMIT 1").get();
  if (!run) return null;
  const rows = db
    .prepare(
      `SELECT v.address, v.name, v.gauge, s.apy_entry, s.apy_total_stakedao, s.apy_total_llamabox, s.temporary_share, s.tvl_usd,
              s.rewards_runway_weeks, s.apy_next_epoch, s.sources, r.worst_grade, r.flags, r.excluded_reason
         FROM yield_snapshots s
         JOIN vaults v ON v.address = s.vault
         JOIN risk_assessments r ON r.run_id = s.run_id AND r.vault = s.vault
        WHERE s.run_id = ?`,
    )
    .all(run.id)
    .map((x) => ({ ...x, flags: fromJson(x.flags, []), sources: fromJson(x.sources, {}) }));
  const top = rows
    .filter((x) => !x.excluded_reason && x.apy_entry > 0)
    .sort((a, b) => b.apy_entry - a.apy_entry || b.tvl_usd - a.tvl_usd);
  const excluded = rows.filter((x) => x.excluded_reason || !(x.apy_entry > 0));
  return { run: { ...run, sources: fromJson(run.sources, {}) }, top, excluded };
}
