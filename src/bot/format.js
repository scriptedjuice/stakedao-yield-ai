// @ts-check
// Тексты сообщений бота (Telegram HTML). Все числа — из данных цикла; LLM здесь не участвует (конституция IV).
import { isoUtc, ageMinutes } from '../lib/time.js';

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
export const pct = (x, d = 2) =>
  x === null || x === undefined || !Number.isFinite(x) ? '—' : `${(x * 100).toFixed(d)}%`;
export const usd = (x) => {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  if (Math.abs(x) >= 1e6) return `$${(x / 1e6).toFixed(1)}M`;
  if (Math.abs(x) >= 1e3) return `$${(x / 1e3).toFixed(0)}K`;
  return `$${x.toFixed(0)}`;
};

const FLAG_RU = {
  depeg: 'депег',
  killed_gauge: 'гейдж отключён',
  new_pool: 'новый пул',
  rewards_spike: 'доход в основном из наград',
  rewards_ending: 'награды заканчиваются',
  tvl_drop: 'TVL падает',
  low_exit_liquidity: 'мало ликвидности на выход',
  source_mismatch: 'расхождение StakeDao/llama.box',
  partial_rating: 'неполная оценка',
  fees_anomaly: 'аномальные комиссии',
};
export const flagsRu = (flags) => (flags?.length ? flags.map((f) => FLAG_RU[f] ?? f).join(', ') : 'нет');

const DISCLAIMER = 'Аналитика, не инвестиционный совет.';

/**
 * @param {ReturnType<typeof import('../db/ranking-view.js').latestRanking>} view
 * @param {{ n?: number, minGrade?: string, positionUsd?: number, now?: number }} [opts]
 */
// Компактные пометки для /top (полные названия — в легенде).
const FLAG_ICON = {
  depeg: '🔻',
  killed_gauge: '⛔',
  new_pool: '🆕',
  tvl_drop: '📉',
  low_exit_liquidity: '💧',
  source_mismatch: '❓',
  partial_rating: '◐',
  rewards_ending: '⌛',
  fees_anomaly: '❗',
};
const ddmm = (t) => (t ? new Date(t * 1000).toISOString().slice(5, 10).split('-').reverse().join('.') : '');
const effOf = (x) => x.apy_effective ?? x.apy_entry;

/**
 * Ставка меняется в пределах горизонта: награда кончается (или кончается её текущий период) раньше, чем через
 * horizonDays. Тогда — дата и ставка после неё (органика + обычный уровень регулярной награды, если она есть).
 * @returns {{ until:string, after:number, recurring:boolean }|null}
 */
export function rateChange(x, now, horizonDays = 7) {
  if (!x.rewards_end || !(x.temporary_share > 0)) return null;
  if (now !== undefined && x.rewards_end - now > horizonDays * 86_400) return null;
  const recurring = x.rewards_sustained_apy !== null && x.rewards_sustained_apy !== undefined;
  const after = x.apy_entry * (1 - x.temporary_share) + (recurring ? x.rewards_sustained_apy : 0);
  return { until: ddmm(x.rewards_end), after, recurring };
}

