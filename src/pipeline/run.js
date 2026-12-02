// @ts-check
// Цикл: сбор → строки волтов (APY на вход, риск) → запись в БД → рейтинг. Позиции, котировки и предложения — US2.
import { collectAll } from './collect.js';
import { runsRepo } from '../db/runs.js';
import { vaultsRepo } from '../db/vaults.js';
import { riskRepo } from '../db/risk.js';
import { transaction } from '../db/index.js';
import { entryApy } from '../domain/yield.js';
import { assessRisk } from '../domain/risk.js';
import { rank } from '../domain/ranking.js';
import { tvlGrowth14d } from '../sources/llamabox.js';
import { scrub } from '../lib/log.js';
import { effectiveApy } from '../domain/switch-rule.js';
import { yieldProfile } from './proposals.js';
import { collectRecurring } from './recurring.js';
import { capMerkl } from '../sources/merkl.js';
import { curveOnlyPools } from '../domain/curve-only.js';
import { toJson } from '../db/index.js';

/** Устойчивый APR регулярных наград (сумма по токенам) или null, если регулярных нет. */
const sustainedOf = (p) => {
  const rec = (p.temporaryParts ?? []).filter((x) => x.recurring);
  return rec.length ? rec.reduce((s, x) => s + x.sustainedApy, 0) : null;
};

/**
 * Строки волтов из собранных данных (чистая функция поверх data).
 * @param {Record<string, any>} data @param {Record<string, any>} sources @param {any} cfg @param {any} settings
 * @param {{ epoch?: 'now'|'next', deposit?: number }} [opts]
 */
export function buildRows(data, sources, cfg, settings = {}, opts = {}) {
  const deposit = opts.deposit ?? cfg.universe.position_usd;
  const pools = data.llamabox_or_curve_pools;
  const ctx = {
    ratingsMap: data.ratings_map,
    pharos: data.pharos.grades,
    lpCoins: pools.lpCoins,
    depeg: data.llamabox_depeg ?? null,
  };
  const ts = (name) => sources[name]?.fetched_at ?? null;
  return data.stakedao.map((sd) => {
    const gauge = sd.gauge ? (data.curve_gauges.get(sd.gauge) ?? null) : null;
    // Цена LP для оценки позиций и свопов — из одного источника (Curve getAllGauges lpTokenPrice) для всех волтов:
    // StakeDao lpPriceInUsd считается по своим ценам монет, и при оценке свопа A→B разные источники давали ошибку
    // в ~$1–2 на $8K (PYUSD/crvUSD 1,00648 у StakeDao против 1,00634 у Curve, 2026-12-01).
    // ставка Merkl — не выше, чем у самого Merkl (PYUSD/crvUSD 30.11.2026: 34 % у StakeDao, ~6 % у Merkl)
    const v = {
      ...capMerkl(sd, data.merkl?.get(sd.address)),
      lpPriceStakedao: sd.lpPrice,
      lpPrice: gauge?.lpPrice > 0 ? gauge.lpPrice : sd.lpPrice,
    };
    const pool = (v.gauge && pools.byGauge.get(v.gauge)) || pools.byLp.get(v.lpToken) || null;
    const lb = v.gauge ? (data.llamabox_stakedao?.get(v.gauge) ?? null) : null;
    const history = pool ? (data.llamabox_tvl_history?.get(pool.address) ?? null) : null;
    const runway = v.gauge ? (data.llamabox_runway?.get(v.gauge) ?? null) : null;
    const y = entryApy({ vault: v, gauge, pool, deposit, epoch: opts.epoch ?? 'now' });
    const growth = tvlGrowth14d(history);
    const risk = assessRisk(
      {
        coins: v.coins,
        tokensFilter: v.tokensFilter,
        gauge,
        temporaryShare: y.temporaryShare,
        tvlGrowth14d: growth,
        historyLen: history ? history.filter((x) => x !== null).length : null,
        sdTotal: v.apr.total,
        lbTotal: lb?.total ?? null,
        poolTvl: pool?.tvl ?? v.tvl,
        vaultTvl: v.tvl,
        deposit,
      },
      ctx,
      cfg,
      settings,
    );
    return {
      vault: v,
      gauge,
      pool,
      tvl: v.tvl,
      recurring: v.gauge ? (data.recurring?.get(v.gauge) ?? null) : null,
      // брайбы Votemarket за голоса по гейджу (US5): идут голосующим, поддерживают вес гейджа
      bribes: v.gauge ? (data.votemarket?.get(v.gauge) ?? null) : null,
      yield: y,
      risk,
      lbTotal: lb?.total ?? null,
      runwayWeeks: runway?.weeks ?? null,
      newIncentive: v.gauge ? (data.llamabox_new_incentives?.get(v.gauge) ?? null) : null,
      tvlGrowth14d: growth,
      sources: {
        stakedao: ts('stakedao'),
        pharos: ts('pharos'),
        curve_gauges: ts('curve_gauges'),
        pools: ts('llamabox_or_curve_pools'),
        llamabox_stakedao: ts('llamabox_stakedao'),
      },
    };
  });
}

/**
 * @param {{ db: import('../db/index.js').Db, http: import('../lib/http.js').Http, cfg: any, settings?: any,
 *           kind?: 'hourly'|'epoch_forecast'|'epoch_actual'|'manual', now?: () => number, log?: any }} p
 */
