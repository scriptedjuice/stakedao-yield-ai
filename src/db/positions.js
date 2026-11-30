// @ts-check
// Position (data-model.md Position.kind, Position.shares, Position.value_usd, Position.apy_current).

/** @param {import('./index.js').Db} db */
export function positionsRepo(db) {
  const ins =
    db.prepare(`INSERT INTO positions (run_id, wallet, vault, kind, shares, assets, value_usd, apy_current)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(run_id, wallet, vault, kind) DO UPDATE SET shares = excluded.shares, assets = excluded.assets,
      value_usd = excluded.value_usd, apy_current = excluded.apy_current
    RETURNING id`);
  return {
    /** @returns {number} id */
    save(runId, p) {
      return Number(
        ins.get(runId, p.wallet, p.vault, p.kind, p.shares, p.assets, p.valueUsd, p.apyCurrent ?? null).id,
      );
    },
    get(id) {
      return db.prepare('SELECT * FROM positions WHERE id = ?').get(id) ?? null;
    },
    /** Позиции последнего полного цикла, где они сканировались. */
    latestFor(wallets) {
      if (!wallets.length) return [];
      const run = db.prepare('SELECT max(run_id) AS r FROM positions').get().r;
      if (!run) return [];
      const ph = wallets.map(() => '?').join(',');
      return db
        .prepare(
          `SELECT p.*, v.name AS vault_name FROM positions p JOIN vaults v ON v.address = p.vault
           WHERE p.run_id = ? AND p.wallet IN (${ph}) ORDER BY p.value_usd DESC`,
        )
        .all(run, ...wallets);
    },
  };
}
