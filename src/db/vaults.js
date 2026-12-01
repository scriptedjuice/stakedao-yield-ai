// @ts-check
// Vault и YieldSnapshot (data-model.md Vault.address, Vault.status, Vault.is_stable;
// YieldSnapshot.apy_total_llamabox, YieldSnapshot.temporary_share, YieldSnapshot.sources).
import { toJson, fromJson } from './index.js';

/** @param {import('./index.js').Db} db */
export function vaultsRepo(db) {
  const upsert = db.prepare(`
    INSERT INTO vaults (address, lp_token, gauge, curve_pool, name, coins, is_stable, status, first_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(address) DO UPDATE SET lp_token = excluded.lp_token, gauge = excluded.gauge, curve_pool = excluded.curve_pool,
      name = excluded.name, coins = excluded.coins, is_stable = excluded.is_stable, status = excluded.status`);
  const snap = db.prepare(`
    INSERT OR REPLACE INTO yield_snapshots (run_id, vault, tvl_usd, lp_price_usd, apy_fees, apy_crv, apy_extras, apy_merkl,
      apy_total_stakedao, apy_total_llamabox, apy_entry, apy_next_epoch, temporary_share, rewards_runway_weeks, tvl_growth_14d, sources, pool_tvl_usd, apy_effective, rewards_end, rewards_sustained_apy, bribes_weekly_usd, bribes_end)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  return {
    /** @param {{address:string, lpToken:string, gauge:string|null, pool:string|null, name:string, coins:any[], isStable:boolean, status:string}} v */
    upsert(v, now) {
      upsert.run(
        v.address,
        v.lpToken,
        v.gauge,
        v.pool,
        v.name,
        toJson(v.coins),
        v.isStable ? 1 : 0,
        v.status,
        now,
      );
    },
    /** @param {number} runId @param {string} vault @param {Record<string, number|null|object>} s */
    snapshot(runId, vault, s) {
      snap.run(
        runId,
        vault,
        s.tvl_usd ?? null,
        s.lp_price_usd ?? null,
        s.apy_fees ?? null,
        s.apy_crv ?? null,
        s.apy_extras ?? null,
        s.apy_merkl ?? null,
        s.apy_total_stakedao ?? null,
        s.apy_total_llamabox ?? null,
        s.apy_entry ?? null,
        s.apy_next_epoch ?? null,
        s.temporary_share ?? null,
        s.rewards_runway_weeks ?? null,
        s.tvl_growth_14d ?? null,
        toJson(s.sources ?? {}),
        s.pool_tvl_usd ?? null,
        s.apy_effective ?? null,
        s.rewards_end ?? null,
        s.rewards_sustained_apy ?? null,
        s.bribes_weekly_usd ?? null,
        s.bribes_end ?? null,
      );
    },
    get(address) {
      const r = db.prepare('SELECT * FROM vaults WHERE address = ?').get(address);
      return r ? { ...r, coins: fromJson(r.coins, []), is_stable: !!r.is_stable } : null;
    },
    snapshotsOf(runId) {
      return db
        .prepare('SELECT * FROM yield_snapshots WHERE run_id = ?')
        .all(runId)
        .map((r) => ({ ...r, sources: fromJson(r.sources, {}) }));
    },
  };
}
