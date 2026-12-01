// @ts-check
// RiskAssessment (data-model.md RiskAssessment.worst_grade, RiskAssessment.flags, RiskAssessment.excluded_reason).
import { toJson, fromJson } from './index.js';

/** @param {import('./index.js').Db} db */
export function riskRepo(db) {
  const ins = db.prepare(`INSERT OR REPLACE INTO risk_assessments
      (run_id, vault, coin_grades, worst_grade, flags, level, excluded_reason, near_miss)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  return {
    /** @param {number} runId @param {string} vault @param {ReturnType<typeof import('../domain/risk.js').assessRisk>} r */
    save(runId, vault, r) {
      ins.run(
        runId,
        vault,
        toJson(r.coinGrades),
        r.worstGrade,
        toJson(r.flags),
        r.level,
        r.excludedReason,
        r.nearMiss ? 1 : 0,
      );
    },
    of(runId, vault) {
      const r = db.prepare('SELECT * FROM risk_assessments WHERE run_id = ? AND vault = ?').get(runId, vault);
      return r ? { ...r, coin_grades: fromJson(r.coin_grades, []), flags: fromJson(r.flags, []) } : null;
    },
  };
}
