import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('./fixtures/', import.meta.url));

export const fixture = (name) => JSON.parse(readFileSync(DIR + name, 'utf8'));

/** HTTP-заглушка: url (подстрока) → фикстура или функция; неизвестный URL → ошибка источника. */
export function fixtureHttp(routes, now = 1_796_060_000) {
  const calls = [];
  return {
    calls,
    now: () => now,
    async json(url, { source }) {
      calls.push(url);
      for (const [part, val] of Object.entries(routes)) {
        if (url.includes(part)) {
          if (val instanceof Error) throw Object.assign(val, { source });
          const data = typeof val === 'function' ? val(url) : typeof val === 'string' ? fixture(val) : val;
          return { data, source, fetched_at: now, status: 'ok' };
        }
      }
      throw Object.assign(new Error(`${source}: нет фикстуры для ${url}`), { source });
    },
  };
}

/** Все источники цикла на фикстурах. */
export const ALL_ROUTES = {
  'api.stakedao.org/api/strategies': 'stakedao-strategies.json',
  'curvedex/stakedao.json': 'llamabox-stakedao.json',
  'curvedex/cache.json': 'llamabox-cache.json',
  'curvedex/incentive_runway.json': 'llamabox-incentive_runway.json',
  'curvedex/new_incentives.json': 'llamabox-new_incentives.json',
  'curvedex/tvl_history.json': 'llamabox-tvl_history.json',
  'curvedex/depeg.json': 'llamabox-depeg.json',
  'ratings/data/cache.json': 'llamabox-ratings.json',
  getAllGauges: 'curve-gauges.json',
  'safety-grades': 'pharos-grades.json',
  'coins.llama.fi/prices': 'defillama-prices.json',
};

/** Маршрут Merkl (необязательный источник): без него ставки Merkl берутся из StakeDao как есть. */
export const MERKL_ROUTE = { 'api.merkl.xyz/v4/opportunities': 'merkl-stakedao.json' };

/** Маршрут Votemarket (необязательный источник): брайбы за голоса по гейджам. */
export const VOTEMARKET_ROUTE = { 'hub.stakedao.org/v1/votemarket': 'votemarket-campaigns.json' };