/** Одна строка волта: текущий APY; ⌛ — если ставка изменится в пределах горизонта. */
function topLine(x, i, held, now, horizonDays) {
  const ch = rateChange(x, now, horizonDays);
  const apy = `<b>${pct(x.apy_entry)}</b>`;
  const hourglass = !ch
    ? ''
    : ch.recurring
      ? // регулярная награда гейджа: сумму следующего пополнения не угадываем, считаем по текущей ставке
        ` · 🔁 ${pct(x.temporary_share, 0)} — награду докидывают вручную раз в неделю, сумма каждый раз разная`
      : ` · ⌛ награда до ${ch.until}, дальше ~${pct(ch.after)}`;
  const gift =
    x.temporary_share > 0.3 && !ch
      ? ` · 🎁${pct(x.temporary_share, 0).replace('%', '')}%${x.rewards_end ? ` до ${ddmm(x.rewards_end)}` : ''}`
      : hourglass;
  const icons = (x.flags ?? [])
    .map((f) => FLAG_ICON[f])
    .filter(Boolean)
    .join('');
  // US5: прогноз на новую эпоху (чт 00:00 UTC), если вес гейджа заметно меняет APY; брайбы за голоса в неделю
  const next =
    x.apy_next_epoch !== null &&
    x.apy_next_epoch !== undefined &&
    Math.abs(x.apy_next_epoch - x.apy_entry) >= 0.005
      ? ` · 🗓 чт ~${pct(x.apy_next_epoch)}`
      : '';
  const bribes = x.bribes_weekly_usd > 0 ? ` · 🗳${usd(x.bribes_weekly_usd)}/нед` : '';
  return `${i + 1}. ${held?.has(x.name) ? '★ ' : ''}<a href="https://app.stakedao.org/strategies/curve/1/${x.address}">${esc(x.name)}</a> ${apy} · ${esc(x.worst_grade)} · ${usd(x.pool_tvl_usd ?? x.tvl_usd)}${gift}${next}${bribes}${icons ? ` ${icons}` : ''}`;
}

/** Строка пула Curve без волта StakeDao: APY · Pharos · TVL · из чего доход (награды гейджа по токенам). */
function curveOnlyLine(x, i) {
  const rewards = (x.rewards ?? []).map((r) => `${esc(r.symbol)} ${pct(r.apy)}`).join(', ');
  const parts = [
    rewards && `🎁 ${rewards}`,
    x.apy_crv > 0 && `CRV ${pct(x.apy_crv)}`,
    x.apy_fees > 0.0005 && `комиссии ${pct(x.apy_fees)}`,
  ].filter(Boolean);
  const icons = (x.flags ?? [])
    .map((f) => FLAG_ICON[f])
    .filter(Boolean)
    .join('');
  return `${i + 1}. <a href="https://www.curve.finance/dex/ethereum/pools/${x.pool}">${esc(x.name)}</a> <b>${pct(x.apy_total)}</b> · ${esc(x.worst_grade)} · ${usd(x.pool_tvl_usd)}${parts.length ? ` · ${parts.join(' + ')}` : ''}${icons ? ` ${icons}` : ''}`;
}

/**
 * Компактный /top: одна строка на волт, сортировка по эффективному APY на горизонт (временные награды — только на
 * оплаченный срок), ★ — ваши позиции. Колонки: APY · Pharos · TVL пула · 🎁 доля наград и до какого числа.
 * @param {ReturnType<typeof import('../db/ranking-view.js').latestRanking>} view
 * @param {{ n?: number, minGrade?: string, positionUsd?: number, now?: number, held?: Set<string>, best?: string }} [opts]
 */
