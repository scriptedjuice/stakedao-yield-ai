---
description: "Task list for StakeDao Yield Advisor"
---

# Tasks: StakeDao Yield Advisor

**Input**: Design documents from `specs/001-stakedao-yield-advisor/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: включены — конституция, принцип V (Test-First): тесты формул и контрактные тесты источников пишутся
до реализации и должны падать.

**Organization**: задачи сгруппированы по user stories из spec.md.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: можно выполнять параллельно (разные файлы, нет зависимостей от незавершённых задач)
- **[Story]**: US1…US5 из spec.md
- Пути — от корня репозитория (single project: `src/`, `tests/`, `webapp/`, `deploy/`)

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: инициализация проекта Node.js 26 LTS

- [X] T001 Создать `package.json` (type: module, engines node >=26, scripts: `start`, `cycle`, `test`, `test:live`, `lint`, `build:webapp`, `fixtures:record`) и структуру каталогов `src/{config,db,lib,sources,domain,chain,research,pipeline,bot,web,scheduler}`, `tests/{fixtures,unit,contract,integration,live}`, `webapp/`, `deploy/` по plan.md
- [X] T002 Установить зависимости: fastify, @fastify/static, grammy, viem, @ensofinance/sdk, zod, croner, pino, yaml; dev: eslint, @eslint/js, prettier, c8 — в `package.json`
- [X] T003 [P] Настроить ESLint (flat config) и Prettier в `eslint.config.js`, `.prettierrc`; `// @ts-check` + `jsconfig.json` для проверки JSDoc
- [X] T004 [P] Создать `.gitignore` (`.env`, `data/`, `node_modules/`, `web/public/`), `.env.example` со всеми переменными из contracts/config.md без значений
- [X] T005 [P] Создать `config.yaml` с параметрами из contracts/config.md (min_pharos_grade "C+")
- [X] T006 [P] Создать каркас `webapp/` (Vite, `webapp/vite.config.js` с outDir `../src/web/public`, `webapp/index.html`, `webapp/src/main.js`) и скрипт `build:webapp`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: конфиг, БД, HTTP-клиент, общие источники — нужно всем историям

**⚠️ CRITICAL**: работа над историями начинается после этой фазы

### Тесты фундамента (пишутся первыми, должны падать)

- [X] T007 [P] Юнит-тест загрузки конфига (обязательные переменные, ошибка с именем переменной без значения, zod-валидация config.yaml) в `tests/unit/config.test.js`
- [X] T008 [P] Юнит-тест HTTP-клиента: 4 повтора на сеть/429/5xx с паузой 2–8 с, без повтора на 4xx, таймаут — в `tests/unit/http.test.js` (undici MockAgent)
- [X] T009 [P] Юнит-тест шкалы оценок Pharos (A+ > … > F > NR, сравнение, «*» для partialEvidence) в `tests/unit/grades.test.js`
- [X] T010 [P] Тест миграций БД в памяти: все таблицы data-model.md создаются, повторный запуск идемпотентен — `tests/unit/db.test.js`

### Реализация фундамента

