// @ts-check
// Точка входа: конфиг → БД → HTTP (/healthz) → Telegram-бот → планировщик.
// Часовой цикл: рейтинг (US1) → при полном цикле — позиции, котировки Enso и предложения (US2);
// при неполном — предупреждение о деградации (не чаще раза в 6 ч).
import { join, basename } from 'node:path';
import { loadConfig, loadDotEnv, requireEnv, researchModels } from './config/index.js';
import { openDbSafe, backupDb } from './db/backup.js';
import { clockIsSane, nowSec } from './lib/time.js';
import { runsRepo } from './db/runs.js';
import { settingsRepo, defaultSettings } from './db/settings.js';
import { latestRanking } from './db/ranking-view.js';
import { createHttp } from './lib/http.js';
import { createLogger } from './lib/log.js';
import { runCycle } from './pipeline/run.js';
import { runProposals } from './pipeline/proposals.js';
import { refreshProposal } from './pipeline/refresh.js';
import { sendEpochReport } from './pipeline/epoch.js';
import { createScheduler, needsCycleOnStart } from './scheduler/index.js';
import { buildServer } from './web/server.js';
import { issueLink } from './web/auth.js';
import { walletsRepo } from './db/wallets.js';
import { positionsRepo } from './db/positions.js';
import { createBot } from './bot/index.js';
import { createNotifier } from './bot/alerts.js';
import { createOwners } from './bot/owners.js';
import { createChainClient } from './chain/client.js';
import { scanPositions, sharesToAssets } from './chain/positions.js';
import { currentGasPrice } from './chain/gas.js';
import { erc20Allowance } from './chain/allowance.js';
import { quoteSwitch } from './sources/enso.js';
import { createEnsoBudget } from './sources/enso-budget.js';
import { createOpenRouter } from './research/openrouter.js';
import { createResearcher } from './research/researcher.js';
import { createExplainer } from './research/explain.js';

