// @ts-check
// Этап предложений (US2): позиции → кандидаты (топ-N по APY на вход с суммой позиции) → котировки Enso →
// правило (а)/(б) → дедупликация → предложение → уведомление. Ресерч (US3) встраивается перед отправкой.
import { walletsRepo } from '../db/wallets.js';
import { gasUsd as gasCostUsd } from '../chain/gas.js';
import { positionsRepo } from '../db/positions.js';
import { quotesRepo } from '../db/quotes.js';
import { proposalsRepo } from '../db/proposals.js';
import { entryApy } from '../domain/yield.js';
import { evaluateSwitch, effectiveApy, riskPremiumRequired } from '../domain/switch-rule.js';
import { dedupeDecision } from '../domain/dedupe.js';
import { flagsRu } from '../bot/format.js';
import { explainAlternatives } from '../research/explain.js';
import { reconcileProposals } from './reconcile.js';
import { apyDrop } from '../domain/apy-drop.js';
import { crvOverHorizon } from '../domain/epoch.js';

const APY_DROP_REPEAT_SEC = 12 * 3600;
const pct = (x) => `${(x * 100).toFixed(2)}%`;

const QUOTE_TTL_SEC = 15 * 60; // котировка в БД; на странице подписи — свежая (TTL 2 мин)
const PROPOSAL_TTL_SEC = 24 * 3600;

/** Профиль доходности волта при депозите D: органика, временная часть и срок её оплаты. */
export function yieldProfile(row, deposit, now) {
  const y = entryApy({ vault: row.vault, gauge: row.gauge, pool: row.pool, deposit });
  const runwayDays = row.vault.rewardsEnd ? Math.max(0, (row.vault.rewardsEnd - now) / 86_400) : null;
  // по токенам наград: своя дата конца периода. Регулярно пополняемая награда гейджа (row.recurring) после конца
  // периода — по текущей ставке: суммы докидывают эвристически, по истории их не угадать, а перекладка еженедельная,
  // так что решение принимается по тому, что платят сейчас (решение пользователя 2026-12-01).
  const detail = row.vault.rewardsDetail ?? [];
  const totalApr = detail.reduce((s, r) => s + r.apr, 0);
  const temporaryParts =
    y.extras > 0 && totalApr > 0
      ? detail.map((r) => {
          const apy = (y.extras * r.apr) / totalApr;
          const rec = row.recurring?.get(r.symbol);
          const sustainedApy = rec?.recurring ? apy : 0;
          return {
            symbol: r.symbol,
            apy,
            runwayDays: r.end ? Math.max(0, (r.end - now) / 86_400) : runwayDays,
            sustainedApy,
            recurring: !!rec?.recurring,
          };
        })
      : undefined;
  // вес гейджа в следующей эпохе: k = будущий / текущий (US5); CRV на горизонт считается в effectiveApy
  const g = row.gauge;
  const crvK = g && g.weightNow > 0 && Number.isFinite(g.weightNext) ? g.weightNext / g.weightNow : null;
  return {
    apy: y.total,
    organicApy: y.fees + y.crv,
    crv: y.crv,
    crvK,
    at: now,
    temporaryApy: y.extras,
    runwayDays: y.extras > 0 ? runwayDays : 0,
    temporaryParts,
    grade: row.risk.worstGrade,
  };
}

// ── Экономия кредитов Enso (2026-12-01): котировка стоит ~220 (light) – 309 кредитов, лимит 100 тыс. навсегда ──
/** Газ перехода до котировки: маршруты Enso волт→волт 1,8–3,7 млн (2026-12-01), берём типичный сложный ~3 млн. */
export const EST_GAS_UNITS = 3_000_000n;
/** Оценка потерь свопа до котировки: живые 2–5 bps для стейбл-пулов. */
export const EST_SLIPPAGE = 0.0005;
/** Ту же пару не котируем повторно в течение 6 ч, если сумма позиции изменилась меньше чем на 10 %. */
export const QUOTE_COOLDOWN_SEC = 6 * 3600;
const QUOTE_COOLDOWN_VALUE_CHANGE = 0.1;
/** Котировок на позицию за часовой цикл. */
export const MAX_QUOTES_PER_POSITION = 1;

/** Оценка издержек перехода без Enso. */
export function estimateCostUsd({ valueUsd, gasPriceWei, ethUsd }) {
  const gasUsd = gasCostUsd(EST_GAS_UNITS, BigInt(gasPriceWei ?? 0n), ethUsd ?? 0);
  return { gasUsd, slippageUsd: valueUsd * EST_SLIPPAGE };
}

