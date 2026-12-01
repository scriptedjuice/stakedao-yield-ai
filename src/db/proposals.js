// @ts-check
// Proposal (data-model.md Proposal.status, Proposal.token_hash, Proposal.expires_at) и разрешённые переходы статуса.

export const TRANSITIONS = {
  draft: ['blocked', 'sent'],
  // executed из sent/signing/stale — переход сделан пользователем вручную (обнаружен по кошельку, src/pipeline/reconcile.js)
  sent: ['rejected', 'expired', 'signing', 'stale', 'executed'],
  signing: ['stale', 'submitted', 'expired', 'rejected', 'executed'],
  stale: ['signing', 'expired', 'rejected', 'executed'],
  submitted: ['executed', 'failed'],
  blocked: [],
  rejected: [],
  expired: [],
  executed: [],
  failed: [],
};

export class TransitionError extends Error {}

/** @param {import('./index.js').Db} db */
export function proposalsRepo(db) {
  const ins =
    db.prepare(`INSERT INTO proposals (position_id, quote_id, from_vault, to_vault, rule, apy_from, apy_to, cost_usd,
      payback_days, gain_30d_usd, swap_pnl_usd, risk_from, risk_to, research_id, status, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?) RETURNING id`);
  const repo = {
    create(p) {
      return Number(
        ins.get(
          p.positionId,
          p.quoteId,
          p.fromVault,
          p.toVault,
          p.rule,
          p.apyFrom,
          p.apyTo,
          p.costUsd,
          p.paybackDays,
          p.gain30dUsd,
          p.swapPnlUsd,
          p.riskFrom,
          p.riskTo,
          p.researchId ?? null,
          p.expiresAt ?? null,
        ).id,
      );
    },
    get(id) {
      return db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) ?? null;
    },
    /** Переход статуса с проверкой допустимости. @param {Record<string, any>} [extra] */
    transition(id, to, now = Math.floor(Date.now() / 1000), extra = {}) {
      const p = repo.get(id);
      if (!p) throw new TransitionError(`предложение ${id} не найдено`);
      if (!TRANSITIONS[p.status]?.includes(to)) throw new TransitionError(`${p.status} → ${to} недопустимо`);
      const sets = ['status = ?'];
      const vals = [to];
      if (to === 'sent') (sets.push('sent_at = ?'), vals.push(now));
      if (['rejected', 'executed', 'failed', 'expired', 'blocked'].includes(to))
        (sets.push('decided_at = ?'), vals.push(now));
      for (const [k, v] of Object.entries(extra)) (sets.push(`${k} = ?`), vals.push(v));
      db.prepare(`UPDATE proposals SET ${sets.join(', ')} WHERE id = ? AND status = ?`).run(
        ...vals,
        id,
        p.status,
      );
      return repo.get(id);
    },
    /** История по паре (кошелёк, из, в) для дедупликации. */
    historyFor(wallet, fromVault, toVault) {
      return db
        .prepare(
          `SELECT pr.* FROM proposals pr JOIN positions po ON po.id = pr.position_id
            WHERE po.wallet = ? AND pr.from_vault = ? AND pr.to_vault = ? ORDER BY pr.id DESC LIMIT 20`,
        )
        .all(wallet, fromVault, toVault);
    },
    /** Активные предложения по позиции (кошелёк + из волта) — при новом предложении старые истекают. */
    activeFor(wallet, fromVault) {
      return db
        .prepare(
          `SELECT pr.* FROM proposals pr JOIN positions po ON po.id = pr.position_id
            WHERE po.wallet = ? AND pr.from_vault = ? AND pr.status IN ('sent','signing','stale')`,
        )
        .all(wallet, fromVault);
    },
    recent(limit = 10, wallets = null) {
      const q = `SELECT pr.*, po.wallet, vf.name AS from_name, vt.name AS to_name FROM proposals pr
        JOIN positions po ON po.id = pr.position_id
        JOIN vaults vf ON vf.address = pr.from_vault JOIN vaults vt ON vt.address = pr.to_vault
        ${wallets ? `WHERE po.wallet IN (${wallets.map(() => '?').join(',')})` : ''}
        ORDER BY pr.id DESC LIMIT ?`;
      return db.prepare(q).all(...(wallets ?? []), limit);
    },
  };
  return repo;
}
