// Записывает фикстуры ответов внешних API в tests/fixtures/ (T020).
// Большие ответы обрезаются до согласованного подмножества записей, чтобы контрактные тесты были быстрыми.
// Запуск: npm run fixtures:record
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../tests/fixtures/', import.meta.url));
const KEEP = 25;

async function get(url, timeoutMs = 180_000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

async function save(name, data) {
  await writeFile(DIR + name, JSON.stringify(data, null, 1));
  console.log('saved', name);
}

const lc = (s) => (s || '').toLowerCase();

async function main() {
  await mkdir(DIR, { recursive: true });

  // StakeDao: стейбл-стратегии (по tokensFilter usd) + несколько нестейбл для проверки фильтра.
  const sd = await get('https://api.stakedao.org/api/strategies/v2/curve/1.json');
  const stable = sd.filter((s) => (s.tokensFilter || []).includes('usd')).slice(0, KEEP);
  const other = sd.filter((s) => !(s.tokensFilter || []).includes('usd')).slice(0, 3);
  const strategies = [...stable, ...other];
  await save('stakedao-strategies.json', strategies);

  const gauges = new Set(strategies.map((s) => lc(s.gaugeAddress)));
  const lps = new Set(strategies.map((s) => lc(s.lpToken?.address)));

  const sdLb = await get('https://llama.box/curvedex/stakedao.json');
  await save('llamabox-stakedao.json', { ...sdLb, vaults: sdLb.vaults.filter((v) => gauges.has(lc(v.gauge))) });

  const cache = await get('https://llama.box/curvedex/cache.json');
  const pools = (Array.isArray(cache) ? cache : cache.pools || cache.data || []).filter(
    (p) => gauges.has(lc(p.gaugeAddress)) || lps.has(lc(p.lpTokenAddress)),
  );
  // базовые LP (3Crv и т.п.) монет метапулов — для оценки по монетам базового пула
  const coinAddrs = new Set(pools.flatMap((p) => (p.coinsAddresses || []).map(lc)));
  const basePools = (Array.isArray(cache) ? cache : cache.pools || cache.data || []).filter((p) =>
    coinAddrs.has(lc(p.lpTokenAddress)),
  );
  const cacheOut = Array.isArray(cache) ? [...pools, ...basePools] : { ...cache, pools: [...pools, ...basePools] };
  await save('llamabox-cache.json', cacheOut);

  for (const f of ['incentive_runway', 'new_incentives', 'depeg']) {
    await save(`llamabox-${f}.json`, await get(`https://llama.box/curvedex/${f}.json`));
  }
  const hist = await get('https://llama.box/curvedex/tvl_history.json');
  await save('llamabox-tvl_history.json', hist);

  // рейтинги: только токены Ethereum с оценкой Pharos, только нужные поля (полный файл ~1,8 МБ)
  const ratings = await get('https://llama.box/ratings/data/cache.json');
  const tokens = Object.fromEntries(
    Object.entries(ratings.tokens || {})
      .filter(([, v]) => v.chain === 'ethereum' && v.pharos)
      .map(([k, v]) => [
        k,
        { address: v.address, symbol: v.symbol, chain: v.chain, pharos: { id: v.pharos.id, grade: v.pharos.grade } },
      ]),
  );
  await save('llamabox-ratings.json', { generated_at: ratings.generated_at, tokens });

  const all = await get('https://api.curve.finance/v1/getAllGauges');
  const data = Object.fromEntries(
    Object.entries(all.data || {}).filter(([, g]) => gauges.has(lc(g.gauge)) || lps.has(lc(g.swap_token))),
  );
  await save('curve-gauges.json', { ...all, data });

  await save('pharos-grades.json', await get('https://api.pharos.watch/api/safety-grades'));
  await save(
    'defillama-prices.json',
    await get(
      'https://coins.llama.fi/prices/current/coingecko:ethereum,ethereum:0xD533a949740bb3306d119CC777fa900bA034cd52',
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
