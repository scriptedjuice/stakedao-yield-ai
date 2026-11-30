# Quickstart: проверка StakeDao Yield Advisor

## Предварительно
- Node.js 26 LTS (`node -v`), git.
- Ключи в `.env` по [contracts/config.md](contracts/config.md): Telegram, Enso, OpenRouter, RPC,
  WalletConnect, `PUBLIC_BASE_URL`, `LINK_SECRET`.
- Для Mini App: HTTPS-туннель на Pi — Cloudflare Tunnel (`deploy/cloudflared.example.yml`) или
  `tailscale funnel 8080`.

## Установка
```powershell
npm ci
npm run build:webapp
Copy-Item .env.example .env   # заполнить значения
```

## Сценарии проверки

1. **Тесты (без сети)**: `npm test` — юнит (формулы, правило), контрактные (фикстуры источников),
   интеграционные (цикл с моками). Ожидание: всё зелёное.
2. **Живые источники**: `npm run test:live` — каждый источник отвечает и проходит схему; отдельный тест
   Enso: котировка волт StakeDao → волт StakeDao на тестовом адресе с позицией (результат определяет
   `route` или `bundle`, см. research R5).
3. **Рейтинг (US1)**: `npm run cycle -- --dry-run` — печатает топ стейбл-волтов и «отсеяно». Сверить
   3 первых волта с app.stakedao.org/yield и llama.box: APY ±0,5 п.п., TVL ±2 % (SC-001).
4. **Предложение (US2, US3)**: `/wallet add <адрес с позицией>` → `/run`. Ожидание: если правило
   выполняется — сообщение по [contracts/telegram-bot.md](contracts/telegram-bot.md) с блоком ресерча;
   повторный `/run` не шлёт дубль (SC-006). Отключить `OPENROUTER_API_KEY` → предложение с «ресерч не выполнен».
5. **Деградация**: подменить URL Pharos на недоступный → `/run`: предложений нет, сообщение о деградации (SC-004).
6. **Исполнение (US4)**: на малой сумме нажать «Выполнить» → Mini App → подключить кошелёк →
   проверить отображаемые amountOut/minAmountOut/price impact/approve → подписать. Ожидание: сообщение с hash,
   отклонение от котировки ≤ slippage (SC-003). Подключить другой кошелёк → блок `wallet_mismatch`.
7. **Эпоха (US5)**: `npm run cycle -- --kind epoch_forecast --dry-run` — у пулов с падающим весом
   прогнозный APY ниже текущего, у пулов с runway < 1 нед. — флаг `rewards_ending`.

## Развёртывание на Raspberry Pi
```bash
sudo cp deploy/stakedao-yield.service /etc/systemd/system/
sudo systemctl enable --now stakedao-yield
curl -s http://localhost:8080/healthz
```
Ожидание: `last_run.status = complete` в течение часа; RSS процесса ≤ 300 МБ (SC-007).