export async function runCycle({ db, http, cfg, settings = {}, kind = 'hourly', now = http.now, log }) {
  const runs = runsRepo(db);
  const runId = runs.start(kind, now());
  try {
    const { data, sources, missingRequired } = await collectAll(http, cfg);
    if (missingRequired.length) {
      runs.finish(runId, 'incomplete', sources, now());
      log?.warn({ runId, missingRequired }, 'цикл неполный: нет обязательных источников');
      return { runId, status: 'incomplete', sources, ranking: null, rows: [], missingRequired };
    }
    // регулярные награды гейджей (Blockscout, необязательно): «конец периода» не считается концом наград
    data.recurring = await collectRecurring({ db, http, strategies: data.stakedao, now: now(), log }).catch(
      () => new Map(),
    );
    const rows = buildRows(data, sources, cfg, settings);
    // прогноз на следующую эпоху (вес гейджа gauge_future_relative_weight) — в каждом цикле: дёшево, нужен в /top
    const nextRows = buildRows(data, sources, cfg, settings, { epoch: 'next' });
    const nextApy = new Map(nextRows.map((r) => [r.vault.address, r.yield.total]));
    for (const r of rows) r.apyNextEpoch = nextApy.get(r.vault.address) ?? null;
    persist(
      db,
      runId,
      rows,
      nextRows,
      now(),
      cfg.universe.position_usd,
      settings.horizon_days ?? cfg.rule.horizon_days,
    );
    // пулы Curve без волта StakeDao (необязательный источник getPools): отдельный список, без предложений
    const curveOnly = data.curve_pools_rewards
      ? curveOnlyPools({
          curvePools: data.curve_pools_rewards,
          stakedaoGauges: new Set(data.stakedao.map((s) => s.gauge).filter(Boolean)),
          gauges: data.curve_gauges,
          poolsIdx: data.llamabox_or_curve_pools,
          ctx: {
            ratingsMap: data.ratings_map,
            pharos: data.pharos.grades,
            lpCoins: data.llamabox_or_curve_pools.lpCoins,
            depeg: data.llamabox_depeg ?? null,
          },
          cfg,
          settings,
        })
      : [];
    persistCurveOnly(db, runId, curveOnly);
    const ranking = rank(rows);
    runs.finish(runId, 'complete', sources, now());
    return {
      runId,
      status: 'complete',
      sources,
      ranking,
      rows,
      curveOnly,
      prices: data.prices,
      missingRequired: [],
    };
  } catch (e) {
    try {
      runs.finish(runId, 'failed', { error: { status: 'down', error: scrub(e?.message ?? e) } }, now());
    } catch {
      /* run уже завершён */
    }
    throw e;
  }
}

function persist(db, runId, rows, nextRows, now, depositUsd, horizonDays) {
  const vaults = vaultsRepo(db);
  const risk = riskRepo(db);
  const next = new Map((nextRows || []).map((r) => [r.vault.address, r.yield.total]));
  transaction(db, () => {
    for (const r of rows) {
      const v = r.vault;
      const status = r.risk.flags.includes('killed_gauge')
        ? 'killed_gauge'
        : r.risk.flags.includes('depeg')
          ? 'depeg'
          : 'active';
      vaults.upsert(
        {
          address: v.address,
          lpToken: v.lpToken,
          gauge: v.gauge,
          pool: r.pool?.address ?? null,
          name: v.name,
          coins: v.coins,
          isStable: r.risk.isStable,
          status,
        },
        now,
      );
      vaults.snapshot(runId, v.address, {
        tvl_usd: v.tvl,
        pool_tvl_usd: r.pool?.tvl ?? null,
        lp_price_usd: v.lpPrice,
        apy_fees: r.yield.fees,
        apy_crv: r.yield.crv,
        apy_extras: r.yield.extras,
        apy_merkl: v.apr.extrasDetail.filter((x) => /merkl/i.test(x.label)).reduce((a, x) => a + x.apr, 0),
        apy_total_stakedao: v.apr.total,
        apy_total_llamabox: r.lbTotal,
        apy_entry: r.yield.total,
        apy_next_epoch: next.get(v.address) ?? null,
        temporary_share: r.yield.temporaryShare,
        rewards_runway_weeks: r.runwayWeeks,
        tvl_growth_14d: r.tvlGrowth14d,
        // эфф. APY на горизонт: временные награды — только на оплаченный срок (для честного /top)
        apy_effective: effectiveApy(yieldProfile(r, depositUsd, now), horizonDays),
        rewards_sustained_apy: sustainedOf(yieldProfile(r, depositUsd, now)),
        rewards_end: v.rewardsEnd ?? null,
        bribes_weekly_usd: r.bribes?.weeklyUsd ?? null,
        bribes_end: r.bribes?.end ?? null,
        sources: r.sources,
      });
      risk.save(runId, v.address, r.risk);
    }
  });
}

function persistCurveOnly(db, runId, list) {
  const ins = db.prepare(
    `INSERT INTO curve_only_snapshots (run_id, pool, gauge, name, pool_tvl_usd, apy_fees, apy_crv, apy_rewards, apy_total,
       rewards, worst_grade, flags) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  transaction(db, () => {
    for (const p of list)
      ins.run(
        runId,
        p.pool,
        p.gauge,
        p.name,
        p.tvl,
        p.fees,
        p.crv,
        p.total - p.fees - p.crv,
        p.total,
        toJson(p.rewards),
        p.risk.worstGrade,
        toJson(p.risk.flags),
      );
  });
}