export function formatTop(view, opts = {}) {
  if (!view) return 'Ещё нет полного цикла сбора данных. Попробуйте /status.';
  const n = Math.min(Math.max(opts.n ?? 10, 1), 30);
  const top = [...view.top].sort((a, b) => effOf(b) - effOf(a)).slice(0, n);
  const lines = [
    `<b>Топ стейбл-волтов StakeDao</b> · APY сейчас · порядок по средней за ${opts.horizonDays ?? 7} дн. · на $${(opts.positionUsd ?? 10_000).toLocaleString('en-US')} · Pharos ≥ ${esc(opts.minGrade ?? 'C')}`,
  ];
  if (opts.best) lines.push(opts.best);
  lines.push('');
  top.forEach((x, i) => lines.push(topLine(x, i, opts.held, opts.now, opts.horizonDays ?? 7)));
  if (!top.length) lines.push('Нет волтов, прошедших фильтры риска.');
  const watch = (view.watch ?? []).slice(0, 5);
  if (watch.length)
    lines.push(
      '',
      `<i>На грани (Pharos на 1–2 ступени ниже, не для переходов):</i> ${watch.map((x) => `${esc(x.name)} ${pct(x.apy_entry)} ${esc(x.worst_grade)}`).join(' · ')}`,
    );
  // решение 2026-12-02: пулы Curve без волта StakeDao — отдельно, вход напрямую через Curve, предложений нет
  const curveOnly = (view.curveOnly ?? []).slice(0, 5);
  if (curveOnly.length) {
    lines.push(
      '',
      '<b>Есть только на Curve</b> (волта StakeDao нет; вход напрямую, CRV без буста, без предложений):',
    );
    curveOnly.forEach((x, i) => lines.push(curveOnlyLine(x, i)));
  }
  lines.push(
    '',
    `<i>⌛ ставка изменится в ближайшие ${opts.horizonDays ?? 7} дн. · 🎁 доля временных наград · 🔁 доля награды, которую докидывают вручную раз в неделю · 🗓 APY после смены весов в чт · 🗳 брайбы за голоса (держат вес гейджа) · 📉 TVL падает · 🆕 новый · ◐ неполная оценка · ❗ аномальные комиссии, проверьте пул · ★ ваша позиция</i>`,
    `Отсеяно: ${view.excluded.length}. Данные: ${isoUtc(view.run.finished_at)} (${ageMinutes(view.run.finished_at, opts.now)} мин назад). ${DISCLAIMER}`,
  );
  return lines.join('\n');
}

/**
 * «Лучшее сейчас»: для ваших позиций — держите ли вы лучший допустимый волт (с учётом премии за риск),
 * без позиций — лучший волт по эффективному APY.
 * @param {{ view:any, positions:{vault_name:string, apy_current:number|null, value_usd:number}[], settings:any }} p
 */
export function bestNow({ view, positions, settings }) {
  if (!view?.top?.length) return '';
  const sorted = [...view.top].sort((a, b) => effOf(b) - effOf(a));
  // текущий APY; ⌛ — если средняя за горизонт заметно ниже (награда кончается раньше)
  const apyOf = (x) =>
    `${pct(x.apy_entry)}${x.apy_entry - effOf(x) > 0.005 && x.rewards_end ? ` ⌛ до ${ddmm(x.rewards_end)}` : ''}`;
  if (!positions?.length)
    return `🏆 Лучшее сейчас: ${esc(sorted[0].name)} — ${apyOf(sorted[0])}, Pharos ${esc(sorted[0].worst_grade)}`;
  const gradeOf = new Map(view.top.map((x) => [x.name, x.worst_grade]));
  const ranks = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F', 'NR'];
  const rank = (g) => ranks.indexOf(String(g ?? 'NR').replace('*', ''));
  const out = [];
  for (const p of positions) {
    const mine = view.top.find((x) => x.name === p.vault_name);
    const myEff = mine ? effOf(mine) : (p.apy_current ?? 0);
    const myApy = mine ? apyOf(mine) : pct(p.apy_current ?? 0);
    const myGrade = gradeOf.get(p.vault_name) ?? 'NR';
    const better = sorted.find((x) => {
      if (x.name === p.vault_name) return false;
      const steps = Math.max(0, rank(x.worst_grade) - rank(myGrade));
      const premium = steps * (settings?.risk_premium_per_step ?? Infinity);
      return effOf(x) - myEff > Math.max(settings?.apy_tolerance ?? 0.005, steps ? premium : 0);
    });
    out.push(
      better
        ? `💡 Лучше вашей ${esc(p.vault_name)} (${myApy}): ${esc(better.name)} — ${apyOf(better)}, Pharos ${esc(better.worst_grade)}`
        : `✅ Ваша позиция ${esc(p.vault_name)} — лучшая из допустимых (${myApy})`,
    );
  }
  return out.join('\n');
}

const STATUS_RU = { ok: '✅', degraded: '⚠️', down: '❌' };

