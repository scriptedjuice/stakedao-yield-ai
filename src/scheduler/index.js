// @ts-check
// Планировщик (croner, UTC): ежечасный цикл; параллельные циклы не запускаются (защита и в БД — status running).
import { Cron } from 'croner';

/** При старте: цикл нужен, если полного ещё не было или последний старше maxAgeSec (пропущен часовой цикл). */
export function needsCycleOnStart(lastComplete, now = Math.floor(Date.now() / 1000), maxAgeSec = 3600) {
  return !lastComplete?.finished_at || now - lastComplete.finished_at > maxAgeSec;
}

/**
 * @param {{ cfg: any, runCycle: (kind: string) => Promise<any>, log?: any }} deps
 */
export function createScheduler({ cfg, runCycle, log }) {
  let running = false;
  const jobs = [];

  /** Запуск цикла с защитой от наложения. Возвращает null, если цикл уже идёт. */
  async function trigger(kind) {
    if (running) {
      log?.info({ kind }, 'цикл уже идёт — пропуск');
      return null;
    }
    running = true;
    const t0 = Date.now();
    try {
      const r = await runCycle(kind);
      log?.info({ kind, runId: r?.runId, status: r?.status, ms: Date.now() - t0 }, 'цикл завершён');
      return r;
    } catch (e) {
      log?.error({ kind, err: e }, 'цикл упал');
      throw e;
    } finally {
      running = false;
    }
  }

  return {
    trigger,
    isRunning: () => running,
    start() {
      const opts = { timezone: 'UTC', protect: true, catch: (e) => log?.error({ err: e }, 'ошибка задачи') };
      jobs.push(new Cron(cfg.schedule.hourly, opts, () => trigger('hourly')));
      // US5: прогноз эпохи (ср 20:00 UTC) и факт после смены весов (чт 00:30 UTC) — с отчётом в бот
      if (cfg.schedule.epoch_forecast)
        jobs.push(new Cron(cfg.schedule.epoch_forecast, opts, () => trigger('epoch_forecast')));
      if (cfg.schedule.epoch_actual)
        jobs.push(new Cron(cfg.schedule.epoch_actual, opts, () => trigger('epoch_actual')));
      return this;
    },
    /** Ежедневная служебная задача (резервная копия и т.п.). */
    daily(cron, fn) {
      jobs.push(
        new Cron(
          cron,
          { timezone: 'UTC', protect: true, catch: (e) => log?.error({ err: e }, 'ошибка задачи') },
          fn,
        ),
      );
    },
    stop() {
      jobs.forEach((j) => j.stop());
      jobs.length = 0;
    },
    nextRuns: () => jobs.map((j) => j.nextRun()?.toISOString() ?? null),
  };
}
