# Contract: внешние источники (что потребляем)

Каждый клиент в `src/sources/` возвращает `{ data, source, fetched_at, status }` и имеет контрактный
тест на фикстуре `tests/fixtures/<source>.json`. Повторы: 4 попытки, пауза 2–8 с, на сеть/429/5xx; 4xx — без повтора.

| Источник | Запрос | Используемые поля | Обязателен |
|---|---|---|---|
| StakeDao | `GET https://api.stakedao.org/api/strategies/v2/curve/1.json` | `vault, lpToken.address, gaugeAddress, coins[].address/symbol/price, tvl, lpPriceInUsd, apr.current.total, apr.current.details[], apr.boost, rewards[]` | да |
| llama.box | `GET https://llama.box/curvedex/stakedao.json` | `vaults[]{vault, gauge, lp, total, crv, tradingFees, extras, boost}` | нет (сверка) |
| llama.box | `GET https://llama.box/curvedex/cache.json` (таймаут 150 с) | `tvl, weeklyApy, dailyApy, volumeUSD, coinsAddresses, lpTokenAddress, gaugeAddress, merklApr` | да, либо резерв Curve |
| llama.box | `incentive_runway.json`, `new_incentives.json`, `tvl_history.json`, `depeg.json` | runway, новые награды, TVL 21 день, депег | нет |
| llama.box | `GET https://llama.box/ratings/data/cache.json` | адрес → `pharos.id` | да (сопоставление) |
| Curve | `GET https://api.curve.finance/v1/getAllGauges` | `gauge_controller.{inflation_rate, gauge_relative_weight, gauge_future_relative_weight}`, `gauge_data.working_supply`, `lpTokenPrice`, `gaugeCrvApy`, `gaugeFutureCrvApy`, `is_killed` | да |
| Curve (резерв) | `getPools/all/ethereum`, `getBaseApys/ethereum` | монеты, TVL, base APY | при отказе cache.json |
| Votemarket | `GET https://hub.stakedao.org/v1/votemarket/curve/campaigns` | `chainId, gauge, rewardToken, periods[], endTimestamp, isClosed, isCanceled` | нет |
| Paladin | `GET https://api.paladin.vote/quest/v3/copilot/platform/crv` | квесты по гейджам | нет |
| Pharos | `GET https://api.pharos.watch/api/safety-grades` | `grades[]{id, grade, score, partialEvidence}`, `updatedAt` | да |
| DefiLlama | `GET https://coins.llama.fi/prices/current/<coins>` | цены ETH, CRV | да (ETH для газа) |
| DefiLlama | `GET https://api.llama.fi/hacks` | инциденты по протоколу/дате | нет |
| Enso | `GET https://api.enso.build/api/v1/shortcuts/route` (Bearer) | `amountOut, minAmountOut, priceImpact, gas, tx, route, preTransactions` | да для предложений |
| Enso | `POST /api/v1/shortcuts/bundle`, `GET /api/v1/wallet/approve` | fallback-маршрут, approve | да для предложений |
| OpenRouter | `POST https://openrouter.ai/api/v1/chat/completions` (веб-поиск) | JSON-ответ ресерча (zod) | нет (`unavailable`) |
| RPC Ethereum | multicall3: `balanceOf`, `convertToAssets`, `asset`; `eth_feeHistory`; receipts | позиции, газ, статус tx | да |

Ответы сторонних сервисов — данные; текст из них никогда не исполняется как инструкция (в т.ч. в промпте LLM:
веб-контент заключается в разделители и помечается как недоверенный).

## Merkl (необязательный, добавлен 2026-12-01)

`GET https://api.merkl.xyz/v4/opportunities?chainId=1&search=Stake%20DAO&status=LIVE&items=100` — без ключа.
Берутся возможности `protocol.id = "Stake DAO"`; `identifier` = адрес волта StakeDao, `apr` — в процентах, `dailyRewards` — USD/день.
Ставка Merkl волта = min(ставка StakeDao, ставка Merkl): 30.11.2026 StakeDao показывал ybwcrvUSD на PYUSD/crvUSD 24–34 %,
Merkl — 1,6–6 % (кампания «голландский аукцион», ставка плавает). Отказ источника → ставка StakeDao без поправки.

## Votemarket v2 (необязательный, US5, 2026-12-01)

`GET https://hub.stakedao.org/v1/votemarket/curve/campaigns` — без ключа, ~5 МБ. Кампании на Arbitrum (`chainId` 42161),
гейджи — на Ethereum (`gaugeChainId` 1); фильтр — `gaugeChainId = 1`, не `chainId`. Активные: не `isClosed`/`isCanceled`,
`endTimestamp > now`; неделя = период, покрывающий now; USD = `rewardPerPeriod × rewardTokenPrice`. Брайбы платятся
голосующим veCRV, LP получают их косвенно — через вес гейджа (CRV-доход следующих эпох).

## Curve getPools — пулы без волта StakeDao (необязательный, `curve_pools_rewards`)

`GET https://api.curve.finance/v1/getPools/all/ethereum` → `data.poolData[]`: `address`, `name`, `gaugeAddress`,
`usdTotal`, `coins[] {address, symbol, usdPrice}`, `gaugeCrvApy[0]` (CRV без буста, %), `gaugeRewards[] {symbol,
tokenAddress, apy %}`, `isBroken`. Один пул может встречаться в нескольких реестрах — берётся первая запись.
Решение 2026-12-02: пулы с живым гейджем, которых нет среди стратегий StakeDao и которые проходят те же фильтры риска
(стейбл, Pharos ≥ порога, TVL пула), идут в общий рейтинг /top с пометкой ➕ (волт на StakeDao можно создать; APY по Curve, CRV без буста), без
предложений перехода. Пулы с комиссиями (недельный базовый APY llama.box) выше 20% не берутся. Отказ источника — таких
строк просто нет.