/** @param {{ id:number, status:string, kind:string, started_at:number, finished_at:number|null, sources:Record<string, any> }|null} run */
export function formatStatus(run, lastComplete, now) {
  if (!run) return 'Циклов сбора ещё не было.';
  const lines = [
    `<b>Последний цикл #${run.id}</b> (${esc(run.kind)}): ${esc(run.status)}, ${isoUtc(run.finished_at ?? run.started_at)}`,
  ];
  for (const [name, s] of Object.entries(run.sources || {})) {
    const age = s.fetched_at ? `, ${ageMinutes(s.fetched_at, now)} мин` : '';
    const via = s.via ? `, через ${esc(s.via)}` : '';
    const err = s.status !== 'ok' && s.error ? ` — ${esc(String(s.error).slice(0, 120))}` : '';
    lines.push(`${STATUS_RU[s.status] ?? '•'} ${esc(name)}${s.required ? ' (обяз.)' : ''}${age}${via}${err}`);
  }
  if (run.status !== 'complete' && lastComplete)
    lines.push('', `Последние полные данные: ${isoUtc(lastComplete.finished_at)}.`);
  return lines.join('\n');
}

export const HELP = [
  '<b>StakeDao Yield Advisor</b>',
  '/top [n] — лучшие стейбл-волты с учётом риска',
  '/positions — ваши позиции и лучший кандидат',
  '/proposals — последние предложения',
  '/wallet add|rm|list — адреса для мониторинга (только чтение)',
  '/settings, /set ключ значение — пороги правила',
  '/pause часы, /resume — пауза уведомлений',
  '/status — состояние источников и возраст данных',
  '/run — внеочередной цикл (не чаще раза в 10 мин)',
  DISCLAIMER,
].join('\n');

const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const RULE_RU = { a_yield: 'доходность', b_swap_profit: 'своп с прибылью' };
const signed = (x) => `${x >= 0 ? '+' : '−'}$${Math.abs(x).toFixed(2)}`;
const STATUS_TEXT = {
  draft: 'черновик',
  blocked: 'заблокировано ресерчем',
  sent: 'отправлено',
  rejected: 'отклонено',
  expired: 'истекло',
  signing: 'подписывается',
  stale: 'котировка устарела',
  submitted: 'отправлено в сеть',
  executed: 'исполнено',
  failed: 'ошибка',
};

/**
 * Сообщение-предложение (contracts/telegram-bot.md). Все числа — из записи Proposal и котировки; LLM — только блок ресерча.
 * @param {any} p строка proposals @param {{ wallet:string, fromRow:any, toRow:any, position:any, quote:any, research?:any,
 *   cycleFinishedAt:number, executeUrl?:string|null }} ctx
 */
