# Contract: HTTP API страницы подписи (Fastify)

Базовый URL — `PUBLIC_BASE_URL` (HTTPS через Cloudflare Tunnel или Tailscale Funnel).
Все `/api/*` требуют заголовки:
- `X-Proposal-Token: <t>` — одноразовый токен из ссылки (HMAC-SHA256 от `proposal_id|expires_at`
  ключом `LINK_SECRET`; в БД — только хеш); TTL 15 мин;
- `X-Telegram-Init-Data: <initData>` — проверка подписи Telegram WebApp ключом бота, `user.id` ∈ whitelist,
  `auth_date` не старше 1 ч.
Ошибки: `401` (токен/initData), `404`, `409` (статус не позволяет), `422` (валидация), `503` (Enso/RPC недоступны).

## GET /app?p=&t=
Статика Mini App (`web/public/index.html`).

## GET /api/proposals/:id
```json
{ "id": 12, "status": "sent", "rule": "a_yield", "wallet": "0x…",
  "from": {"vault":"0x…","name":"…","apy":0.041,"risk":"A-"},
  "to":   {"vault":"0x…","name":"…","apy":0.067,"risk":"A-"},
  "value_in_usd": 10234.5, "payback_days": 0.7, "gain_30d_usd": 21.8, "swap_pnl_usd": 1.2,
  "research": {"verdict":"neutral","summary":"…","items":[{"date":"2026-11-28","title":"…","url":"https://…"}]},
  "data_at": 1796050000 }
```

## POST /api/proposals/:id/quote
Тело: `{ "wallet": "0x…" }` — адрес подключённого кошелька; ≠ `wallet` предложения → `422 wallet_mismatch`.
Действие: свежая котировка Enso, повторный расчёт правила, статус → `signing` или `stale`.
```json
{ "status": "signing", "rule_passed": true,
  "quote": { "route_kind":"route", "amount_in":"…", "amount_out":"…", "min_amount_out":"…",
             "price_impact":0.0008, "gas_usd":3.1, "value_out_usd":10236.1, "expires_at":1796050120 },
  "approvals": [ { "token":"0x…", "spender":"0x…", "amount":"…", "tx":{"to":"0x…","data":"0x…","value":"0"} } ],
  "tx": { "to":"0x…", "data":"0x…", "value":"0", "gas":"…" },
  "warnings": [] }
```
`rule_passed: false` → `status: "stale"`, `tx` отсутствует, в `warnings` — новая оценка выгоды.

## POST /api/proposals/:id/submitted
Тело: `{ "kind": "approve" | "main", "hash": "0x…" }`. Ответ `202`. Сервер ждёт receipt и сообщает
результат в Telegram; статус `submitted` → `executed | failed`.

## POST /api/proposals/:id/reject
Ответ `200`, статус → `rejected`.

## GET /healthz
`{ "ok": true, "last_run": {"id":…, "status":"complete", "finished_at":…} }` — без авторизации, без чувствительных данных.