- [X] T011 Реализовать загрузку `.env` + `config.yaml` со схемой zod в `src/config/index.js` (переменные из contracts/config.md; Settings по умолчанию из data-model.md Settings)
- [X] T012 [P] Реализовать логгер pino с маскированием секретов в `src/lib/log.js`
- [X] T013 [P] Реализовать HTTP-клиент на fetch с повторами/бэкоффом/таймаутами и результатом `{data, source, fetched_at, status}` в `src/lib/http.js`
- [X] T014 [P] Реализовать утилиты адресов (lowercase, checksum-валидация через viem) и времени UTC/эпох Curve (четверг 00:00 UTC) в `src/lib/addresses.js`, `src/lib/time.js`
- [X] T015 [P] Реализовать шкалу и сравнение оценок Pharos в `src/domain/grades.js` (data-model.md RiskAssessment.worst_grade)
- [X] T016 Создать SQL-миграции всех сущностей data-model.md (Run, Vault, YieldSnapshot, GaugeRewards, RiskAssessment, Wallet, Position, SwapQuote, Proposal, ResearchSummary, Execution, Settings) в `src/db/migrations/001_init.sql`; типы по data-model.md (wei — TEXT, USD/доли — REAL, время — INTEGER)
- [X] T017 Реализовать подключение `node:sqlite`, раннер миграций и интерфейс репозиториев (с возможностью замены на better-sqlite3) в `src/db/index.js`
- [X] T018 [P] Реализовать репозиторий Run со статусами `running → complete | incomplete | failed` и полем `sources` (data-model.md Run.status, Run.sources) в `src/db/runs.js`
- [X] T019 [P] Реализовать репозиторий Settings с начальными значениями из config.yaml и валидацией диапазонов (data-model.md Settings) в `src/db/settings.js`
- [X] T020 Скрипт записи фикстур с живых API (обрезка до 20 записей на источник, без секретов) в `scripts/record-fixtures.js`; записать фикстуры всех источников contracts/external-sources.md в `tests/fixtures/`
- [X] T021 [P] Контрактный тест Pharos на фикстуре в `tests/contract/pharos.test.js`
- [X] T022 [P] Контрактный тест сопоставления адрес → pharos.id (llama.box ratings cache) в `tests/contract/llamabox-ratings.test.js`
- [X] T023 [P] Контрактный тест цен DefiLlama (ETH, CRV) в `tests/contract/defillama-prices.test.js`
- [X] T024 [P] Реализовать клиент Pharos (`safety-grades`, TTL 2 ч) в `src/sources/pharos.js`
- [X] T025 [P] Реализовать клиент сопоставления адрес → pharos.id в `src/sources/llamabox.js` (функция `loadRatingsMap`)
- [X] T026 [P] Реализовать клиент цен и hacks DefiLlama в `src/sources/defillama.js`
- [X] T027 Реализовать viem-клиент (основной + запасной RPC, multicall3) и оценку газа (`eth_feeHistory`) в `src/chain/client.js`, `src/chain/gas.js`
- [X] T028 Реализовать точку входа: конфиг → БД → (планировщик, бот, HTTP подключаются в историях) и `GET /healthz` по contracts/http-api.md в `src/index.js`, `src/web/server.js`

**Checkpoint**: фундамент готов, `npm test` зелёный

---

## Phase 3: User Story 1 — Рейтинг стейбл-пулов с учётом риска (Priority: P1) 🎯 MVP

**Goal**: ежечасный рейтинг стейбл-волтов StakeDao на Ethereum с APY на вход, риском, источником каждого
числа; команды `/top` и `/status`.

**Independent Test**: `npm run cycle -- --dry-run` и `/top` выдают рейтинг; значения совпадают с
app.stakedao.org/yield и llama.box (APY ±0,5 п.п., TVL ±2 %) — quickstart сценарий 3.

### Tests for User Story 1 ⚠️ (сначала, должны падать)

- [X] T029 [P] [US1] Контрактный тест StakeDao strategies (поля из contracts/external-sources.md, разбор `apr.current.details[]`) в `tests/contract/stakedao.test.js`
- [X] T030 [P] [US1] Контрактный тест llama.box `stakedao.json`, `cache.json`, `incentive_runway.json`, `new_incentives.json`, `tvl_history.json`, `depeg.json` в `tests/contract/llamabox.test.js`
- [X] T031 [P] [US1] Контрактный тест Curve `getAllGauges` и резерва `getPools`/`getBaseApys` в `tests/contract/curve.test.js`
- [X] T032 [P] [US1] Юнит-тесты APY на вход с депозитом D (native, агрегатор с dilution, постоянные потоки, пустой гейдж) — значения из формул stable-yield-scout `references/formulas.md` — в `tests/unit/yield.test.js`
- [X] T033 [P] [US1] Юнит-тесты риска: худшая оценка монет и базового LP, флаги depeg/killed_gauge/new_pool/rewards_spike/tvl_drop/low_exit_liquidity/source_mismatch/partial_rating, исключение ниже C+ — в `tests/unit/risk.test.js`
- [X] T034 [P] [US1] Юнит-тесты рейтинга: фильтр стейблов, min TVL, «отсеяно» с причиной, сортировка — в `tests/unit/ranking.test.js`
- [X] T035 [P] [US1] Интеграционный тест цикла на фикстурах: complete при всех источниках; incomplete и отсутствие рейтинга-рекомендаций при отказе обязательного источника — в `tests/integration/cycle-ranking.test.js`

### Implementation for User Story 1