/**
 * Отбор кандидатов до котировки (чистая функция). Порядок:
 * 1) a_estimated — эфф. APY выше на премию за риск и оценочная окупаемость (газ ~1,9 млн + 5 bps) укладывается в лимит;
 *    по убыванию оценочной выгоды за горизонт (horizon_days);
 * 2) b_comparable — APY в пределах допуска и риск не хуже: прибыль свопа видна только из котировки (правило б).
 * @param {{ candidates:{row:any, profile:any}[], fromProfile:any, valueUsd:number, gasPriceWei:bigint, ethUsd:number, settings:any }} p
 */
export function selectCandidates({ candidates, fromProfile, valueUsd, gasPriceWei, ethUsd, settings }) {
  const H = settings.horizon_days;
  const fromEff = effectiveApy(fromProfile, H);
  const est = estimateCostUsd({ valueUsd, gasPriceWei, ethUsd });
  const estQuote = {
    valueInUsd: valueUsd,
    valueOutUsd: valueUsd - est.slippageUsd,
    gasUsd: est.gasUsd,
    priceImpact: 0,
  };
  const a = [];
  const b = [];
  for (const c of candidates) {
    const eff = effectiveApy(c.profile, H);
    if (eff < fromEff - settings.apy_tolerance) continue;
    const premium = riskPremiumRequired(
      fromProfile.grade,
      c.row.risk.worstGrade,
      settings.risk_premium_per_step,
    );
    if (!settings.allow_worse_risk && eff - fromEff < premium) continue;
    const ev = evaluateSwitch({ from: fromProfile, to: c.profile, quote: estQuote, settings });
    if (ev.pass && ev.rule === 'a_yield')
      a.push({ ...c, eff, kind: 'a_estimated', estGain30dUsd: ev.gain30dUsd });
    else if (Math.abs(eff - fromEff) <= settings.apy_tolerance && premium === 0)
      b.push({ ...c, eff, kind: 'b_comparable' });
  }
  a.sort((x, y) => y.estGain30dUsd - x.estGain30dUsd);
  b.sort((x, y) => y.eff - x.eff);
  return [...a, ...b];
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
  effort,
}) {
  const qRepo = quotesRepo(db);
  const q = await deps.quote({
    ...(effort ? { effort } : {}),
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
  const gasUsd = gasCostUsd(q.gas ?? 0n, gasPrice, ethUsd);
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
    gasUnits: q.gas ?? null,
    gasPriceWei: gasPrice,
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
  pRepo.markScanned(cycle.runId, now());
  // ручные переходы: предложение исполнено, если позиция переехала в предложенный волт
  await reconcileProposals({ db, wallets, positions, rowsByVault, now: now(), alert: deps.alert });
  const qRepo = quotesRepo(db);
  const prRepo = proposalsRepo(db);
  const ethUsd = cycle.prices?.eth ?? 0;
  const gasPrice = deps.gasPriceWei && deps.quote ? await deps.gasPriceWei() : 0n;

  for (const pos of positions) {
    const fromRow = rowsByVault.get(pos.vault);
    if (!fromRow) continue;
    const fromProfile = yieldProfile(fromRow, pos.valueUsd, now());
    // пик APY позиции за сутки — до записи текущего скана
    const peak = db
      .prepare(
        `SELECT max(p.apy_current) AS m FROM positions p JOIN runs r ON r.id = p.run_id
         WHERE p.wallet = ? AND p.vault = ? AND p.run_id != ? AND r.started_at >= ?`,
      )
      .get(pos.wallet, pos.vault, cycle.runId, now() - 86_400)?.m;
    const positionId = pRepo.save(cycle.runId, { ...pos, apyCurrent: fromProfile.apy });
    const d = apyDrop(peak, fromProfile.apy);
    const dropKey = `_apy_drop:${pos.wallet}:${pos.vault}`;
    const lastDrop = Number(db.prepare('SELECT value FROM settings WHERE key = ?').get(dropKey)?.value ?? 0);
    if (d.drop && now() - lastDrop >= APY_DROP_REPEAT_SEC) {
      db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ).run(dropKey, String(now()));
      const cap = fromRow.vault.merklCap;
      await deps.alert({
        kind: 'apy_drop',
        chatId: chatOf.get(pos.wallet),
        text: [
          `📉 Доходность позиции ${fromRow.vault.name} ($${pos.valueUsd.toFixed(0)}) упала: ${pct(d.peak)} → ${pct(d.current)} за сутки.`,
          cap ? `Награда Merkl по данным Merkl ${pct(cap.merkl)} (StakeDao показывает ${pct(cap.stakedao)}).` : '',
          'Лучшие варианты — /top.',
        ]
          .filter(Boolean)
          .join('\n'),
      });
    }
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

    // Активное предложение по позиции уже есть → новых котировок не берём (обновить можно кнопкой 🔄).
    if (prRepo.activeFor(pos.wallet, pos.vault).length) {
      result.skipped.push({ position: positionId, reason: 'active_proposal' });
      continue;
    }

    // Кандидаты сравниваются по эффективному APY на горизонт horizon_days (временные награды — только на оплаченный срок, FR-012:
    // BOLD/USDC 01.12.2026 — 21 % ном., 3,8 % эфф.), с премией за риск и оценкой издержек до котировки
    // (selectCandidates). Котируем не больше MAX_QUOTES_PER_POSITION пар, пропуская недавно котированные.
    const pool = cycle.ranking.top
      .filter((r) => r.vault.address !== pos.vault)
      .map((r) => ({ row: r, profile: yieldProfile(r, pos.valueUsd, now()) }))
      .sort(
        (a, b) =>
          effectiveApy(b.profile, settings.horizon_days) - effectiveApy(a.profile, settings.horizon_days),
      )
      .slice(0, settings.top_n_candidates);
    const ranked = selectCandidates({
      candidates: pool,
      fromProfile,
      valueUsd: pos.valueUsd,
      gasPriceWei: gasPrice,
      ethUsd,
      settings,
    });
    const toQuote = [];
    for (const c of ranked) {
      if (toQuote.length >= MAX_QUOTES_PER_POSITION) break;
      const last = qRepo.lastForPair(pos.wallet, pos.vault, c.row.vault.address);
      const fresh = last && now() - last.fetched_at < QUOTE_COOLDOWN_SEC;
      const sameSize =
        last &&
        Math.abs(pos.valueUsd - (last.value_in_usd ?? 0)) <= QUOTE_COOLDOWN_VALUE_CHANGE * pos.valueUsd;
      if (fresh && sameSize) {
        result.skipped.push({ position: positionId, to: c.row.vault.address, reason: 'quote_cooldown' });
        continue;
      }
      toQuote.push(c);
    }

    let best = null;
    const quoted = new Map(); // имя волта → итог правила по котировке (для «почему этот вариант»)
    for (const c of toQuote) {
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
          effort: 'light', // −30 % кредитов; кнопка 🔄 и подпись — обычная котировка
        });
      } catch (e) {
        result.errors.push({ position: positionId, to: c.row.vault.address, error: String(e?.message ?? e) });
        deps.log?.warn({ err: e }, 'котировка Enso не получена');
        continue;
      }
      quoted.set(c.row.vault.name, {
        pass: !!r.ev?.pass,
        reasons: r.ev ? r.ev.reasons : ['Enso не построил маршрут'],
      });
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

    // US3: ресерч перед отправкой; вердикт block → blocked, без отправки. Сбой ресерча не роняет цикл:
    // предложение уходит с пометкой «ресерч не выполнен».
    let research = null;
    if (deps.research) {
      let r;
      try {
        r = await deps.research({ proposalId: id, toRow: c.row, fromRow });
      } catch (e) {
        deps.log?.warn({ err: String(e?.message ?? e) }, 'ресерч упал');
        r = null;
      }
      research = r;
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
    // «Почему этот вариант»: альтернативы и причины — код; короткий текст — нейросеть (или шаблон)
    let rationale = null;
    if (deps.explain) {
      const alternatives = explainAlternatives({
        candidates: pool,
        from: { name: fromRow.vault.name, profile: fromProfile },
        chosen: c.row.vault.name,
        valueUsd: pos.valueUsd,
        gasPriceWei: gasPrice,
        ethUsd,
        settings,
        quoted,
      });
      const rc = {
        from: { name: fromRow.vault.name, apy: ev.apyFrom, grade: fromProfile.grade },
        to: {
          name: c.row.vault.name,
          apy: ev.apyTo,
          grade: c.row.risk.worstGrade,
          paybackDays: ev.paybackDays,
          gain30dUsd: ev.gain30dUsd,
          temporaryShare: c.row.yield?.temporaryShare ?? 0,
        },
        alternatives,
        horizonDays: settings.horizon_days,
      };
      try {
        rationale = { alternatives, ...(await deps.explain(rc)) };
      } catch (e) {
        deps.log?.warn({ err: String(e?.message ?? e) }, 'объяснение не построено');
      }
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
      research,
      rationale,
      horizonDays: settings.horizon_days,
    });
    result.sent.push(sent);
  }
  return result;
}
