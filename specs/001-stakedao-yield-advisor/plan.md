# Implementation Plan: StakeDao Yield Advisor

**Branch**: `001-stakedao-yield-advisor` | **Date**: 2026-11-30 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-stakedao-yield-advisor/spec.md`

## Summary

Однопроцессное Node.js-приложение на Raspberry Pi. Раз в час собирает данные о стейбл-волтах
StakeDao на Ethereum (StakeDao API, llama.box CurveDEX, Curve API, Votemarket/Paladin, Pharos),
строит рейтинг с APY на вход и оценкой риска, находит позиции пользователя по адресам (ERC4626-волты,
viem multicall), запрашивает котировки перехода через Enso, применяет детерминированное правило
(окупаемость ≤ 2 дней или своп с прибылью при сопоставимом APY), проводит ресерч новостей через
OpenRouter и шлёт предложение в Telegram. Кнопка открывает Telegram Mini App, где пользователь
подписывает транзакцию своим кошельком (WalletConnect). Детали решений — [research.md](research.md).

## Technical Context

**Language/Version**: Node.js 26 LTS (ARM64 и x64), ESM, JavaScript + JSDoc `// @ts-check`

**Primary Dependencies**: fastify, grammy, viem, @ensofinance/sdk, zod, croner, pino;
фронтенд страницы подписи: vite, @reown/appkit + @reown/appkit-adapter-wagmi (или viem-адаптер), @telegram-apps/sdk

**Storage**: SQLite через встроенный `node:sqlite`, файл `data/app.db`; снимки ответов API — `data/raw/` (ротация 14 дней)

**Testing**: `node:test` + `node:assert`; фикстуры ответов API в `tests/fixtures/`; undici `MockAgent`;
c8 для покрытия формул

**Target Platform**: Raspberry Pi 4/5 (Raspberry Pi OS 64-bit), systemd; разработка на Windows

**Project Type**: сервис (фоновые задачи + Telegram-бот + небольшое веб-приложение подписи)

**Performance Goals**: полный цикл сбора и расчёта ≤ 5 мин (llama.box `cache.json` до 2 мин);
предложение ≤ 1 ч после появления условий (SC-002); открытие страницы подписи со свежей котировкой ≤ 5 с

**Constraints**: RSS ≤ 300 МБ; без хранения ключей; работа при отказе необязательных источников;
лимит Enso 10 rps и месячные кредиты; LLM-вызовы только для прошедших правило кандидатов

**Scale/Scope**: 1 владелец, до 10 адресов, ~50–100 стейбл-волтов, до 5 кандидатов на позицию

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Принцип | Как выполняется | Статус |
|---|---|---|
| I. Некастодиальность | сервер только строит `tx` через Enso; подпись в кошельке пользователя на Mini App; approve на точную сумму; проверка совпадения адреса | ✅ |
| II. Первоисточники и свежесть | каждое значение хранится с `source`, `fetched_at`; TTL; отказ обязательного источника отменяет рекомендации цикла; сопоставление по адресу | ✅ |
| III. Риск важнее доходности | `risk/` — худшая оценка Pharos, флаги; правило требует `riskB ≥ riskA`; вердикт ресерча `block` отменяет отправку | ✅ |
| IV. Детерминированная экономика | `domain/` — чистые функции; LLM только в `research/` и для текста; числа в сообщении берутся из `Proposal`, не из ответа LLM | ✅ |
| V. Test-First | формулы и правило — юнит-тесты до кода; каждый клиент API — контрактный тест на фикстуре; живые проверки — отдельный набор `test:live` | ✅ |
| VI. Простота / Raspberry Pi | один процесс, встроенный SQLite, без Docker и нативных модулей; фронтенд — статика, собранная заранее | ✅ |
| Безопасность | секреты в `.env`; whitelist chat id; одноразовые подписанные ссылки + Telegram `initData`; секреты не логируются | ✅ |

Повторная проверка после Phase 1: нарушений нет, Complexity Tracking пуст.

## Project Structure

### Documentation (this feature)

