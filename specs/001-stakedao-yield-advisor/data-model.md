# Data Model: StakeDao Yield Advisor

Хранилище — SQLite. Деньги и APY — `REAL` (USD, доли: 0.052 = 5,2 %), количества токенов — `TEXT`
(целое в wei, bigint в коде). Время — `INTEGER` unix-секунды UTC. Адреса — lowercase hex.

## Run (цикл сбора)
| Поле | Тип | Правила |
|---|---|---|
| id | INTEGER PK | |
| started_at, finished_at | INTEGER | |
| kind | TEXT | `hourly` \| `epoch_forecast` \| `epoch_actual` \| `manual` |
| status | TEXT | `running` → `complete` \| `incomplete` \| `failed` |
| sources | JSON | `{name: {status: ok\|degraded\|down, fetched_at, error?}}` |

`incomplete` — упал обязательный источник: предложения в этом цикле не создаются (FR-023).

## Vault
| Поле | Тип | Правила |
|---|---|---|
| address | TEXT PK | волт StakeDao (ERC4626) |
| lp_token, gauge, curve_pool | TEXT | `asset()` волта = `lp_token` (проверяется) |
| name | TEXT | |
| coins | JSON | `[{address, symbol, decimals}]` |
| is_stable | INTEGER | все монеты — USD-стейблы (или базовый LP из стейблов) |
| status | TEXT | `active` \| `killed_gauge` \| `paused` \| `depeg` |
| first_seen_at | INTEGER | для флага `new_pool` |

## YieldSnapshot (на волт за цикл)
| Поле | Тип | Правила |
|---|---|---|
| run_id, vault | FK | уникальная пара |
| tvl_usd, lp_price_usd | REAL | tvl_usd — доля StakeDao (TVL волта) |
| pool_tvl_usd | REAL? | TVL пула Curve: фильтр min_tvl_usd и ликвидность выхода |
| apy_fees, apy_crv, apy_extras, apy_merkl | REAL | нетто StakeDao |
| apy_total_stakedao | REAL | из StakeDao API |
| apy_total_llamabox | REAL | из stakedao.json; `|разница| > 0,5 п.п.` → флаг `source_mismatch` |
| apy_entry | REAL | APY на вход с депозитом D (domain/yield) |
| apy_next_epoch | REAL? | только для `epoch_forecast` |
| temporary_share | REAL | доля наград кроме CRV и комиссий |
| rewards_runway_weeks | REAL? | incentive_runway |
| tvl_growth_14d | REAL? | tvl_history |
| sources | JSON | `{field: {source, fetched_at}}` |

## GaugeRewards (на гейдж за цикл)
| Поле | Тип |
|---|---|
| run_id, gauge | FK |
| weight_now, weight_next | REAL |
| inflation_rate, working_supply | TEXT |
| votemarket_campaigns | JSON — активные кампании `{token, reward_per_period_usd, end_ts}` |
| paladin_quests | JSON? |
| is_killed | INTEGER |

## RiskAssessment (на волт за цикл)
| Поле | Тип | Правила |
|---|---|---|
| run_id, vault | FK | |
| coin_grades | JSON | `[{address, pharos_id, grade, score, partial}]` |
| worst_grade | TEXT | A+ … F, `NR`; шкала сравнения A+ > A > … > F > NR |
| flags | JSON | `depeg`, `killed_gauge`, `new_pool`, `rewards_spike`, `rewards_ending`, `tvl_drop`, `low_exit_liquidity`, `source_mismatch`, `partial_rating`, `hack_history` |
| level | INTEGER | итоговое сравнение рисков: `riskB ≥ riskA` ⇔ `worst_grade_B ≥ worst_grade_A` и нет новых блокирующих флагов |
| excluded_reason | TEXT? | заполнено → не кандидат (FR-006) |
| near_miss | INTEGER | 1 — исключён только из-за оценки на 1–2 ступени ниже порога: показ в /top «на грани», без предложений |

## Wallet
| address TEXT PK | chat_id INTEGER | label TEXT | added_at INTEGER | active INTEGER |

## Position (на кошелёк × волт за цикл)
| Поле | Тип |
|---|---|
| run_id, wallet, vault | FK |
| kind | `vault` \| `lp_unstaked` \| `curve_gauge` |
| shares, assets | TEXT (wei) |
| value_usd | REAL |
| apy_current | REAL — `apy_entry` текущего волта при D = value_usd |

## SwapQuote
| Поле | Тип | Правила |
|---|---|---|
| id | INTEGER PK | |
| position_id, to_vault | FK | |
| route_kind | TEXT | `route` \| `bundle` \| `manual` |
| amount_in, amount_out, min_amount_out | TEXT | |
| value_in_usd, value_out_usd, gas_usd | REAL | |
| price_impact | REAL | > лимита → не кандидат |
| tx | JSON? | `{to, data, value}` — хранится только для текущей котировки |
| fetched_at, expires_at | INTEGER | на странице подписи TTL 2 мин |

## Proposal
| Поле | Тип | Правила |
|---|---|---|
| id | INTEGER PK | |
| position_id, quote_id, from_vault, to_vault | FK | |
| rule | TEXT | `a_yield` \| `b_swap_profit` |
| apy_from, apy_to | REAL | |
| cost_usd, payback_days, gain_30d_usd, swap_pnl_usd | REAL | |
| risk_from, risk_to | TEXT | |
| research_id | FK? | null → «ресерч не выполнен» |
| status | TEXT | см. переходы |
| token_hash | TEXT | хеш одноразового токена ссылки |
| sent_at, expires_at, decided_at | INTEGER | |

Переходы статуса:
```
draft → blocked            (вердикт ресерча block)
draft → sent               (отправлено в Telegram)
sent → rejected            (кнопка «Отклонить»)
sent → expired             (истёк срок / пришло новое предложение по той же позиции)
sent → signing             (страница подписи открыта, свежая котировка прошла правило)
signing → stale            (свежая котировка не проходит правило; пользователь предупреждён)
signing → submitted        (получен hash)
submitted → executed | failed   (receipt)
sent | signing | stale → executed   (переход сделан вручную: позиция переехала в to_vault, src/pipeline/reconcile.js)
sent | signing | stale → expired    (исходной позиции нет, в to_vault её тоже нет)
```
Дедупликация (FR-013): новое предложение по паре (position, to_vault) не отправляется, если есть
`sent|signing` или последнее за 24 ч отличается по `gain_30d_usd` < 20 % (настраивается).

## ResearchSummary
| Поле | Тип |
|---|---|
| id, created_at | |
| tokens | JSON — адреса и символы |
| verdict | `block` \| `downgrade` \| `neutral` \| `unavailable` |
| items | JSON — `[{date, title, url, token, impact}]`, у каждого обязателен `url` |
| summary | TEXT ≤ 8 строк |
| model | TEXT |
| cache_until | INTEGER — повторно используется 12 ч для тех же токенов |

## Execution
| proposal_id FK | tx_hash TEXT | approve_hashes JSON | received_shares TEXT | received_value_usd REAL | slippage_vs_quote REAL | status TEXT | confirmed_at INTEGER |

## Settings (ключ-значение, меняются командами бота)
`max_payback_days` (2), `apy_tolerance` (0.005), `min_swap_profit_usd` (5), `min_pharos_grade` (C),
`max_price_impact` (0.003), `slippage_bps` (30), `top_n_candidates` (5), `allow_worse_risk` (false),
`notifications_paused_until`, `dedupe_hours` (24), `risk_premium_per_step` (0.015).
