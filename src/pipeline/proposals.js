// @ts-check
// Этап предложений (US2): позиции → кандидаты (топ-N по APY на вход с суммой позиции) → котировки Enso →
// правило (а)/(б) → дедупликация → предложение → уведомление. Ресерч (US3) встраивается перед отправкой.
import { walletsRepo } from '../db/wallets.js';
import { positionsRepo } from '../db/positions.js';
import { quotesRepo } from '../db/quotes.js';
import { proposalsRepo } from '../db/proposals.js';
import { entryApy } from '../domain/yield.js';
import { evaluateSwitch, effectiveApy, riskPremiumRequired } from '../domain/switch-rule.js';
import { dedupeDecision } from '../domain/dedupe.js';
import { flagsRu } from '../bot/format.js';

const QUOTE_TTL_SEC = 15 * 60; // котировка в БД; на странице подписи — свежая (TTL 2 мин)
const PROPOSAL_TTL_SEC = 24 * 3600;

/** Профиль доходности волта при депозите D: органика, временная часть и срок её оплаты. */
export function yieldProfile(row, deposit, now) {
  const y = entryApy({ vault: row.vault, gauge: row.gauge, pool: row.pool, deposit });
  const runwayDays = row.vault.rewardsEnd ? Math.max(0, (row.vault.rewardsEnd - now) / 86_400) : null;
  return {
    apy: y.total,
    organicApy: y.fees + y.crv,
    temporaryApy: y.extras,
    runwayDays: y.extras > 0 ? runwayDays : 0,
    grade: row.risk.worstGrade,
  };
}

/**
 * Котировка Enso для пары (позиция → волт) и проверка правила; котировка сохраняется (SwapQuote).
 * Общая для часового цикла и ручного обновления предложения. Ошибки Enso (сеть/лимиты/ключ) пробрасываются.
 * @returns {Promise<{ quoteId:number, routeKind:string, ev:ReturnType<typeof evaluateSwitch>|null, valueOutUsd?:number, gasUsd?:number }>}
 */
export async function quoteAndEvaluate({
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
  ethUsd,
  now,
}) {
  const qRepo = quotesRepo(db);
  const q = await deps.quote({
    wallet: pos.wallet,
    tokenIn: pos.tokenIn,
    vaultIn: pos.vault,
    lpIn: fromRow.vault.lpToken,
    vaultOut: toRow.vault.address,
    lpOut: toRow.vault.lpToken,
    shares: pos.shares,
    slippageBps: settings.slippage_bps,
  });
  const fetchedAt = q.fetchedAt ?? now();
  if (q.routeKind === 'manual' || !q.amountOut) {
    const quoteId = qRepo.save({
      positionId,
      toVault: toRow.vault.address,
      routeKind: 'manual',
      amountIn: pos.shares,
      fetchedAt,
      expiresAt: fetchedAt + QUOTE_TTL_SEC,
    });
    return { quoteId, routeKind: 'manual', ev: null };
  }
  const lpOut = deps.sharesToAssets
    ? await deps.sharesToAssets(toRow.vault.address, q.amountOut)
    : BigInt(q.amountOut);
  const valueOutUsd = (Number(lpOut / 10n ** 12n) / 1e6) * (toRow.vault.lpPrice ?? 1);
  const gasUsd = (Number(BigInt(q.gas ?? 0n) * gasPrice) / 1e18) * ethUsd;
  const ev = evaluateSwitch({
    from: fromProfile,
    to: toProfile,
    quote: { valueInUsd: pos.valueUsd, valueOutUsd, gasUsd, priceImpact: q.priceImpact },
    settings,
  });
  const quoteId = qRepo.save({
    positionId,
    toVault: toRow.vault.address,
    routeKind: q.routeKind,
    amountIn: pos.shares,
    amountOut: q.amountOut,
    minAmountOut: q.minAmountOut,
    valueInUsd: pos.valueUsd,
    valueOutUsd,
    gasUsd,
    priceImpact: q.priceImpact,
    tx: q.tx,
    fetchedAt,
    expiresAt: fetchedAt + QUOTE_TTL_SEC,
  });
  return { quoteId, routeKind: q.routeKind, ev, valueOutUsd, gasUsd };
}

/**
 * @param {{ db: any, cfg: any, settings: any, cycle: { runId:number, rows:any[], ranking:{top:any[]}, prices?:{eth:number} },
 *           deps: { scanPositions: (wallets:string[], vaults:any[]) => Promise<any[]>,
 *                   quote?: (p:any) => Promise<any>, sharesToAssets?: (vault:string, shares:string) => Promise<bigint>,
 *                   gasPriceWei?: () => Promise<bigint>, notify: (p:any, ctx:any) => Promise<any>,
 *                   alert: (a:{kind:string, chatId:number, text:string}) => Promise<any>, research?: (p:any) => Promise<any>,
 *                   now?: () => number, log?: any } }} p
 */