- [X] T036 [P] [US1] Реализовать клиент StakeDao strategies → нормализованные Vault + составляющие APY в `src/sources/stakedao.js`
- [X] T037 [P] [US1] Дополнить `src/sources/llamabox.js`: `stakedao.json`, `cache.json` (таймаут 150 с), runway, new_incentives, tvl_history, depeg
- [X] T038 [P] [US1] Реализовать клиент Curve (`getAllGauges`, резерв пулов) в `src/sources/curve.js`
- [X] T039 [US1] Реализовать репозитории Vault и YieldSnapshot (data-model.md Vault.address, Vault.status, Vault.is_stable, YieldSnapshot.apy_total_llamabox, YieldSnapshot.temporary_share, YieldSnapshot.sources) в `src/db/vaults.js`
- [X] T040 [US1] Реализовать APY на вход и временную часть в `src/domain/yield.js` (data-model.md YieldSnapshot.apy_entry, YieldSnapshot.temporary_share)
- [X] T041 [US1] Реализовать оценку риска и флаги в `src/domain/risk.js` и репозиторий `src/db/risk.js` (data-model.md RiskAssessment.worst_grade, RiskAssessment.flags, RiskAssessment.excluded_reason; порог min_pharos_grade из Settings, по умолчанию C+)
- [X] T042 [US1] Реализовать рейтинг и «отсеяно» в `src/domain/ranking.js`
- [X] T043 [US1] Реализовать цикл сбора: параллельные источники, проверка обязательных, запись Run/Vault/YieldSnapshot/RiskAssessment в `src/pipeline/collect.js`, `src/pipeline/run.js`
- [X] T044 [US1] Реализовать CLI `npm run cycle [--dry-run] [--kind]` с печатью топа и «отсеяно» в `src/cli/cycle.js`
- [X] T045 [US1] Реализовать Telegram-бота: whitelist chat id, `/start`, `/top [n]`, `/status` по contracts/telegram-bot.md в `src/bot/index.js`, `src/bot/format.js`
- [X] T046 [US1] Реализовать планировщик (ежечасно, защита от параллельных циклов) в `src/scheduler/index.js` и подключить бота и планировщик в `src/index.js`
- [X] T047 [US1] Живая сверка: `tests/live/ranking.live.test.js` — топ-3 волта против StakeDao API и llama.box (SC-001)

**Checkpoint**: MVP — рейтинг работает и проверяется независимо

---

## Phase 4: User Story 2 — Мониторинг позиции и предложение перехода (Priority: P1)

**Goal**: адреса пользователя → позиции в волтах → котировки Enso → правило (а)/(б) → дедупликация →
сообщение-предложение.

**Independent Test**: тестовый адрес с позицией в волте A и кандидат B с более высоким APY → одно
предложение с корректной окупаемостью; повторный цикл не шлёт дубль (quickstart сценарий 4).

### Tests for User Story 2 ⚠️

- [X] T048 [US2] **Spike** (2026-12-01: прямой route волт→волт строится; фикстура — живой ответ): живой тест Enso route волт StakeDao → волт StakeDao (и bundle redeem → route → deposit) с `ENSO_API_KEY`; результат зафиксировать в research.md R5 — `tests/live/enso-route.live.test.js`
- [X] T049 [P] [US2] Контрактный тест Enso route/bundle/approve на фикстурах в `tests/contract/enso.test.js`
- [X] T050 [P] [US2] Юнит-тесты правила: (а) окупаемость ≤ 2 дн, APY выше, риск не хуже; (б) APY в допуске ±0,5 п.п. и swapPnl ≥ min; отказ при price impact > 0,3 %; временная часть только на runway; `allow_worse_risk` — в `tests/unit/switch-rule.test.js`
- [X] T051 [P] [US2] Юнит-тесты дедупликации (активное sent/signing, изменение выгоды < 20 % за 24 ч, истечение старого предложения) в `tests/unit/dedupe.test.js`
- [X] T052 [P] [US2] Юнит-тест позиций: multicall balanceOf/convertToAssets, стоимость USD, LP без стейкинга и гейдж Curve — `tests/unit/positions.test.js` (мок viem-транспорта)
- [X] T053 [P] [US2] Интеграционный тест: позиция → котировки → предложение → сообщение в фейковый Telegram API; дубль не отправляется — `tests/integration/proposal-flow.test.js`

### Implementation for User Story 2

