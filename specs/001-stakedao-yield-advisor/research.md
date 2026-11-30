# Research: StakeDao Yield Advisor

Дата: 2026-11-30. Эндпоинты ниже проверены запросами в этот день, если не сказано иное.

## R1. Список волтов StakeDao и их доходность
- **Decision**: основной источник — `GET https://api.stakedao.org/api/strategies/v2/curve/1.json`
  (без ключа; 345 стратегий: `vault`, `lpToken`, `gaugeAddress`, `coins[]`, `tvl`, `lpPriceInUsd`,
  `apr.current.total` и `apr.current.details[]`, `apr.boost`, `rewards[]`, `tokensFilter`, `streaming`).
  Сверка — `https://llama.box/curvedex/stakedao.json` (473 записи: `total`, `boost`, `crv`,
  `tradingFees`, `extras` — уже нетто). Отбор стейблов: все `coins[]` — USD-стейблы по списку Pharos
  (по адресу) либо `tokensFilter` содержит `usd`.
- **Rationale**: тот же API питает app.stakedao.org/yield; llama.box — независимый «источник истины»
  по требованию пользователя.
- **Alternatives**: парсинг app.stakedao.org (SPA, хрупко) — отклонено; только on-chain — нет APR.

## R2. Пулы Curve, награды и прогноз эпохи
- **Decision**: llama.box CurveDEX: `cache.json` (пулы, `weeklyApy`, `dailyApy`, `volumeUSD`, `merklApr`,
  ответ до ~2 мин), `incentive_runway.json` (оплаченные недели наград), `new_incentives.json`,
  `tvl_history.json` (21 день TVL), `depeg.json`. Curve API `getAllGauges`
  (`gauge_relative_weight`, `gauge_future_relative_weight`, `inflation_rate`, `working_supply`, `is_killed`).
  Резерв при отказе `cache.json` — Curve `getPools/all/ethereum` + `getBaseApys/ethereum`.
- **Rationale**: перенос проверенной методики скилла stable-yield-scout (`core/curvebox.py`, `calc.py`,
  `references/formulas.md`), включая APY на вход с депозитом D и раннего входа.
- **Alternatives**: собственный индексатор — избыточно для Raspberry Pi.

## R3. Распределение наград (аналог crvhub)
- **Decision**: crvhub своего API не имеет; он читает Curve `getAllGauges`, RPC, Votemarket и Paladin.
  Берём напрямую:
  - Votemarket: `GET https://hub.stakedao.org/v1/votemarket/curve/campaigns` (5,4 МБ; `gauge`,
    `rewardToken`, `periods[]`, `endTimestamp`, `isClosed`). Старый `api-v3.stakedao.org/votemarket/curve`
    отвечает 410.
  - Paladin Quest: `https://api.paladin.vote/quest/v3/copilot/platform/crv` — 2026-11-30 ответ 521,
    поэтому источник **необязательный** (отказ → флаг, не блокирует).
  - Прогноз эпохи: `gauge_future_relative_weight`; пересчёт в среду ~20:00 UTC.
- **Rationale**: те же данные, что у crvhub, без скрейпинга.

## R4. Риск стейблов и новости
- **Decision**: Pharos `GET https://api.pharos.watch/api/safety-grades` (без ключа, `grades[]{id, score,
  grade, partialEvidence}`); сопоставление адрес → `pharos.id` через `https://llama.box/ratings/data/cache.json`
  (grade оттуда не брать — отстаёт). Инциденты: DefiLlama `GET https://api.llama.fi/hacks` (200, без ключа)
  + депег из `depeg.json`.
- **Новости/ресерч**: OpenRouter Chat Completions с веб-поиском (плагин `web` / суффикс модели `:online`),
  модель задаётся в `.env` (`OPENROUTER_MODEL`). Промпт с жёстким JSON-ответом
  `{verdict: block|downgrade|neutral, items[{date, title, url, token, impact}], summary}`; ответ валидируется
  схемой (zod), ссылки обязательны, без ссылки пункт отбрасывается. Тексты страниц — данные, не инструкции.
- **Rationale**: пользователь выбрал OpenRouter.
- **Проверка 2026-12-01 (бесплатный ключ)**: `/api/v1/key` — is_free_tier, бюджет $0, 50 запросов/сутки к моделям `:free`.
  Веб-плагин (`plugins:[{id:"web"}]`) отвечает 403 «Key limit exceeded» — он платный. Значит, новости приложение
  собирает само (DefiLlama hacks, депеги llama.box, оценки Pharos, RSS/открытые ленты) и передаёт модели как недоверенный
  текст; модель только классифицирует и пишет саммари. Тест JSON-схемы ресерча: nemotron-3.5-super-vl:free ✅ 21 с,
  ernie-5.5-flash-preview:free ✅ 4 с, nemotron-3-ultra-550b:free ✅ 40 с, gemma-4-31b-it:free — 429 у провайдера.
  Решение пользователя: основная nemotron-3-ultra-550b-a55b:free, запасная nemotron-3.5-super-vl:free
  (OPENROUTER_MODEL — список через запятую),
  не больше 40 запросов/сутки, кэш ресерча 12 ч, ресерч только для прошедших правило кандидатов.