export async function runProposals({ db, cfg, settings, cycle, deps }) {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const wallets = walletsRepo(db).active();
  const result = { positions: [], sent: [], skipped: [], errors: [] };
  if (!wallets.length) return result;
  const chatOf = new Map(wallets.map((w) => [w.address, w.chat_id]));

  const rowsByVault = new Map(cycle.rows.map((r) => [r.vault.address, r]));
  const positions = await deps.scanPositions(
    wallets.map((w) => w.address),
    cycle.rows.map((r) => r.vault),
  );
  const pRepo = positionsRepo(db);
  const qRepo = quotesRepo(db);
  const prRepo = proposalsRepo(db);
  const ethUsd = cycle.prices?.eth ?? 0;
  const gasPrice = deps.gasPriceWei && deps.quote ? await deps.gasPriceWei() : 0n;

  for (const pos of positions) {
    const fromRow = rowsByVault.get(pos.vault);
    if (!fromRow) continue;
    const fromProfile = yieldProfile(fromRow, pos.valueUsd, now());
    const positionId = pRepo.save(cycle.runId, { ...pos, apyCurrent: fromProfile.apy });
    result.positions.push({ ...pos, id: positionId, apy: fromProfile.apy });

    // срочное уведомление: позиция в волте с блокирующими флагами (T063)
    const blocking = fromRow.risk.flags.filter((f) => cfg.risk.block_flags.includes(f));
    if (blocking.length) {
      await deps.alert({
        kind: 'position_risk',
        chatId: chatOf.get(pos.wallet),
        text: `⚠️ Позиция $${pos.valueUsd.toFixed(0)} в ${fromRow.vault.name}: ${flagsRu(blocking)}. Рассмотрите выход.`,
      });
    }
    if (!deps.quote) continue;

    // кандидаты: допущенные волты, APY на вход с суммой позиции, не ниже текущего минус допуск
    // Сравнение — по эффективному APY на 30 дней (временные награды только на оплаченный срок, FR-012), иначе
    // истекающие награды текущего волта прячут кандидатов с лучшей органикой (BOLD/USDC 01.12.2026: 21 % ном., 3,8 % эфф.).
    // Кандидаты с худшей оценкой Pharos без достаточной премии за риск (risk_premium_per_step за ступень) отсекаются
    // до котировки — правило всё равно их отклонит; экономия кредитов Enso.
    const fromEff = effectiveApy(fromProfile);
    const candidates = cycle.ranking.top
      .filter((r) => r.vault.address !== pos.vault)
      .map((r) => {
        const profile = yieldProfile(r, pos.valueUsd, now());
        return { row: r, profile, eff: effectiveApy(profile) };
      })
      .filter((c) => c.eff >= fromEff - settings.apy_tolerance)
      .filter(
        (c) =>
          settings.allow_worse_risk ||
          c.eff - fromEff >=
            riskPremiumRequired(fromProfile.grade, c.row.risk.worstGrade, settings.risk_premium_per_step),
      )
      .sort((a, b) => b.eff - a.eff)
      .slice(0, settings.top_n_candidates);

    let best = null;
    for (const c of candidates) {
      let r;
      try {
        r = await quoteAndEvaluate({
          db,
          pos,
          positionId,
          fromRow,
          fromProfile,
          toRow: c.row,
          toProfile: c.profile,
          settings,
          deps,
          gasPrice,
          ethUsd,
          now,
        });
      } catch (e) {
        result.errors.push({ position: positionId, to: c.row.vault.address, error: String(e?.message ?? e) });
        deps.log?.warn({ err: e }, 'котировка Enso не получена');
        continue;
      }
      if (r.ev?.pass && (!best || r.ev.gain30dUsd > best.ev.gain30dUsd))
        best = { c, ev: r.ev, quoteId: r.quoteId };
    }
    if (!best) continue;

    const { c, ev, quoteId } = best;
    const decision = dedupeDecision({
      previous: prRepo.historyFor(pos.wallet, pos.vault, c.row.vault.address),
      gain30dUsd: ev.gain30dUsd,
      now: now(),
      settings,
    });
    if (!decision.send) {
      result.skipped.push({ position: positionId, to: c.row.vault.address, reason: 'dedupe' });
      continue;
    }
    const id = prRepo.create({
      positionId,
      quoteId,
      fromVault: pos.vault,
      toVault: c.row.vault.address,
      rule: ev.rule,
      apyFrom: ev.apyFrom,
      apyTo: ev.apyTo,
      costUsd: ev.costUsd,
      paybackDays: ev.paybackDays,
      gain30dUsd: ev.gain30dUsd,
      swapPnlUsd: ev.swapPnlUsd,
      riskFrom: fromRow.risk.worstGrade,
      riskTo: c.row.risk.worstGrade,
      expiresAt: now() + PROPOSAL_TTL_SEC,
    });

    // US3: ресерч перед отправкой; вердикт block → blocked, без отправки
    if (deps.research) {
      const r = await deps.research({ proposalId: id, toRow: c.row, fromRow });
      if (r?.researchId)
        db.prepare('UPDATE proposals SET research_id = ? WHERE id = ?').run(r.researchId, id);
      if (r?.verdict === 'block') {
        prRepo.transition(id, 'blocked', now(), { research_id: r.researchId });
        await deps.alert({
          kind: 'blocked',
          chatId: chatOf.get(pos.wallet),
          text: r.alertText ?? 'Предложение заблокировано ресерчем.',
        });
        continue;
      }
    }
    // новое предложение по той же позиции делает старые ссылки недействительными (T079)
    for (const old of prRepo.activeFor(pos.wallet, pos.vault))
      if (old.id !== id) prRepo.transition(old.id, 'expired', now());
    for (const oldId of decision.expire) {
      const o = prRepo.get(oldId);
      if (o && ['sent', 'signing', 'stale'].includes(o.status)) prRepo.transition(oldId, 'expired', now());
    }
    const sent = prRepo.transition(id, 'sent', now());
    await deps.notify(sent, {
      chatId: chatOf.get(pos.wallet),
      wallet: pos.wallet,
      fromRow,
      toRow: c.row,
      position: pos,
      evaluation: ev,
      quote: qRepo.get(quoteId),
      cycleFinishedAt: now(),
    });
    result.sent.push(sent);
  }
  return result;
}
