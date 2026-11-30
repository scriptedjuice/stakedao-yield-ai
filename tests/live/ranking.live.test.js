// Живая сверка рейтинга (SC-001): топ-3 волта против StakeDao API и llama.box stakedao.json.
// APY (при депозите → 0) ±0,5 п.п. с обоими, TVL ±2 % со StakeDao. Запуск: npm run test:live
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db/index.js';
import { runCycle } from '../../src/pipeline/run.js';
import { loadConfig } from '../../src/config/index.js';
import { createHttp } from '../../src/lib/http.js';
import { entryApy } from '../../src/domain/yield.js';

const { cfg } = loadConfig({ env: {} });

test('live cycle: top-3 match StakeDao and llama.box', { timeout: 300_000 }, async () => {
  const http = createHttp();
  const r = await runCycle({ db: openDb(':memory:'), http, cfg, kind: 'manual' });
  assert.equal(r.status, 'complete', JSON.stringify(r.sources));
  assert.ok(r.ranking.top.length >= 3, `в топе ${r.ranking.top.length}`);

  const sd = await http.json('https://api.stakedao.org/api/strategies/v2/curve/1.json', { source: 'check' });
  const bySd = new Map(sd.data.map((s) => [s.vault.toLowerCase(), s]));
  for (const x of r.ranking.top.slice(0, 3)) {
    const site = bySd.get(x.vault.address);
    assert.ok(site, `${x.vault.name} есть в StakeDao`);
    const apyZero = entryApy({ vault: x.vault, gauge: x.gauge, pool: x.pool, deposit: 1e-9 }).total;
    assert.ok(
      Math.abs(apyZero - site.apr.current.total / 100) <= 0.005,
      `${x.vault.name}: APY ${apyZero} vs StakeDao ${site.apr.current.total}%`,
    );
    if (x.lbTotal !== null)
      assert.ok(Math.abs(apyZero - x.lbTotal) <= 0.005, `${x.vault.name}: vs llama.box ${x.lbTotal}`);
    assert.ok(Math.abs(x.vault.tvl / site.tvl - 1) <= 0.02, `${x.vault.name}: TVL`);
  }
});