export function formatProposal(p, ctx) {
  const toProfileTemp = ctx.toRow?.yield?.temporaryShare ?? null;
  const runwayEnd = ctx.toRow?.vault?.rewardsEnd ?? null;
  const runwayDays = runwayEnd ? Math.max(0, Math.round((runwayEnd - ctx.cycleFinishedAt) / 86_400)) : null;
  const gasUsd = ctx.quote?.gas_usd ?? 0;
  const loss = Math.max(0, (ctx.quote?.value_in_usd ?? 0) - (ctx.quote?.value_out_usd ?? 0));
  const flags = ctx.toRow?.risk?.flags ?? [];
  const lines = [
    `🔁 <b>Переход: ${esc(ctx.fromRow.vault.name)} → ${esc(ctx.toRow.vault.name)}</b>  [правило: ${RULE_RU[p.rule] ?? p.rule}]`,
    `Сумма: ${usd(ctx.position.valueUsd)}   Кошелёк: <code>${short(ctx.wallet)}</code>`,
    // текущий APY — главное число; решение — по средней за горизонт (её показываем, если отличается)
    (() => {
      const nowFrom = ctx.fromRow?.yield?.total ?? p.apy_from;
      const nowTo = ctx.toRow?.yield?.total ?? p.apy_to;
      const H = ctx.horizonDays ?? 7;
      const differs = Math.abs(nowFrom - p.apy_from) > 0.005 || Math.abs(nowTo - p.apy_to) > 0.005;
      const ends = toProfileTemp && runwayDays !== null && runwayDays < H;
      return [
        `APY: ${pct(nowFrom)} → ${pct(nowTo)}`,
        differs ? ` (в среднем за ${H} дн.: ${pct(p.apy_from)} → ${pct(p.apy_to)})` : '',
        ends ? ` ⌛ награда до ${ddmm(runwayEnd)}` : '',
      ].join('');
    })(),
    `Издержки: газ до $${gasUsd.toFixed(2)} + потери свопа $${loss.toFixed(2)}  | окупаемость ${p.payback_days === null ? '—' : `${p.payback_days.toFixed(1)} дн.`}`,
    `Выгода: ${signed(p.gain_30d_usd)} за ${ctx.horizonDays ?? 7} дн.  | своп: ${signed(p.swap_pnl_usd)}`,
    `Риск: Pharos ${esc(p.risk_from)} → ${esc(p.risk_to)}${ctx.evaluation?.riskStepsDown ? ` (на ${ctx.evaluation.riskStepsDown} ступ. хуже; премия ${pct(p.apy_to - p.apy_from)} ≥ нужных ${pct(ctx.evaluation.riskPremiumRequired)})` : ''}  Флаги: ${esc(flagsRu(flags))}`,
    // US5: APY обоих волтов после смены весов в четверг и брайбы целевого гейджа
    (() => {
      const nf = ctx.fromRow?.apyNextEpoch;
      const nt = ctx.toRow?.apyNextEpoch;
      const b = ctx.toRow?.bribes;
      const parts = [];
      if (Number.isFinite(nf) && Number.isFinite(nt))
        parts.push(`🗓 после смены весов в чт: ${pct(nf)} → ${pct(nt)}`);
      if (b?.weeklyUsd > 0) parts.push(`🗳 брайбы гейджа ${usd(b.weeklyUsd)}/нед до ${ddmm(b.end)}`);
      return parts.join(' | ');
    })(),
    `Маршрут Enso: ${esc(ctx.quote?.route_kind ?? '—')}${ctx.quote?.price_impact !== null && ctx.quote?.price_impact !== undefined ? `, price impact ${pct(ctx.quote.price_impact)}` : ''}`,
  ];
  // пустая строка US5 (нет прогноза и брайбов) не нужна
  const epochIdx = lines.indexOf('');
  if (epochIdx >= 0) lines.splice(epochIdx, 1);
  if (ctx.rationale) {
    lines.push('', '<b>🤖 Почему этот вариант</b>', esc(ctx.rationale.text));
    const alts = (ctx.rationale.alternatives ?? []).filter((a) => a.status !== 'chosen');
    if (alts.length) {
      lines.push('<i>Рассмотрены:</i>');
      for (const a of alts)
        lines.push(`• ${esc(a.name)} — ${pct(a.apy)}, Pharos ${esc(a.grade)}: ${esc(a.reason)}`);
    }
    if (ctx.rationale.source === 'llm' && ctx.rationale.model)
      lines.push(`<i>текст: ${esc(ctx.rationale.model)}, числа и отбор — расчёт бота</i>`);
  }
  const RESEARCH_RU = {
    neutral: '✅ Ресерч: значимых рисков не найдено',
    downgrade: '⚠️ Ресерч: есть риски, оцените сами',
  };
  if (ctx.research && RESEARCH_RU[ctx.research.verdict]) {
    lines.push('', `<b>${RESEARCH_RU[ctx.research.verdict]}</b>`, esc(ctx.research.summary));
    for (const it of (ctx.research.items ?? []).slice(0, 5))
      lines.push(`• <a href="${esc(it.url)}">${esc(it.title)}</a> (${esc(it.date)})`);
    if (ctx.research.model) lines.push(`<i>модель: ${esc(ctx.research.model)}</i>`);
  } else
    lines.push(
      '',
      `⚠️ Ресерч не выполнен — предложение не проверено по новостям${ctx.research?.summary ? ` (${esc(ctx.research.summary)})` : ''}.`,
    );
  // страница подписи (US4): открывается в браузере с кошельком-расширением. Telegram принимает в кнопках только
  // публичные https-адреса — для локального запуска (http://localhost) ссылка идёт текстом
  const httpsLink = !!ctx.executeUrl && ctx.executeUrl.startsWith('https://');
  if (ctx.executeUrl && !httpsLink)
    lines.push('', `✅ Подписать в браузере с кошельком: <code>${esc(ctx.executeUrl)}</code>`);
  lines.push('', `Данные: ${isoUtc(ctx.cycleFinishedAt)}. ${DISCLAIMER}`);

  const stakedao = {
    text: '↗ Перейти в StakeDao',
    url: `https://app.stakedao.org/strategies/curve/1/${p.to_vault}`,
  };
  const row = [];
  // без своей страницы — страница целевого волта: StakeDao строит маршрут через Enso, переход бот обнаружит сам
  row.push(httpsLink ? { text: '✅ Выполнить', url: /** @type {string} */ (ctx.executeUrl) } : stakedao);
  row.push(
    { text: '✖ Отклонить', callback_data: `reject:${p.id}` },
    { text: 'ℹ️ Детали', callback_data: `details:${p.id}` },
  );
  const second = [{ text: '🔄 Обновить', callback_data: `refresh:${p.id}` }];
  if (httpsLink) second.push(stakedao);
  return { text: lines.join('\n'), keyboard: { inline_keyboard: [row, second] } };
}