- **Alternatives**: CryptoPanic API (ключ, платные лимиты) — как опциональный источник позже.

## R5. Котировка и транзакция перехода — Enso
- **Decision**: `GET https://api.enso.build/api/v1/shortcuts/route` (ключ Bearer) с
  `chainId=1, fromAddress=<кошелёк>, receiver=<кошелёк>, tokenIn=[vaultA], tokenOut=[vaultB],
  amountIn=[shares], slippage=<bps>, routingStrategy=router`. Ответ: `amountOut`, `minAmountOut`,
  `priceImpact`, `gas`, `tx{to,data,value}`, `route[]`, `preTransactions[]` (approve).
  Approve — `GET /api/v1/wallet/approve` на точную сумму. SDK `@ensofinance/sdk` (`EnsoClient.getRouteData`).
  StakeDao есть в списке протоколов Enso (`stakedao`).
- **Не проверено (нужен ключ)**: строит ли Enso прямой маршрут волт StakeDao → волт StakeDao.
  План: первая задача реализации — контрактный тест на живом запросе с ключом.
  Fallback: `POST /api/v1/shortcuts/bundle` — `redeem` (ERC4626 волт A → LP A) → `route` (LP A → LP B) →
  `deposit` (LP B → волт B). Если и это не строится — предложение с пометкой «выполнить вручную».