```text
specs/001-stakedao-yield-advisor/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── telegram-bot.md
│   ├── http-api.md
│   ├── config.md
│   └── external-sources.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── index.js                 # запуск: конфиг → БД → планировщик → бот → HTTP
├── config/                  # загрузка .env + config.yaml, zod-схема, пороги по умолчанию
├── db/                      # node:sqlite, migrations/*.sql, репозитории
├── lib/                     # http (повторы, бэкофф, таймауты), log, time, addresses
├── sources/                 # клиенты внешних API: ответ → нормализованные данные + source/fetched_at
│   ├── stakedao.js
│   ├── llamabox.js
│   ├── curve.js
│   ├── votemarket.js
│   ├── paladin.js
│   ├── pharos.js
│   ├── defillama.js         # цены (coins.llama.fi), hacks
│   └── enso.js
├── domain/                  # чистые функции, без I/O
│   ├── yield.js             # APY на вход с депозитом D, прогноз эпохи, временная часть по runway
│   ├── risk.js              # агрегирование оценок Pharos и флагов
│   ├── ranking.js           # фильтры, пороги, рейтинг, «отсеяно»
│   ├── switch-rule.js       # правила (а) и (б), окупаемость, swapPnl
│   └── dedupe.js            # повторные предложения
├── chain/                   # viem-клиент, multicall позиций, газ, статус tx
├── research/                # OpenRouter-клиент, промпт, zod-валидация, вердикт
├── pipeline/                # оркестрация цикла: collect → rank → positions → quotes → rule → research → notify
├── bot/                     # grammY: команды, форматирование сообщений, кнопки
├── web/                     # Fastify: API для Mini App, проверка токена и initData, раздача статики
└── scheduler/               # croner: ежечасно, среда-эпоха, четверг-факт, очистка

webapp/                      # исходники страницы подписи (Vite) → собираются в web/public
tests/
├── fixtures/                # сохранённые ответы API (по одному на источник)
├── unit/                    # domain/*, research-валидация, форматирование
├── contract/                # sources/* на фикстурах
├── integration/             # pipeline с моками, БД в памяти, бот с фейковым API
└── live/                    # необязательные проверки на живых API (ключи из .env)
deploy/
├── stakedao-yield.service   # systemd unit
└── cloudflared.example.yml  # туннель (или инструкция Tailscale Funnel)
```

**Structure Decision**: один пакет Node.js (`package.json` в корне) и отдельная папка `webapp/` для
фронтенда с собственным `vite.config.js`; сборка фронтенда выполняется на машине разработчика или в CI,
на Pi копируется готовая статика.

## Ключевые потоки

1. **Цикл (ежечасно)**: `pipeline/run` → параллельный сбор источников с таймаутами → проверка
   обязательных (StakeDao, Pharos, Curve `getAllGauges`, llama.box либо резерв Curve) → `ranking` →
   `chain/positions` для всех адресов → для каждой позиции топ-N кандидатов → `enso.quote` →
   `switch-rule` → `dedupe` → `research` → сохранение `Proposal` → `bot.notify`.
2. **Исполнение**: кнопка `web_app` → `GET /app?t=<token>` → Mini App проверяет `initData` →
   `POST /api/proposals/:id/quote` (свежая котировка, повторная проверка правила) → подключение кошелька →
   проверка адреса → approve (точная сумма) → `tx` → `POST /api/proposals/:id/submitted {hash}` →
   `chain` ждёт receipt → бот сообщает результат, `Execution` сохраняется.
3. **Деградация**: отказ обязательного источника → цикл помечается `incomplete`, рекомендации не идут,
   бот пишет о деградации не чаще раза в 6 ч.

## Риски и проверки на старте реализации

- Enso волт→волт (R5): первая задача — живой тест маршрута; от результата зависит выбор route или bundle.
- Paladin нестабилен (521): необязательный источник.
- `node:sqlite` проверен на Node 26.13.1 (Windows); на Pi проверить так же; при проблемах — замена на better-sqlite3
  за интерфейсом `db/`.
- Конфигурация туннеля (Cloudflare или Tailscale) — на стороне пользователя; quickstart описывает оба варианта.

## Complexity Tracking

Нарушений конституции нет.
