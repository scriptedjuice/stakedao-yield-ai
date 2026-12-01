// @ts-check
// Отчёты эпохи Curve (US5, T086): среда 20:00 UTC — прогноз APY на новую эпоху по будущим весам гейджей;
// четверг 00:30 UTC — прогноз против факта. Числа — из снимков в БД, без LLM.
import { fromJson } from '../db/index.js';
import { nextEpochStart } from '../domain/epoch.js';
import { pct, usd } from '../bot/format.js';
import { walletsRepo } from '../db/wallets.js';
import { positionsRepo } from '../db/positions.js';

const DISCLAIMER = 'Аналитика, не инвестиционный совет.';
const ddmm = (t) => new Date(t * 1000).toISOString().slice(5, 10).split('-').reverse().join('.');
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const signedPp = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(2)} п.п.`;

/** Допустимые волты цикла (без исключённых) с APY сейчас, прогнозом и брайбами. */
function rowsOf(db, runId) {
  return db
    .prepare(
      `SELECT v.name, s.apy_entry, s.apy_next_epoch, s.bribes_weekly_usd, s.bribes_end, r.worst_grade, r.excluded_reason, r.flags
         FROM yield_snapshots s JOIN vaults v ON v.address = s.vault
         JOIN risk_assessments r ON r.run_id = s.run_id AND r.vault = s.vault
        WHERE s.run_id = ? AND s.apy_entry > 0`,
    )
    .all(runId)
    .map((x) => ({ ...x, flags: fromJson(x.flags, []) }));
}

/** Ваши волты первыми, затем лучшие по ключу (без повторов). */
function pick(rows, held, key, n) {
  const mine = rows.filter((x) => held.has(x.name));
  const best = rows
    .filter((x) => !x.excluded_reason && !held.has(x.name))
    .sort((a, b) => key(b) - key(a))
    .slice(0, n);
  return [...mine, ...best];
}

const bribe = (x) => (x.bribes_weekly_usd > 0 ? ` · 🗳${usd(x.bribes_weekly_usd)}/нед` : '');

/**
 * Среда: прогноз на новую эпоху.
 * @param {any} db @param {number} runId @param {{ held?: Set<string>, n?: number }} [o]
 */
export function forecastReport(db, runId, o = {}) {
  const held = o.held ?? new Set();
  const run = db.prepare('SELECT started_at FROM runs WHERE id = ?').get(runId);
  const rows = pick(rowsOf(db, runId), held, (x) => x.apy_next_epoch ?? x.apy_entry, o.n ?? 8);
  const lines = [
    `🗓 <b>Прогноз на эпоху с ${ddmm(nextEpochStart(run.started_at))}</b> (веса гейджей Curve меняются в чт 00:00 UTC)`,
    '',
  ];
  for (const x of rows) {
    const next = x.apy_next_epoch ?? x.apy_entry;
    const d = next - x.apy_entry;
    lines.push(
      `${held.has(x.name) ? '★ ' : ''}${esc(x.name)}: ${pct(x.apy_entry)} → ${pct(next)}${Math.abs(d) >= 0.0005 ? ` (${signedPp(d)})` : ''} · ${esc(x.worst_grade)}${bribe(x)}`,
    );
  }
  lines.push(
    '',
    '<i>Прогноз меняет только CRV-часть (по будущему весу гейджа); награды и комиссии — как сейчас. 🗳 брайбы за голоса veCRV: идут голосующим, а не LP, но удерживают вес гейджа.</i>',
    DISCLAIMER,
  );
  return lines.join('\n');
}

/**
 * Четверг: прогноз среды против факта новой эпохи.
 * @param {any} db @param {number} runId @param {{ held?: Set<string>, n?: number }} [o]
 */
export function actualReport(db, runId, o = {}) {
  const held = o.held ?? new Set();
  const run = db.prepare('SELECT id, started_at FROM runs WHERE id = ?').get(runId);
  const fc = db
    .prepare(
      `SELECT id FROM runs WHERE kind = 'epoch_forecast' AND status = 'complete' AND id < ?
         AND started_at >= ? ORDER BY id DESC LIMIT 1`,
    )
    .get(run.id, run.started_at - 2 * 86_400);
  const now = rowsOf(db, runId);
  if (!fc)
    return [
      `🗓 <b>Новая эпоха</b> — прогноза не было (бот не работал в среду вечером). Текущий рейтинг: /top.`,
      DISCLAIMER,
    ].join('\n');
  const forecast = new Map(rowsOf(db, fc.id).map((x) => [x.name, x.apy_next_epoch ?? x.apy_entry]));
  const lines = [`🗓 <b>Новая эпоха</b>: прогноз среды против факта`, ''];
  for (const x of pick(now, held, (r) => r.apy_entry, o.n ?? 8)) {
    const f = forecast.get(x.name);
    lines.push(
      `${held.has(x.name) ? '★ ' : ''}${esc(x.name)}: ${f === undefined ? 'прогноза нет' : `прогноз ${pct(f)}`} · факт ${pct(x.apy_entry)}${f !== undefined && Math.abs(x.apy_entry - f) >= 0.0005 ? ` (${signedPp(x.apy_entry - f)})` : ''}${bribe(x)}`,
    );
  }
  lines.push('', DISCLAIMER);
  return lines.join('\n');
}

/**
 * Разослать отчёт эпохи владельцам: каждому чату — со своими позициями (★).
 * @param {{ db:any, kind:string, runId:number, chats:number[], alert:(a:{kind:string, chatId:number, text:string})=>Promise<any> }} p
 */
export async function sendEpochReport({ db, kind, runId, chats, alert }) {
  if (kind !== 'epoch_forecast' && kind !== 'epoch_actual') return 0;
  const wallets = walletsRepo(db).active();
  for (const chatId of chats) {
    const mine = wallets.filter((w) => w.chat_id === chatId).map((w) => w.address);
    const held = new Set(positionsRepo(db).latestFor(mine).map((p) => p.vault_name));
    const text = kind === 'epoch_forecast' ? forecastReport(db, runId, { held }) : actualReport(db, runId, { held });
    await alert({ kind, chatId, text });
  }
  return chats.length;
}
