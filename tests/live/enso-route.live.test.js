// T048 spike: строит ли Enso маршрут волт StakeDao → волт StakeDao (route), и bundle redeem→route→deposit.
// Нужен ENSO_API_KEY в .env; без него тест пропускается. Результат записать в research.md R5,
// живой ответ сохранить в tests/fixtures/enso-route.json (вместо синтетического).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { loadDotEnv } from '../../src/config/index.js';
import { createHttp } from '../../src/lib/http.js';
import { quoteSwitch, buildRouteUrl, ENSO_BASE } from '../../src/sources/enso.js';

loadDotEnv();
const KEY = process.env.ENSO_API_KEY;
// Крупный держатель долей PYUSD/crvUSD не нужен: Enso строит маршрут для любого fromAddress (симуляция может упасть,
// но котировка строится). Адрес — волт BOLD/USDC как «кошелёк» с нулевым балансом допустим для котировки.
const WALLET = '0x000000000000000000000000000000000000dEaD';
const PYUSD_VAULT = '0x0f67c05a034fec0183ad74d3be42c8ba27f6c4c4';
const PYUSD_LP = '0x625e92624bc2d88619accc1788365a69767f6200';

test(
  'Enso: StakeDao vault → StakeDao vault',
  { skip: !KEY && 'нет ENSO_API_KEY', timeout: 120_000 },
  async () => {
    const http = createHttp();
    const sd = await http.json('https://api.stakedao.org/api/strategies/v2/curve/1.json', {
      source: 'stakedao',
    });
    const target = sd.data.find((s) => s.name === 'USDT/crvUSD');
    assert.ok(target);
    const params = {
      wallet: WALLET,
      vaultIn: PYUSD_VAULT,
      lpIn: PYUSD_LP,
      vaultOut: target.vault.toLowerCase(),
      lpOut: target.lpToken.address.toLowerCase(),
      shares: (1000n * 10n ** 18n).toString(),
      slippageBps: 30,
    };
    const q = await quoteSwitch(http, KEY, params);
    console.log('Enso quote:', {
      routeKind: q.routeKind,
      amountOut: q.amountOut,
      priceImpact: q.priceImpact,
      gas: String(q.gas),
      error: q.error,
    });
    assert.notEqual(q.routeKind, 'manual', `Enso не построил маршрут: ${q.error}`);
    const raw = await http
      .json(
        buildRouteUrl({
          ...params,
          fromAddress: WALLET,
          tokenIn: params.vaultIn,
          tokenOut: params.vaultOut,
          amountIn: params.shares,
        }),
        {
          source: 'enso',
          headers: { authorization: `Bearer ${KEY}` },
        },
      )
      .catch(() => null);
    if (raw)
      writeFileSync(
        new URL('../fixtures/enso-route.live.json', import.meta.url),
        JSON.stringify(raw.data, null, 1),
      );
    assert.ok(ENSO_BASE);
  },
);
