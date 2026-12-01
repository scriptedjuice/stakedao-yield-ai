// @ts-check
// Ручной пересчёт предложения (кнопка «🔄» в Telegram): заново читает баланс позиции, берёт свежую котировку Enso
// и текущий газ, проверяет правило по данным последнего полного цикла. Если переход всё ещё выгоден — обновляет числа
// предложения (котировка, APY, издержки, выгода); если нет — числа не трогает и возвращает причины.
import { proposalsRepo } from '../db/proposals.js';
import { positionsRepo } from '../db/positions.js';
import { quotesRepo } from '../db/quotes.js';
import { yieldProfile, quoteAndEvaluate } from './proposals.js';

const REFRESHABLE = new Set(['sent', 'signing', 'stale']);
const STATUS_RU = {
  rejected: 'отклонено',
  expired: 'истекло',
  executed: 'исполнено',
  failed: 'ошибка',
  blocked: 'заблокировано',
  submitted: 'уже отправлено в сеть',
  draft: 'черновик',
};

/**
 * @param {{ db:any, settings:any, cycle:{ runId:number, rows:any[], prices?:{eth:number} }|null, proposalId:number,
 *           deps:{ scanPositions:Function, quote?:Function, sharesToAssets?:Function, gasPriceWei?:() => Promise<bigint>, now?:() => number } }} p
 */
export async function refreshProposal({ db, settings, cycle, proposalId, deps, effort = 'light' }) {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const prRepo = proposalsRepo(db);
  const p = prRepo.get(proposalId);
  if (!p) return { ok: false, reason: `предложение #${proposalId} не найдено` };
  if (!REFRESHABLE.has(p.status))
    return { ok: false, reason: `предложение #${p.id} ${STATUS_RU[p.status] ?? p.status}`, proposal: p };
  if (!cycle) return { ok: false, reason: 'нет данных полного цикла — запустите /run', proposal: p };
  if (!deps.quote)
    return {
      ok: false,
      reason: 'котировки недоступны (нет ENSO_API_KEY или уведомления на паузе)',
      proposal: p,
    };

  const rows = new Map(cycle.rows.map((r) => [r.vault.address, r]));
  const fromRow = rows.get(p.from_vault);
  const toRow = rows.get(p.to_vault);
  if (!fromRow || !toRow) return { ok: false, reason: 'волт пропал из данных StakeDao', proposal: p };

  const oldPos = positionsRepo(db).get(p.position_id);
  const found = await deps.scanPositions([oldPos.wallet], [fromRow.vault]);
  const pos = found.find((x) => x.vault === p.from_vault && x.kind === oldPos.kind);
  if (!pos)
    return {
      ok: false,
      reason: 'позиция больше не найдена в кошельке (выведена или переведена)',
      proposal: p,
    };

  const t = now();
  const fromProfile = yieldProfile(fromRow, pos.valueUsd, t);
  const toProfile = yieldProfile(toRow, pos.valueUsd, t);
  const positionId = positionsRepo(db).save(cycle.runId, { ...pos, apyCurrent: fromProfile.apy });
  const gasPrice = deps.gasPriceWei ? await deps.gasPriceWei() : 0n;
  const r = await quoteAndEvaluate({
    db,
    pos,
    positionId,
    fromRow,
    fromProfile,
    toRow,
    toProfile,
    settings,
    deps,
    gasPrice,
    ethUsd: cycle.prices?.eth ?? 0,
    now,
    // light: ~220 кредитов против 599 у точной котировки (2026-12-01), маршрут тот же; точная (effort: null) — на странице подписи (US4)
    effort,
  });
  const quote = quotesRepo(db).get(r.quoteId);
  if (r.ev?.pass) {
    db.prepare(
      `UPDATE proposals SET position_id = ?, quote_id = ?, rule = ?, apy_from = ?, apy_to = ?, cost_usd = ?,
         payback_days = ?, gain_30d_usd = ?, swap_pnl_usd = ?, risk_from = ?, risk_to = ? WHERE id = ?`,
    ).run(
      positionId,
      r.quoteId,
      r.ev.rule,
      r.ev.apyFrom,
      r.ev.apyTo,
      r.ev.costUsd,
      r.ev.paybackDays,
      r.ev.gain30dUsd,
      r.ev.swapPnlUsd,
      fromRow.risk.worstGrade,
      toRow.risk.worstGrade,
      p.id,
    );
  }
  return {
    ok: true,
    routeKind: r.routeKind,
    ev: r.ev,
    quote,
    proposal: prRepo.get(p.id),
    fromName: fromRow.vault.name,
    toName: toRow.vault.name,
    position: pos,
  };
}