- [X] T054 [P] [US2] Реализовать репозиторий Wallet и команды `/wallet add|rm|list` (checksum-валидация) в `src/db/wallets.js`, `src/bot/commands/wallet.js` (data-model.md Wallet.address, Wallet.chat_id)
- [X] T055 [US2] Реализовать сканер позиций (vault / lp_unstaked / curve_gauge) в `src/chain/positions.js` и репозиторий `src/db/positions.js` (data-model.md Position.kind, Position.shares, Position.value_usd, Position.apy_current)
- [X] T056 [US2] Реализовать клиент Enso (route; fallback bundle; approve на точную сумму; учёт `x-enso-credits-*`, ≤ 10 rps) в `src/sources/enso.js`
- [X] T057 [US2] Реализовать репозиторий котировок в `src/db/quotes.js` (data-model.md SwapQuote.route_kind, SwapQuote.price_impact, SwapQuote.tx, SwapQuote.expires_at)
- [X] T058 [US2] Реализовать экономику и правило (а)/(б) по research.md R7 в `src/domain/switch-rule.js` (data-model.md Proposal.rule, Proposal.payback_days, Proposal.swap_pnl_usd, Proposal.gain_30d_usd)
- [X] T059 [US2] Реализовать дедупликацию в `src/domain/dedupe.js` (Settings.dedupe_hours)
- [X] T060 [US2] Реализовать репозиторий Proposal с переходами статусов из data-model.md (Proposal.status, Proposal.token_hash, Proposal.expires_at) в `src/db/proposals.js`
- [X] T061 [US2] Подключить этап позиций → котировки топ-N → правило → дедупликация → сохранение в `src/pipeline/proposals.js` и в `src/pipeline/run.js`
- [X] T062 [US2] Реализовать сообщение-предложение и кнопки «Отклонить»/«Детали» (кнопка «Выполнить» — заглушка-ссылка до US4), `/positions`, `/proposals`, `/settings`, `/set`, `/pause`, `/resume`, `/run` по contracts/telegram-bot.md в `src/bot/notify.js`, `src/bot/commands/*.js`
- [X] T063 [US2] Срочные уведомления о позиции в волте с killed_gauge/depeg/paused и о деградации источников (не чаще 6 ч) в `src/bot/alerts.js`

**Checkpoint**: US1 + US2 — полноценные рекомендации без исполнения

---

## Phase 5: User Story 3 — Ресерч новостей и саммари (Priority: P2)

**Goal**: перед отправкой предложения — ресерч новостей через OpenRouter (веб-поиск) + DefiLlama hacks,
саммари ≤ 8 строк со ссылками, вердикт block/downgrade/neutral/unavailable.

**Independent Test**: для заданного пула формируется саммари со ссылками; при инциденте в тестовых
данных предложение блокируется; без ключа — «ресерч не выполнен».

### Tests for User Story 3 ⚠️

- [X] T064 [P] [US3] Юнит-тест zod-валидации ответа LLM (обязательный url, ≤ 8 строк, отбрасывание пунктов без ссылки, мусорный/инъекционный текст не меняет вердикт-схему) в `tests/unit/research-schema.test.js`
- [X] T065 [P] [US3] Контрактный тест клиента OpenRouter на фикстуре в `tests/contract/openrouter.test.js`
- [X] T066 [P] [US3] Интеграционный тест: block → предложение `blocked` и предупреждение; unavailable → отправка с пометкой; кэш 12 ч — `tests/integration/research-flow.test.js`

### Implementation for User Story 3

- [X] T067 [P] [US3] Реализовать клиент OpenRouter (веб-поиск, модель из конфига, таймауты) в `src/research/openrouter.js`
- [X] T068 [US3] Реализовать промпт (недоверенный веб-контент в разделителях), сбор токенов/протоколов пула, учёт DefiLlama hacks и вердикт в `src/research/researcher.js`, `src/research/prompt.js`
- [X] T069 [US3] Реализовать репозиторий ResearchSummary с кэшем (data-model.md ResearchSummary.verdict, ResearchSummary.items, ResearchSummary.summary, ResearchSummary.cache_until) в `src/db/research.js`
- [X] T070 [US3] Встроить ресерч перед отправкой (draft → blocked | sent) в `src/pipeline/proposals.js` и блок «Ресерч» в `src/bot/notify.js`

**Checkpoint**: предложения проходят ресерч

---

## Phase 6: User Story 4 — Выполнение перехода по кнопке (Priority: P2)

**Goal**: Telegram Mini App: свежая котировка, проверка адреса, approve на точную сумму, подпись
кошельком пользователя, отслеживание receipt и сообщение о результате.