const ACTIVE_STATUSES = new Set(['sent', 'signing', 'stale']);

/** Кнопки под /proposals: пересчёт каждого активного предложения (до 5) и обновление списка. */
export function proposalsKeyboard(list) {
  const active = list.filter((p) => ACTIVE_STATUSES.has(p.status)).slice(0, 5);
  const rows = active.map((p) => [
    { text: `🔄 #${p.id} ${p.from_name} → ${p.to_name}`.slice(0, 60), callback_data: `refresh:${p.id}` },
  ]);
  rows.push([{ text: '🔄 Обновить список', callback_data: 'proposals:list' }]);
  return { inline_keyboard: rows };
}

/**
 * Результат ручного пересчёта (src/pipeline/refresh.js): свежая котировка, правило, причины.
 * @param {any} r
 */
export function formatRefresh(r, now = Math.floor(Date.now() / 1000)) {
  if (!r.ok) return `🔄 Пересчёт${r.proposal ? ` #${r.proposal.id}` : ''}: ${esc(r.reason)}`;
  const p = r.proposal;
  const head = `🔄 <b>Пересчёт #${p.id}</b>: ${esc(r.fromName)} → ${esc(r.toName)} (${isoUtc(now)})`;
  if (r.routeKind === 'manual' || !r.ev) return `${head}\nEnso сейчас не строит маршрут — только вручную.`;
  const ev = r.ev;
  const q = r.quote ?? {};
  const loss = Math.max(0, (q.value_in_usd ?? 0) - (q.value_out_usd ?? 0));
  const lines = [
    head,
    ev.pass
      ? `✅ Переход выгоден сейчас (правило: ${RULE_RU[ev.rule] ?? ev.rule}). Числа предложения обновлены.`
      : '❌ Сейчас переход не выгоден — числа предложения не менялись.',
    `APY в среднем за ${ev.horizonDays ?? 7} дн.: ${pct(ev.apyFrom)} → ${pct(ev.apyTo)}`,
    `Издержки: газ до $${(q.gas_usd ?? 0).toFixed(2)} + потери свопа $${loss.toFixed(2)} | окупаемость ${ev.paybackDays === null ? '—' : `${ev.paybackDays.toFixed(1)} дн.`}`,
    `Выгода: ${signed(ev.gain30dUsd)} за ${ev.horizonDays ?? 7} дн. | своп: ${signed(ev.swapPnlUsd)}`,
    `Маршрут Enso: ${esc(q.route_kind ?? r.routeKind)}${q.price_impact !== null && q.price_impact !== undefined ? `, price impact ${pct(q.price_impact)}` : ''}`,
  ];
  if (!ev.pass && ev.reasons?.length) lines.push(`Причины: ${esc(ev.reasons.join('; '))}`);
  if (ev.warnings?.length) lines.push(`⚠️ ${esc(ev.warnings.join('; '))}`);
  lines.push(DISCLAIMER);
  return lines.join('\n');
}

