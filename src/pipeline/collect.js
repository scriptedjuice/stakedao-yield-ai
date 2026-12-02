// @ts-check
// Сбор всех источников цикла параллельно. Обязательные — отказ делает цикл incomplete (FR-023);
// необязательные — отказ помечается down, цикл продолжается. llama.box cache.json → резерв Curve API (research R2).
import { fetchStrategies } from '../sources/stakedao.js';
import { fetchPharos } from '../sources/pharos.js';
import { fetchRatingsMap, fetchLlamabox } from '../sources/llamabox.js';
import { fetchGauges, fetchFallbackPools, fetchCurvePoolRewards } from '../sources/curve.js';
import { fetchPrices } from '../sources/defillama.js';
import { fetchMerkl } from '../sources/merkl.js';
import { fetchVotemarket } from '../sources/votemarket.js';
import { scrub } from '../lib/log.js';

/** Короткое описание ошибки: для zod — число проблем и первый путь, без простыни JSON. */
export function shortError(e) {
  if (Array.isArray(e?.issues) && e.issues.length) {
    const i = e.issues[0];
    return `схема ответа изменилась: ${e.issues.length} несоответствий, напр. ${i.path.join('.')}: ${i.message}`;
  }
  return scrub(e?.message ?? e).slice(0, 300);
}

const TASKS = {
  stakedao: (http) => fetchStrategies(http),
  pharos: (http) => fetchPharos(http),
  ratings_map: (http) => fetchRatingsMap(http),
  curve_gauges: (http) => fetchGauges(http),
  prices: (http) => fetchPrices(http),
  merkl: (http) => fetchMerkl(http),
  votemarket: (http) => fetchVotemarket(http),
  curve_pools_rewards: (http) => fetchCurvePoolRewards(http),
  llamabox_stakedao: (http) => fetchLlamabox(http, 'llamabox_stakedao'),
  llamabox_runway: (http) => fetchLlamabox(http, 'llamabox_runway'),
  llamabox_new_incentives: (http) => fetchLlamabox(http, 'llamabox_new_incentives'),
  llamabox_tvl_history: (http) => fetchLlamabox(http, 'llamabox_tvl_history'),
  llamabox_depeg: (http) => fetchLlamabox(http, 'llamabox_depeg'),
  llamabox_or_curve_pools: async (http) => {
    try {
      const r = await fetchLlamabox(http, 'llamabox_cache');
      return { ...r, via: 'llamabox' };
    } catch (e) {
      const r = await fetchFallbackPools(http);
      return { ...r, via: 'curve', fallbackReason: shortError(e) };
    }
  },
};

/**
 * @param {import('../lib/http.js').Http} http
 * @param {{ sources: { required: string[] } }} cfg
 * @returns {Promise<{ data: Record<string, any>, sources: Record<string, {status:string, fetched_at?:number, error?:string, via?:string, required:boolean}>, missingRequired: string[] }>}
 */
export async function collectAll(http, cfg) {
  const names = Object.keys(TASKS);
  const results = await Promise.allSettled(names.map((n) => TASKS[n](http)));
  const data = {};
  const sources = {};
  const missingRequired = [];
  names.forEach((name, i) => {
    const required = cfg.sources.required.includes(name);
    const r = results[i];
    if (r.status === 'fulfilled') {
      data[name] = r.value.data;
      sources[name] = {
        status: r.value.via === 'curve' ? 'degraded' : 'ok',
        fetched_at: r.value.fetched_at,
        required,
      };
      if (r.value.via) sources[name].via = r.value.via;
      if (r.value.fallbackReason) sources[name].error = r.value.fallbackReason;
    } else {
      sources[name] = { status: 'down', error: shortError(r.reason), required };
      if (required) missingRequired.push(name);
    }
  });
  return { data, sources, missingRequired };
}
