// @ts-check
// SwapQuote (data-model.md SwapQuote.route_kind, SwapQuote.price_impact, SwapQuote.tx, SwapQuote.expires_at).
import { toJson, fromJson } from './index.js';

/** @param {import('./index.js').Db} db */
export function quotesRepo(db) {
  const ins =
    db.prepare(`INSERT INTO swap_quotes (position_id, to_vault, route_kind, amount_in, amount_out, min_amount_out,
      value_in_usd, value_out_usd, gas_usd, price_impact, tx, fetched_at, expires_at, gas_units, gas_price_wei)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`);
  return {
    save(q) {
      return Number(
        ins.get(
          q.positionId,
          q.toVault,
          q.routeKind,
          q.amountIn,
          q.amountOut ?? null,
          q.minAmountOut ?? null,
          q.valueInUsd ?? null,
          q.valueOutUsd ?? null,
          q.gasUsd ?? null,
          q.priceImpact ?? null,
          q.tx ? toJson(q.tx) : null,
          q.fetchedAt,
          q.expiresAt,
          q.gasUnits === undefined || q.gasUnits === null ? null : String(q.gasUnits),
          q.gasPriceWei === undefined || q.gasPriceWei === null ? null : String(q.gasPriceWei),
        ).id,
      );
    },
    get(id) {
      const r = db.prepare('SELECT * FROM swap_quotes WHERE id = ?').get(id);
      return r ? { ...r, tx: fromJson(r.tx, null) } : null;
    },
    /** Последняя котировка пары (кошелёк, из волта, в волт) — для паузы между котировками (экономия кредитов Enso). */
    lastForPair(wallet, fromVault, toVault) {
      return (
        db
          .prepare(
            `SELECT q.* FROM swap_quotes q JOIN positions p ON p.id = q.position_id
              WHERE p.wallet = ? AND p.vault = ? AND q.to_vault = ? ORDER BY q.fetched_at DESC, q.id DESC LIMIT 1`,
          )
          .get(wallet, fromVault, toVault) ?? null
      );
    },
    /** Старые calldata не храним (храним только для текущей котировки). */
    dropTxOlderThan(ts) {
      db.prepare('UPDATE swap_quotes SET tx = NULL WHERE tx IS NOT NULL AND fetched_at < ?').run(ts);
    },
  };
}