**Independent Test**: на малой сумме переход A→B через Mini App; результат в пределах проскальзывания;
чужой кошелёк блокируется (quickstart сценарий 6).

### Tests for User Story 4 ⚠️

- [ ] T071 [P] [US4] Тесты авторизации: HMAC одноразового токена (TTL 15 мин, хранится только хеш) и проверка Telegram `initData` (whitelist, auth_date ≤ 1 ч) в `tests/unit/web-auth.test.js`
- [ ] T072 [P] [US4] Контрактные тесты HTTP API (`GET /api/proposals/:id`, `POST …/quote` с `wallet_mismatch` и `stale`, `POST …/submitted`, `POST …/reject`, коды 401/404/409/422/503) по contracts/http-api.md в `tests/contract/http-api.test.js` (fastify.inject)
- [ ] T073 [P] [US4] Юнит-тест отслеживания receipt и расчёта отклонения от котировки в `tests/unit/execution.test.js`

### Implementation for User Story 4

- [ ] T074 [US4] Реализовать генерацию/проверку одноразового токена и `initData` в `src/web/auth.js` (data-model.md Proposal.token_hash, Proposal.expires_at)
- [ ] T075 [US4] Реализовать маршруты API по contracts/http-api.md с повторной проверкой правила при `quote` и переходами `sent → signing | stale`, `signing → submitted` в `src/web/routes/proposals.js`
- [ ] T076 [US4] Реализовать отслеживание транзакций и репозиторий Execution (data-model.md Execution.tx_hash, Execution.received_value_usd, Execution.slippage_vs_quote, Execution.status) в `src/chain/tx-watch.js`, `src/db/executions.js`; сообщение о результате в `src/bot/notify.js`
- [ ] T077 [US4] Реализовать Mini App: инициализация Telegram WebApp, загрузка предложения, Reown AppKit (WalletConnect) + viem, проверка адреса, показ amountOut/minAmountOut/price impact/газа/approve, отправка approve и основной tx, предупреждение `stale` — в `webapp/src/main.js`, `webapp/src/wallet.js`, `webapp/src/ui.js`
- [ ] T078 [US4] Раздача собранной статики `GET /app` через @fastify/static и кнопка `web_app` «Выполнить» с `PUBLIC_BASE_URL` в `src/web/server.js`, `src/bot/notify.js`
- [ ] T079 [US4] Инвалидация старой ссылки при новом предложении по той же позиции (`sent → expired`) в `src/pipeline/proposals.js`

**Checkpoint**: полный цикл «уведомление → подпись → результат»

---

## Phase 7: User Story 5 — Распределение наград Curve и прогноз эпохи (Priority: P3)

**Goal**: Votemarket/Paladin, веса текущей и следующей эпохи, runway наград; пересчёт в среду, факт в четверг.

**Independent Test**: для пула с наградами, заканчивающимися < 1 нед., — флаг `rewards_ending` и прогнозный
APY ниже текущего (quickstart сценарий 7).

### Tests for User Story 5 ⚠️

- [X] T080 [P] [US5] Контрактные тесты Votemarket campaigns (Paladin — с T083) (включая отказ 5xx → optional down) в `tests/contract/votemarket.test.js`, `tests/contract/paladin.test.js`
- [X] T081 [P] [US5] Юнит-тесты прогноза эпохи (future weight → CRV APY, k-коэффициент агрегатора, ранний вход edge_usd) и `rewards_ending` в `tests/unit/epoch.test.js`

### Implementation for User Story 5

- [X] T082 [P] [US5] Реализовать клиент Votemarket (`hub.stakedao.org/v1/votemarket/curve/campaigns`, фильтр chainId=1, активные периоды) в `src/sources/votemarket.js`
- [ ] T083 [P] [US5] Реализовать клиент Paladin (необязательный) в `src/sources/paladin.js` — отложено: Votemarket покрывает 53 гейджа StakeDao, Paladin пока не нужен
- [X] T084 [US5] Реализовать репозиторий GaugeRewards (data-model.md GaugeRewards.weight_now, GaugeRewards.weight_next, GaugeRewards.votemarket_campaigns, GaugeRewards.is_killed) в `src/db/gauges.js` — упрощено: брайбы и прогноз хранятся в yield_snapshots (bribes_weekly_usd, bribes_end, apy_next_epoch), без отдельной таблицы
- [X] T085 [US5] Реализовать прогноз эпохи и флаг `rewards_ending` в `src/domain/epoch.js`; заполнять YieldSnapshot.apy_next_epoch (data-model.md YieldSnapshot.apy_next_epoch) и учитывать в `src/domain/switch-rule.js`
- [X] T086 [US5] Задачи планировщика `epoch_forecast` (ср 20:00 UTC) и `epoch_actual` (чт 00:30 UTC) с отчётом «прогноз vs факт» в бот — `src/scheduler/index.js`, `src/pipeline/epoch.js`
- [X] T087 [US5] Показ наград (кампании, runway) в `/top` и в сообщении-предложении — `src/bot/format.js`

