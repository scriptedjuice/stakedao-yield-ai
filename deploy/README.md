# Raspberry Pi: установка и работа при отключении света

## Что происходит при отключении питания

| Проблема | Что делает приложение / система |
|---|---|
| Запись в базу оборвалась | SQLite в режиме WAL + `synchronous=FULL`: подтверждённые записи уже на диске. При старте `PRAGMA quick_check`; повреждённая база переименовывается в `app.db.corrupt-…` и восстанавливается из новейшей копии `data/backups/app-ГГГГ-ММ-ДД.db`, в Telegram приходит предупреждение |
| Копии | при каждом старте и ежедневно в 03:00 UTC, 7 последних, запись атомарная (через `.tmp`) |
| Нет часов на батарейке → после загрузки время 1970 г. или момент выключения | systemd ждёт `time-sync.target`; приложение дополнительно ждёт до 10 мин, пока время не станет правдоподобным (не раньше последнего цикла) |
| Сеть поднимается позже | `After=network-online.target`; HTTP-запросы с повторами; неполный цикл не даёт предложений |
| Пропущенные часовые циклы | при старте, если последнему полному циклу больше часа, цикл запускается сразу |
| Процесс упал | `Restart=always`, через 15 с |
| Привязка Telegram, адреса, настройки, предложения | хранятся в базе — переживают перезапуск |

Рекомендуется: карта microSD класса A1/A2 или SSD по USB; по возможности — UPS-HAT или пауэрбанк с проходной зарядкой.

## Установка

```bash
# Node.js 26 LTS (ARM64)
curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash -
sudo apt-get install -y nodejs git
node -v

# ожидание синхронизации времени при загрузке
sudo systemctl enable systemd-time-wait-sync.service
sudo systemctl enable systemd-networkd-wait-online.service 2>/dev/null || true

# код
sudo mkdir -p /opt/stakedao-yield-ai && sudo chown pi:pi /opt/stakedao-yield-ai
git clone https://github.com/scriptedjuice/stakedao-yield-ai.git /opt/stakedao-yield-ai
cd /opt/stakedao-yield-ai
git checkout 001-stakedao-yield-advisor   # пока PR не влит в main
npm ci --omit=dev

# секреты: перенесите .env с компьютера (scp) или заполните по .env.example
cp .env.example .env && nano .env
chmod 600 .env

# проверка без бота
node src/cli/cycle.js --dry-run --top 5

# сервис
sudo cp deploy/stakedao-yield.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now stakedao-yield
journalctl -u stakedao-yield -f     # логи; при первом старте здесь будет ссылка привязки Telegram
curl -s http://localhost:8080/healthz
```

Перенос базы с компьютера (сохранит привязку чата, адреса и историю): остановите бота на компьютере и скопируйте
`data/app.db` в `/opt/stakedao-yield-ai/data/` до первого запуска сервиса. Бот должен работать только в одном месте —
два экземпляра с одним токеном Telegram мешают друг другу.

## Обновление

```bash
cd /opt/stakedao-yield-ai && git pull && npm ci --omit=dev && sudo systemctl restart stakedao-yield
```

## Проверка отказоустойчивости

1. `sudo systemctl kill -s SIGKILL stakedao-yield` — через 15 с сервис снова работает (`systemctl status`).
2. Выдернуть питание и включить: после загрузки `journalctl -u stakedao-yield -b` — старт после синхронизации
   времени, цикл сразу (если последнему больше часа), `/status` в Telegram — свежие данные.
