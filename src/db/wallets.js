// @ts-check
// Wallet (data-model.md Wallet.address, Wallet.chat_id): адреса для мониторинга, только чтение.

/** @param {import('./index.js').Db} db */
export function walletsRepo(db) {
  return {
    /** @param {string} address lowercase @param {number} chatId @param {string|null} [label] */
    add(address, chatId, label = null, now = Math.floor(Date.now() / 1000)) {
      db.prepare(
        `INSERT INTO wallets (address, chat_id, label, added_at, active) VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(address) DO UPDATE SET chat_id = excluded.chat_id, label = COALESCE(excluded.label, wallets.label), active = 1`,
      ).run(address, chatId, label, now);
    },
    remove(address) {
      return (
        db.prepare('UPDATE wallets SET active = 0 WHERE address = ? AND active = 1').run(address).changes ===
        1
      );
    },
    active() {
      return db.prepare('SELECT * FROM wallets WHERE active = 1 ORDER BY added_at').all();
    },
    get(address) {
      return db.prepare('SELECT * FROM wallets WHERE address = ?').get(address) ?? null;
    },
  };
}
