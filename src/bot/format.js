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
};
export const flagsRu = (flags) => (flags?.length ? flags.map((f) => FLAG_RU[f] ?? f).join(', ') : 'нет');

const DISCLAIMER = 'Аналитика, не инвестиционный совет.';

/**
 * @param {ReturnType<typeof import('../db/ranking-view.js').latestRanking>} view
 * @param {{ n?: number, minGrade?: string, positionUsd?: number, now?: number }} [opts]
 */
export function formatTop(view, opts = {}) {
  if (!view) return 'Ещё нет полного цикла сбора данных. Попробуйте /status.';
  const n = Math.min(Math.max(opts.n ?? 10, 1), 30);
  const lines = [
    `<b>Топ стейбл-волтов StakeDao</b> (APY на вход $${(opts.positionUsd ?? 10_000).toLocaleString('en-US')}, Pharos ≥ ${esc(opts.minGrade ?? 'C+')})`,
    '',
  ];
  view.top.slice(0, n).forEach((x, i) => {
    const runway = x.rewards_runway_weeks ? `, оплачено ${x.rewards_runway_weeks} нед.` : '';
    lines.push(
      `${i + 1}. <a href="https://app.stakedao.org/strategies/curve/1/${x.address}">${esc(x.name)}</a> — <b>${pct(x.apy_entry)}</b>`,
      `   временная часть ${pct(x.temporary_share, 0)}${runway} · TVL пула ${usd(x.pool_tvl_usd ?? x.tvl_usd)} · Pharos ${esc(x.worst_grade)}`,
      `   флаги: ${esc(flagsRu(x.flags))}`,
    );
  });
  if (!view.top.length) lines.push('Нет волтов, прошедших фильтры риска.');
  const watch = (view.watch ?? []).slice(0, Math.min(n, 10));
  if (watch.length) {
    lines.push('', `<b>На грани</b> — оценка Pharos на 1–2 ступени ниже порога, не для переходов:`);
    for (const x of watch) {
      lines.push(
        `• ${esc(x.name)} — ${pct(x.apy_entry)} · Pharos ${esc(x.worst_grade)} · TVL пула ${usd(x.pool_tvl_usd ?? x.tvl_usd)}${x.flags?.length ? ` · ${esc(flagsRu(x.flags))}` : ''}`,
      );
    }
  }
  lines.push(
    '',
    `Отсеяно: ${view.excluded.length}. Данные: ${isoUtc(view.run.finished_at)} (${ageMinutes(view.run.finished_at, opts.now)} мин назад).`,
    DISCLAIMER,
  );
  return lines.join('\n');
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
  '/status — состояние источников и возраст данных',
  '/run — внеочередной цикл (не чаще раза в 10 мин)',
  DISCLAIMER,
].join('\n');
