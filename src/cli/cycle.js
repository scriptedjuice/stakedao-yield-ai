// @ts-check
// CLI: npm run cycle [-- --dry-run] [--kind hourly|epoch_forecast|epoch_actual|manual] [--top N]
// --dry-run — БД в памяти, ничего не сохраняется; печатает рейтинг и «отсеяно».
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, loadDotEnv } from '../config/index.js';
import { openDb } from '../db/index.js';
import { settingsRepo, defaultSettings } from '../db/settings.js';
import { createHttp } from '../lib/http.js';
import { runCycle } from '../pipeline/run.js';

const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    kind: { type: 'string', default: 'manual' },
    top: { type: 'string', default: '15' },
  },
});

const p = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(2)}%` : '—');
const m = (x) => (Number.isFinite(x) ? `$${(x / 1e6).toFixed(2)}M` : '—');

loadDotEnv();
const { cfg, env } = loadConfig();
const db = openDb(values['dry-run'] ? ':memory:' : join(env.DATA_DIR, 'app.db'));
const settings = settingsRepo(db, defaultSettings(cfg)).all();
const t0 = Date.now();
const r = await runCycle({ db, http: createHttp(), cfg, settings, kind: /** @type {any} */ (values.kind) });

console.log(
  `\nЦикл #${r.runId} (${values.kind}${values['dry-run'] ? ', dry-run' : ''}): ${r.status} за ${((Date.now() - t0) / 1000).toFixed(1)} с`,
);
for (const [name, s] of Object.entries(r.sources)) {
  console.log(
    `  ${s.status.padEnd(8)} ${name}${s.required ? ' (обяз.)' : ''}${s.via ? ` via ${s.via}` : ''}${s.error ? ` — ${s.error}` : ''}`,
  );
}
if (!r.ranking) {
  console.log('\nРейтинг не построен: нет обязательных источников —', r.missingRequired.join(', '));
  process.exit(3);
}
console.log(`\nТоп (APY на вход $${cfg.universe.position_usd}, Pharos ≥ ${settings.min_pharos_grade}):`);
console.table(
  r.ranking.top.slice(0, Number(values.top)).map((x) => ({
    волт: x.vault.name,
    'APY вход': p(x.yield.total),
    StakeDao: p(x.vault.apr.total),
    'llama.box': p(x.lbTotal),
    временная: p(x.yield.temporaryShare),
    'runway нед': x.runwayWeeks ?? '—',
    'TVL пула': m(x.pool?.tvl ?? x.vault.tvl),
    'TVL волта': m(x.vault.tvl),
    Pharos: x.risk.worstGrade,
    флаги: x.risk.flags.join(',') || '—',
  })),
);
if (r.ranking.watch.length) {
  console.log('\nНа грани (оценка Pharos на 1–2 ступени ниже порога, не для переходов):');
  for (const x of r.ranking.watch.slice(0, Number(values.top)))
    console.log(
      `  ${p(x.yield.total).padStart(7)}  ${x.risk.worstGrade.padEnd(4)} пул ${m(x.pool?.tvl ?? x.vault.tvl).padStart(7)}  ${x.vault.name}`,
    );
}
console.log(`\nОтсеяно: ${r.ranking.excluded.length}`);
for (const e of r.ranking.excluded) console.log(`  ${e.name} — ${e.reason}`);
db.close();
