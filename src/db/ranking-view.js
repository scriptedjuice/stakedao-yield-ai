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
              s.pool_tvl_usd, s.apy_effective, s.rewards_end, s.rewards_sustained_apy, s.rewards_runway_weeks, s.apy_next_epoch, s.bribes_weekly_usd, s.bribes_end, s.sources, r.worst_grade, r.flags, r.excluded_reason,
              r.near_miss
         FROM yield_snapshots s
         JOIN vaults v ON v.address = s.vault
         JOIN risk_assessments r ON r.run_id = s.run_id AND r.vault = s.vault
        WHERE s.run_id = ?`,
    )
    .all(run.id)
    .map((x) => ({
      ...x,
      near_miss: !!x.near_miss,
      flags: fromJson(x.flags, []),
      sources: fromJson(x.sources, {}),
    }));
  // сортировка по эффективному APY (временные награды — на оплаченный срок), при равенстве — TVL пула
  const eff = (x) => x.apy_effective ?? x.apy_entry;
  const byApy = (a, b) => eff(b) - eff(a) || (b.pool_tvl_usd ?? 0) - (a.pool_tvl_usd ?? 0);
  const top = rows.filter((x) => !x.excluded_reason && x.apy_entry > 0).sort(byApy);
  const watch = rows.filter((x) => x.excluded_reason && x.near_miss && x.apy_entry > 0).sort(byApy);
  const excluded = rows.filter((x) => x.excluded_reason || !(x.apy_entry > 0));
  // пулы Curve без волта StakeDao (миграция 007): отдельный список, без предложений перехода
  const curveOnly = db
    .prepare('SELECT * FROM curve_only_snapshots WHERE run_id = ? ORDER BY apy_total DESC')
    .all(run.id)
    .map((x) => ({ ...x, rewards: fromJson(x.rewards, []), flags: fromJson(x.flags, []) }));
  return { run: { ...run, sources: fromJson(run.sources, {}) }, top, watch, excluded, curveOnly };
}
