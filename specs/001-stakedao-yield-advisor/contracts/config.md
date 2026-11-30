# Contract: конфигурация

## .env (секреты, не коммитится; в репозитории — `.env.example`)
| Переменная | Обязательна | Назначение |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | да | бот от @BotFather |
| `TELEGRAM_ALLOWED_CHAT_IDS` | нет | заранее разрешённые chat id через запятую; без них бот привязывается одноразовой ссылкой из консоли |
| `ENSO_API_KEY` | да | developers.enso.build |
| `OPENROUTER_API_KEY` | да | ресерч новостей |
| `OPENROUTER_MODEL` | нет | модели ресерча через запятую в порядке приоритета (первая недоступна → следующая); пусто — research.model и research.fallback_models из config.yaml |
| `ETH_RPC_URL` | да | Alchemy/Infura; `ETH_RPC_FALLBACK_URL` — запасной |
| `WALLETCONNECT_PROJECT_ID` | да | Reown (WalletConnect) для Mini App |
| `PUBLIC_BASE_URL` | да | HTTPS-адрес туннеля |
| `LINK_SECRET` | да | ≥ 32 байт, HMAC одноразовых ссылок |
| `PORT` | нет | 8080 |
| `DATA_DIR` | нет | `./data` |

Запуск без обязательной переменной — ошибка старта с названием переменной (значения не печатаются).

## config.yaml (параметры, коммитится)
```yaml
schedule:
  hourly: "5 * * * *"
  epoch_forecast: "0 20 * * 3"     # среда 20:00 UTC
  epoch_actual: "30 0 * * 4"
ttl_minutes: { pharos: 120, default: 120, quote: 2 }
universe:
  chain_id: 1
  min_tvl_usd: 500000             # TVL пула Curve
  stable_only: true
risk:
  min_pharos_grade: "C"
  block_flags: [depeg, killed_gauge, paused, hack_recent]
rule:                               # начальные значения Settings
  max_payback_days: 2
  apy_tolerance: 0.005
  min_swap_profit_usd: 5
  max_price_impact: 0.003
  slippage_bps: 30
  top_n_candidates: 5
  dedupe_hours: 24
  risk_premium_per_step: 0.015   # +1,5 п.п. эфф. APY за ступень Pharos вниз
  enso_min_credits: 10000        # ниже — автоматические котировки Enso выключены
research:
  lookback_days: 14
  cache_hours: 12
  model: "<модель OpenRouter с веб-поиском>"
sources:
  required: [stakedao, pharos, curve_gauges, llamabox_or_curve_pools]
  optional: [votemarket, paladin, llamabox_extras, defillama_hacks]
```
Валидируется zod-схемой при старте.
