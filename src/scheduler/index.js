// @ts-check
// Планировщик (croner, UTC): ежечасный цикл; параллельные циклы не запускаются (защита и в БД — status running).
import { Cron } from 'croner';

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
      // epoch_forecast / epoch_actual — US5 (T086)
      return this;
    },
    stop() {
      jobs.forEach((j) => j.stop());
      jobs.length = 0;
    },
    nextRuns: () => jobs.map((j) => j.nextRun()?.toISOString() ?? null),
  };
}