/** Детали предложения по кнопке. */
export function formatProposalDetails(p, quote) {
  return [
    `<b>Предложение #${p.id}</b> — ${STATUS_TEXT[p.status] ?? p.status}`,
    `Из: <code>${esc(p.from_vault)}</code>`,
    `В: <code>${esc(p.to_vault)}</code>`,
    quote
      ? `Котировка Enso (${esc(quote.route_kind)}): получить ${esc(quote.amount_out ?? '—')} долей, минимум ${esc(quote.min_amount_out ?? '—')}; стоимость ${usd(quote.value_in_usd)} → ${usd(quote.value_out_usd)}`
      : 'Котировка: —',
    `Перед подписью котировка запрашивается заново.`,
  ].join('\n');
}

/** @param {any[]} list строки proposalsRepo.recent */
export function formatProposals(list) {
  if (!list.length) return 'Предложений пока нет.';
  return [
    '<b>Последние предложения</b>',
    ...list.map(
      (p) =>
        `#${p.id} ${esc(p.from_name)} → ${esc(p.to_name)}: ${pct(p.apy_from)} → ${pct(p.apy_to)}, ${signed(p.gain_30d_usd)}/период — ${STATUS_TEXT[p.status] ?? p.status}`,
    ),
  ].join('\n');
}

/**
 * @param {any[]} positions строки positionsRepo.latestFor
 * @param {{ scannedAt?: number|null, now?: number, hasWallets?: boolean }} [meta] время последнего сканирования кошельков
 */
export function formatPositions(positions, bestByPosition = new Map(), meta = {}) {
  const when = meta.scannedAt
    ? `Данные на ${isoUtc(meta.scannedAt)} (${ageMinutes(meta.scannedAt, meta.now)} мин назад). Обновить сейчас: /run`
    : 'Кошельки ещё не сканировались. Запустить: /run';
  if (!positions.length)
    return meta.hasWallets
      ? `Позиций в стейбл-волтах StakeDao не найдено.\n${when}`
      : 'Позиций в стейбл-волтах StakeDao не найдено. Добавьте адрес: /wallet add 0x…';
  return [
    '<b>Позиции</b>',
    ...positions.map((p) => {
      const best = bestByPosition.get(p.id);
      return `• ${esc(p.vault_name)} (${p.kind === 'vault' ? 'волт' : p.kind === 'lp_unstaked' ? 'LP без стейкинга' : 'гейдж Curve'}) — ${usd(p.value_usd)}, APY ${pct(p.apy_current)} · <code>${short(p.wallet)}</code>${best ? `\n   лучший кандидат: ${esc(best)}` : ''}`;
    }),
    '',
    when,
  ].join('\n');
}

/** @param {Record<string, any>} s */
export function formatSettings(s) {
  const keys = [
    'max_payback_days',
    'apy_tolerance',
    'min_swap_profit_usd',
    'min_pharos_grade',
    'max_price_impact',
    'slippage_bps',
    'top_n_candidates',
    'allow_worse_risk',
    'risk_premium_per_step',
    'dedupe_hours',
    'notifications_paused_until',
  ];
  return ['<b>Настройки</b> (/set ключ значение)', ...keys.map((k) => `${k}: ${esc(String(s[k]))}`)].join(
    '\n',
  );
}
