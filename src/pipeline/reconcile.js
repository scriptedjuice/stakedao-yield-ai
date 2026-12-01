// @ts-check
// Сверка активных предложений с кошельком: пользователь может перейти сам (например, через сайт StakeDao, который
// тоже строит маршрут через Enso). Если позиция исчезла из «откуда» и появилась в «куда» — предложение исполнено:
// сохраняем результат против котировки и шлём отчёт. Исчезла, но не в «куда» — предложение истекает.
// (Случай 2026-11-30: своп BOLD/USDC → PYUSD/crvUSD через app.stakedao.org, предложение #1 оставалось «отправлено».)
import { proposalsRepo } from '../db/proposals.js';
import { quotesRepo } from '../db/quotes.js';

const ACTIVE = ['sent', 'signing', 'stale'];
const usd = (x) => `$${x.toFixed(2)}`;

/**
 * @param {{ db:any, wallets:{address:string, chat_id:number}[], positions:{wallet:string, vault:string, valueUsd:number, shares:string}[],
 *           rowsByVault: Map<string, any>, now:number, alert:(a:any)=>Promise<any> }} p
 */
export async function reconcileProposals({ db, wallets, positions, rowsByVault, now, alert }) {
  const pr = proposalsRepo(db);
  const qr = quotesRepo(db);
  const chatOf = new Map(wallets.map((w) => [w.address, w.chat_id]));
  const has = (wallet, vault) => positions.find((x) => x.wallet === wallet && x.vault === vault);
  const out = { executed: [], expired: [] };
  const active = db
    .prepare(
      `SELECT pr.*, po.wallet FROM proposals pr JOIN positions po ON po.id = pr.position_id
        WHERE pr.status IN (${ACTIVE.map(() => '?').join(',')})`,
    )
    .all(...ACTIVE);
  for (const p of active) {
    if (!chatOf.has(p.wallet)) continue; // кошелёк не сканировался в этом цикле
    if (has(p.wallet, p.from_vault)) continue; // позиция на месте — предложение актуально
    const got = has(p.wallet, p.to_vault);
    if (!got) {
      pr.transition(p.id, 'expired', now);
      out.expired.push(p.id);
      continue;
    }
    const q = p.quote_id ? qr.get(p.quote_id) : null;
    const quoted = q?.value_out_usd ?? null;
    const diff = quoted ? (got.valueUsd - quoted) / quoted : null;
    db.prepare(
      `INSERT OR REPLACE INTO executions (proposal_id, tx_hash, approve_hashes, received_shares, received_value_usd,
         slippage_vs_quote, status, confirmed_at) VALUES (?, 'detected', '[]', ?, ?, ?, 'confirmed', ?)`,
    ).run(p.id, got.shares, got.valueUsd, diff, now);
    pr.transition(p.id, 'executed', now);
    out.executed.push(p.id);
    const fromName = rowsByVault.get(p.from_vault)?.vault?.name ?? p.from_vault;
    const toName = rowsByVault.get(p.to_vault)?.vault?.name ?? p.to_vault;
    await alert({
      kind: 'executed',
      chatId: chatOf.get(p.wallet),
      text: [
        `✅ Переход ${fromName} → ${toName} выполнен (предложение #${p.id}).`,
        `Сейчас в ${toName}: ${usd(got.valueUsd)}${quoted ? ` (котировка обещала ${usd(quoted)}, ${diff >= 0 ? '+' : ''}${(diff * 100).toFixed(2)}%)` : ''}.`,
        `Ожидаемо: APY в среднем за неделю ${(p.apy_from * 100).toFixed(2)}% → ${(p.apy_to * 100).toFixed(2)}%, +${usd(p.gain_30d_usd)} за период.`,
      ].join('\n'),
    });
  }
  return out;
}