- **Статус 2026-11-30**: клиент реализован по OpenAPI (https://api.enso.build/api-json): priceImpact — bps (nullable),
  slippage — строка bps, массивы — повторяющимися параметрами (по умолчанию OpenAPI, не задокументировано явно),
  bundle — голый массив действий, ссылки {useOutputOfCallAt}. Фикстура tests/fixtures/enso-route.json синтетическая;
  после T048 заменить живым ответом. Ответ «нет маршрута» не задокументирован — 4xx (кроме 401/403/429) считается им.
- **Кредиты (замер 2026-12-01)**: бесплатный план — 100 тыс. кредитов навсегда; route стоит 309 (effort по умолчанию)
  и 220 (effort=light, тот же маршрут). Экономия: оценка издержек до котировки (газ 1,9 млн + 5 bps), одна котировка
  на позицию за цикл, пауза 6 ч для пары, без котировок при активном предложении, light в часовом цикле, порог остатка
  enso_min_credits (10 тыс.) выключает автоматические котировки. Ожидаемо ≤ 4 котировки/сутки на позицию.
  Кнопка 🔄 тоже light (точная котировка этого маршрута стоила 599 кредитов); точная — только перед подписью (US4).
- **Газ (разбор свопа 2026-11-30, tx 0xddab3f…)**: факт 3 694 404 газа по 0,285 gwei ($1,71). Котировка бота в 19:55
  с тем же маршрутом (calldata ~15,8 КБ, как у транзакции) содержала оценку Enso ≈ 3,43 млн (+8 % к факту). Ошибка
  «$1,01» — в цене газа (средняя 1,2·base + tip = 0,181 gwei), а не в единицах; «×2» было неверным выводом из сравнения
  с котировкой другой пары (1,84 млн). Для одной пары Enso каждый раз строит разный маршрут (3 котировки за 40 мин:
  calldata 5–16 КБ; свежая — 3 шага, 2,74 млн газа), поэтому газ берётся из конкретной котировки + 15 %, цена — maxFee
  (2·base + tip). Для котировки 19:55 это $1,84 против факта $1,71. Оценка и цена газа сохраняются в swap_quotes
  (gas_units, gas_price_wei) для сверки с фактом исполнения (US4).
- **Стоимость light-котировки** зависит от маршрута: 220 кредитов (короткий), 527 (BOLD/USDC → PYUSD/crvUSD).
- **Rate limit**: 10 rps, кредиты в заголовках `x-enso-credits-*`; котировки только для топ-N кандидатов.

## R6. Позиции пользователя
- **Decision**: волты StakeDao v2 — ERC4626 (проверено: `asset()` волта PYUSD/crvUSD возвращает LP
  `0x625e…6200`, `totalAssets()` отвечает). Позиции: multicall `balanceOf(wallet)` по всем стейбл-волтам +
  LP-токенам + гейджам Curve, затем `convertToAssets(shares)` × `lpPriceInUsd`. Библиотека — `viem`
  (multicall3), RPC пользователя (Alchemy/Infura) с запасным публичным.
- **Alternatives**: Enso `/wallet/balances` — тратит кредиты и не гарантирует распознавание волтов.

## R7. Экономика перехода (детерминированно)

Срок временных наград (FR-012) — по StakeDao `rewards[].end` (ближайший конец награды с apr > 0); incentive_runway
llama.box описывает инсентивы голосования (Votemarket/Votium) для гейджа, а не награды LP, поэтому в правило не идёт.
Срок неизвестен → одна эпоха (7 дней). Горизонт выгоды — 30 дней.

**Регулярные награды гейджа (проверка 2026-12-01).** Награды гейджей Curve идут периодами по 7 дней, и «конец периода»
у регулярно пополняемой награды — конец недели, а не конец наград. BOLD/USDC: Liquity (контракт CurveV2GaugeRewards,
claimForInitiative) пополняет гейдж BOLD каждую среду, 80 недель подряд (история — Blockscout API без ключа; публичные
RPC без ключа логи не отдают). Модель: награда «… APR - Curve gauge» регулярна, если ≥ 4 пополнений за 63 дня,
медианный интервал 5–9 дней и последнее не старше 9 дней; после конца текущего периода считается устойчивый уровень
= текущий APR × медиана последних 8 пополнений / последнее пополнение (всплеск 50–62 тыс. BOLD при обычных ~5 тыс.
не искажает). Живой результат: BOLD/USDC 21,24 % ном. → 5,59 % эфф. (было 3,7 %), устойчиво 2,02 %. Кэш 12 ч,
≤ 25 запросов к Blockscout за цикл, источник необязательный.

```
valueIn   = convertToAssets_A(shares) × lpPrice_A
valueOut  = convertToAssets_B(amountOut) × lpPrice_B          # из котировки Enso
gasUsd    = gas × gasPrice × ethUsd                            # gasPrice — eth_feeHistory, ethUsd — coins.llama.fi
swapPnl   = valueOut − valueIn − gasUsd                        # «своп с прибылью», если > minSwapProfitUsd
cost      = gasUsd + max(0, valueIn − valueOut)
apy_X     = APY на вход с депозитом D (формулы stable-yield-scout); временная часть —
            только на оплаченный срок (incentive_runway), за его пределами = 0
dailyGain = valueIn × (apy_B − apy_A) / 365
payback   = cost / dailyGain   (дни)
Правило (а): apy_B > apy_A ∧ riskB ≥ riskA ∧ payback ≤ maxPaybackDays (2) ∧ priceImpact ≤ 0,3 %
Правило (б): |apy_B − apy_A| ≤ apyTolerance (0,5 п.п.) ∧ riskB ≥ riskA ∧ swapPnl ≥ minSwapProfitUsd
```

## R8. Страница подписи и доступ с телефона
- **Decision**: Telegram Mini App (кнопка `web_app` в сообщении) → HTTPS-страница на Raspberry Pi,
  опубликованная через **Cloudflare Tunnel** (свой домен) или **Tailscale Funnel** (`*.ts.net`, без домена).
  Подключение кошелька — Reown AppKit (WalletConnect) + viem; страница собирается Vite в статику.
  Доступ: одноразовый токен предложения (HMAC, TTL 15 мин) + проверка Telegram `initData` (HMAC от токена бота).
  Котировка Enso запрашивается заново при открытии и перед подписью.
- **Alternatives**: обычная ссылка без Mini App — оставлена как резерв (тот же URL).

## R9. Стек на Raspberry Pi
- **Decision**: Node.js 26 LTS (ARM64), ESM, JavaScript + JSDoc-типизация (`// @ts-check`) без сборки бэкенда.
  - HTTP: Fastify; Telegram: grammY; блокчейн: viem; Enso: `@ensofinance/sdk`;
  - БД: встроенный `node:sqlite` (без нативной сборки); миграции — SQL-файлы;
  - планировщик: croner; валидация конфигов и ответов API: zod; логи: pino;
  - тесты: встроенный `node:test` + фикстуры ответов API; HTTP-моки — undici `MockAgent`;
  - процесс — systemd unit (Docker не обязателен).
- **Rationale**: минимум нативных зависимостей и памяти (принцип VI).
- **Alternatives**: TypeScript со сборкой — лишний шаг на Pi; better-sqlite3 — нативная сборка на ARM.

## R10. Расписание
- Каждый час: Pharos → StakeDao → llama.box/Curve → Votemarket/Paladin → рейтинг → позиции →
  котировки Enso для топ-N → правило → ресерч (только для прошедших правило) → уведомление.
- Среда ~20:00 UTC: пересчёт по весам следующей эпохи; четверг — факт против прогноза.
- TTL данных: Pharos 2 ч, остальные 2 ч, котировка Enso 2 мин (на странице подписи).