async function main() {
  loadDotEnv();
  const { cfg, env } = loadConfig();
  requireEnv(env, ['TELEGRAM_BOT_TOKEN']);
  const log = createLogger();
  // отключение света: проверка целостности базы и восстановление из копии (src/db/backup.js)
  const backupsDir = join(env.DATA_DIR, 'backups');
  const opened = openDbSafe(join(env.DATA_DIR, 'app.db'), backupsDir, log);
  const db = opened.db;
  const runs = runsRepo(db);
  runs.failStale();
  // у Raspberry Pi нет часов на батарейке: ждём синхронизации времени (до 10 мин), иначе расписание и возраст данных врут
  for (let i = 0; i < 60 && !clockIsSane(nowSec(), runs.last()?.started_at ?? null); i++) {
    if (i === 0) log.warn('системное время неверное (нет NTP после загрузки?) — жду синхронизации');
    await new Promise((r) => setTimeout(r, 10_000));
  }
  await backupDb(db, backupsDir).catch((e) =>
    log.error({ err: String(e?.message ?? e) }, 'резервная копия не сделана'),
  );
  const settings = settingsRepo(db, defaultSettings(cfg));
  const owners = createOwners({ settingsRepo: settings, envIds: env.TELEGRAM_ALLOWED_CHAT_IDS });
  const http = createHttp();
  const chain = createChainClient(env);
  if (!env.ENSO_API_KEY)
    log.warn('ENSO_API_KEY не задан: позиции отслеживаются, предложения перехода не формируются');
  if (!env.ETH_RPC_URL) log.warn('ETH_RPC_URL не задан: используется публичный RPC');

  let notifier;
  const budget = createEnsoBudget({ settingsRepo: settings, floor: cfg.rule.enso_min_credits });
  // ресерч (US3): бесплатные модели OpenRouter по приоритету из OPENROUTER_MODEL / config.yaml
  const models = researchModels(env, cfg.research);
  const llm = env.OPENROUTER_API_KEY
    ? createOpenRouter({
        http,
        key: env.OPENROUTER_API_KEY,
        models,
        settingsRepo: settings,
        maxPerDay: cfg.research.max_requests_per_day,
        log,
      })
    : null;
  if (!llm) log.warn('OPENROUTER_API_KEY не задан: предложения будут без ресерча новостей');
  else log.info({ models }, 'модели ресерча');
  const researcher = createResearcher({ db, http, llm, cfg, log });
  const explainer = createExplainer({ llm, log });
  let lastCycle = null; // последний полный цикл в памяти — для пересчёта предложений по кнопке
  const chainDeps = () => ({
    log,
    scanPositions: (wallets, vaults) => scanPositions(chain, wallets, vaults),
    sharesToAssets: (vault, shares) => sharesToAssets(chain, vault, shares),
    gasPriceWei: () => currentGasPrice(chain),
    // каждая котировка обновляет остаток кредитов; при пересечении порога — одно предупреждение
    quote: env.ENSO_API_KEY
      ? async (q) => {
          const r = await quoteSwitch(http, /** @type {string} */ (env.ENSO_API_KEY), q);
          const warn = budget.record(r.creditsRemaining);
          log.info({ credits: r.creditsRemaining, cost: r.creditsCost }, 'котировка Enso');
          if (warn) await notifier?.alert({ kind: 'enso_credits', text: warn }).catch(() => {});
          return r;
        }
      : undefined,
  });
  const cycleAndProposals = async (kind) => {
    const s = settings.all();
    const cycle = await runCycle({ db, http, cfg, settings: s, kind: /** @type {any} */ (kind), log });
    if (cycle.status === 'complete') lastCycle = { ...cycle, at: Date.now() };
    if (cycle.status !== 'complete') {
      await notifier?.degraded(cycle).catch((e) => log.error({ err: e }, 'не отправлено предупреждение'));
      return cycle;
    }
    const paused = notifier?.isPaused();
    const p = await runProposals({
      db,
      cfg,
      settings: s,
      cycle,
      deps: {
        ...chainDeps(),
        // на паузе, без ключа Enso или ниже порога кредитов — только позиции и срочные предупреждения
        quote: paused || !budget.allowAuto() ? undefined : chainDeps().quote,
        notify: (pr, ctx) => notifier.notify(pr, ctx),
        research: (args) => researcher.research(args),
        explain: (c) => explainer.explain(c),
        alert: (a) => notifier.alert(a),
      },
    });
    log.info(
      { positions: p.positions.length, sent: p.sent.length, errors: p.errors.length },
      'этап предложений',
    );
    // US5: отчёт эпохи (среда — прогноз, четверг — прогноз против факта)
    await sendEpochReport({
      db,
      kind,
      runId: cycle.runId,
      chats: owners.ids(),
      alert: (a) => notifier.alert(a),
    }).catch((e) => log.error({ err: e }, 'отчёт эпохи не отправлен'));
    return { ...cycle, proposals: p };
  };

  const scheduler = createScheduler({ cfg, log, runCycle: cycleAndProposals });

  // данные пулов для пересчёта: цикл не старше 2 ч, иначе новый сбор
  const freshCycle = async () => {
    if (!lastCycle || Date.now() - lastCycle.at > 2 * 3600_000) {
      const c = await runCycle({ db, http, cfg, settings: settings.all(), kind: 'manual', log });
      lastCycle = c.status === 'complete' ? { ...c, at: Date.now() } : null;
    }
    return lastCycle;
  };
  // страница подписи (US4): открывается в браузере с кошельком-расширением; адрес — PUBLIC_BASE_URL (туннель) или localhost
  const baseUrl = env.PUBLIC_BASE_URL || `http://localhost:${env.PORT}`;
  const vaultName = (a) => lastCycle?.rows.find((r) => r.vault.address === a)?.vault.name ?? a;
  const server = buildServer({
    runs,
    signing: {
      db,
      log,
      refresh: async (id, o) =>
        refreshProposal({
          db,
          settings: settings.all(),
          cycle: await freshCycle(),
          proposalId: id,
          deps: { ...chainDeps(), quote: budget.allowManual() ? chainDeps().quote : undefined },
          ...o,
        }),
      allowance: (token, owner, spender) => erc20Allowance(chain, token, owner, spender),
      waitReceipt: (hash) =>
        chain.waitForTransactionReceipt({ hash: /** @type {`0x${string}`} */ (hash), timeout: 30 * 60_000 }),
      chatOf: (wallet) => walletsRepo(db).active().find((w) => w.address === wallet)?.chat_id,
      onSettled: async ({ proposal, status, hash, chatId }) => {
        let got = '';
        if (status === 'executed' && lastCycle) {
          const to = lastCycle.rows.find((r) => r.vault.address === proposal.to_vault);
          const pos = positionsRepo(db).get(proposal.position_id);
          const found = to ? await scanPositions(chain, [pos.wallet], [to.vault]).catch(() => []) : [];
          const v = found.find((x) => x.vault === proposal.to_vault)?.valueUsd;
          if (v) got = ` Сейчас в ${vaultName(proposal.to_vault)}: $${v.toFixed(2)}.`;
        }
        const from = vaultName(proposal.from_vault);
        const to = vaultName(proposal.to_vault);
        await notifier?.alert({
          kind: status,
          chatId,
          text:
            status === 'executed'
              ? `✅ Переход ${from} → ${to} выполнен (предложение #${proposal.id}).${got}\nhttps://etherscan.io/tx/${hash}`
              : `❌ Транзакция перехода #${proposal.id} не прошла — средства на месте, потрачен только газ.\nhttps://etherscan.io/tx/${hash}`,
        });
      },
    },
  });
  await server.listen({ port: env.PORT, host: '0.0.0.0' });
  log.info({ port: env.PORT }, 'HTTP запущен');

  const bot = createBot({
    token: /** @type {string} */ (env.TELEGRAM_BOT_TOKEN),
    owners,
    log,
    db,
    settingsRepo: settings,
    getRanking: () => latestRanking(db),
    getStatus: () => ({ run: runs.last(), lastComplete: runs.last('complete') }),
    runNow: () => scheduler.trigger('manual'),
    settings: () => settings.all(),
    positionUsd: cfg.universe.position_usd,
    // кнопка «🔄»: свежие баланс, котировка Enso и газ; данные пулов — из цикла не старше 2 ч, иначе новый сбор
    refreshProposal: async (id) => {
      return refreshProposal({
        db,
        settings: settings.all(),
        cycle: await freshCycle(),
        proposalId: id,
        deps: { ...chainDeps(), quote: budget.allowManual() ? chainDeps().quote : undefined },
      });
    },
  });
  notifier = createNotifier({
    api: bot.api,
    settingsRepo: settings,
    allowedChatIds: () => owners.ids(),
    log,
    // кнопка «Выполнить»: ссылка на страницу подписи (в БД — только хеш токена)
    executeUrl: (p) => issueLink(db, p.id, baseUrl),
  });
  await bot.api.setMyCommands([
    { command: 'top', description: 'Лучшие стейбл-волты с учётом риска' },
    { command: 'positions', description: 'Мои позиции' },
    { command: 'proposals', description: 'Последние предложения' },
    { command: 'wallet', description: 'Адреса: add | rm | list' },
    { command: 'settings', description: 'Пороги правила' },
    { command: 'pause', description: 'Пауза уведомлений, часы' },
    { command: 'resume', description: 'Снять паузу' },
    { command: 'status', description: 'Состояние источников' },
    { command: 'run', description: 'Внеочередной цикл' },
    { command: 'invite', description: 'Ссылка для ещё одного чата' },
  ]);
  bot.start({
    onStart: (me) => {
      log.info({ bot: me.username }, 'бот запущен');
      const link = owners.link(me.username);
      if (link) {
        // ссылка привязки — в консоль крупно: откройте её в Telegram и нажмите Start
        console.log(`
================================================================
  Привяжите бота к своему Telegram: откройте ссылку и нажмите Start
  ${link}
  (одноразовая; действует до перезапуска приложения)
================================================================
`);
      }
    },
  });

  scheduler.start();
  scheduler.daily('0 3 * * *', () =>
    backupDb(db, backupsDir).then((p) => log.info({ p }, 'резервная копия')),
  );
  if (opened.restoredFrom || opened.reset)
    notifier
      .alert({
        kind: 'db',
        text: opened.restoredFrom
          ? `⚠️ База была повреждена (отключение питания?) и восстановлена из копии ${basename(opened.restoredFrom)}.`
          : '⚠️ База была повреждена, копий не было — начато с чистой базы. Добавьте адреса заново: /wallet add.',
      })
      .catch(() => {});
  log.info({ next: scheduler.nextRuns() }, 'планировщик запущен');
  // данные устарели (бот был остановлен и пропустил часовой цикл) → цикл сразу при старте
  if (needsCycleOnStart(runs.last('complete'))) scheduler.trigger('hourly').catch(() => {});

  const shutdown = async (sig) => {
    log.info({ sig }, 'остановка');
    scheduler.stop();
    await bot.stop();
    await server.close();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