**Checkpoint**: все истории работают

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T088 [P] systemd unit и инструкции туннеля (Cloudflare Tunnel и Tailscale Funnel) в `deploy/stakedao-yield.service`, `deploy/cloudflared.example.yml`, `deploy/README.md`
- [ ] T089 [P] README проекта (установка, ключи, команды бота, ограничения: аналитика, не инвестсовет) в `README.md`
- [ ] T090 [P] Ротация `data/raw/` (14 дней) и очистка старых котировок `tx` в `src/scheduler/cleanup.js`
- [ ] T091 Проверка памяти и длительности цикла (RSS ≤ 300 МБ, цикл ≤ 5 мин) — `tests/live/perf.live.test.js`
- [ ] T092 Ревью безопасности: секреты не логируются, whitelist, CORS/headers Fastify, approve только на точную сумму — `docs/security-review.md`
- [ ] T093 Прогон всех сценариев quickstart.md и фиксация результатов в `specs/001-stakedao-yield-advisor/checklists/quickstart-run.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (1)** → **Foundational (2)** → истории.
- **US1 (3)** — после Foundational; нужна всем остальным историям (рейтинг = кандидаты).
- **US2 (4)** — после US1. T048 (spike Enso) — первым в фазе: определяет route или bundle в T056.
- **US3 (5)** — после US2 (встраивается в отправку предложения); исследовательская часть (T064–T069) может идти параллельно с US2.
- **US4 (6)** — после US2 (нужны Proposal и котировки); независима от US3.
- **US5 (7)** — после US1; независима от US2–US4 (учёт в правиле — T085 после T058).
- **Polish (8)** — после нужных историй.

### Within Each User Story

- Тесты пишутся и падают до реализации.
- Клиенты источников → репозитории → domain → pipeline → бот/веб.

### Parallel Opportunities

- Setup: T003–T006.
- Foundational: тесты T007–T010; T012–T015; контрактные тесты T021–T023 и клиенты T024–T026.
- US1: тесты T029–T035; клиенты T036–T038.
- US2: T049–T053; T054 параллельно с T055.
- US3 ‖ US4 после US2; US5 ‖ US2 после US1.

---

## Parallel Example: User Story 1

```text
Task: "Контрактный тест StakeDao strategies в tests/contract/stakedao.test.js"
Task: "Контрактный тест llama.box в tests/contract/llamabox.test.js"
Task: "Контрактный тест Curve в tests/contract/curve.test.js"
Task: "Юнит-тесты APY на вход в tests/unit/yield.test.js"
Task: "Юнит-тесты риска в tests/unit/risk.test.js"

Task: "Клиент StakeDao в src/sources/stakedao.js"
Task: "Клиент llama.box в src/sources/llamabox.js"
Task: "Клиент Curve в src/sources/curve.js"
```

---

## Implementation Strategy

### MVP First (User Story 1)

1. Phase 1 + Phase 2.
2. Phase 3 (US1) → проверка quickstart сценарий 3 → запуск на Pi, бот присылает `/top`.

### Incremental Delivery

1. US1 — рейтинг (ручные решения).
2. US2 — предложения перехода (исполнение вручную по данным сообщения).
3. US3 — ресерч новостей перед советом.
4. US4 — исполнение по кнопке через Mini App.
5. US5 — прогноз эпохи и награды.

---

## Notes

- Перед T048 нужен `ENSO_API_KEY`; перед T045 — `TELEGRAM_BOT_TOKEN`; перед T077 — `WALLETCONNECT_PROJECT_ID` и туннель.
- Коммит после каждой задачи или логической группы; ветка `001-stakedao-yield-advisor`.
- Расхождение с сайтом-источником → сначала падающий тест, затем исправление (конституция V).
