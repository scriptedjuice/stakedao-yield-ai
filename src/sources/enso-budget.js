// @ts-check
// Бюджет кредитов Enso (бесплатный план: 100 тыс. навсегда, 2026-12-01). Остаток берётся из заголовков ответов
// и хранится в БД. Ниже порога автоматические котировки часового цикла выключаются (предупреждение — один раз);
// ручная кнопка 🔄 работает, пока остаток больше нуля.
const KEY = 'enso_credits_remaining';
const KEY_ALERTED = 'enso_credits_alerted';

/** @param {{ settingsRepo:any, floor:number }} d */
export function createEnsoBudget({ settingsRepo, floor }) {
  const remaining = () => settingsRepo.getInternal(KEY);
  return {
    remaining,
    allowAuto: () => {
      const r = remaining();
      return r === null || r >= floor;
    },
    allowManual: () => {
      const r = remaining();
      return r === null || r > 0;
    },
    /** Записать остаток; вернуть текст предупреждения при первом пересечении порога, иначе null. */
    record(value) {
      if (value === null || value === undefined || !Number.isFinite(value)) return null;
      settingsRepo.setInternal(KEY, value);
      const alerted = settingsRepo.getInternal(KEY_ALERTED) === true;
      if (value < floor && !alerted) {
        settingsRepo.setInternal(KEY_ALERTED, true);
        return `⚠️ Кредиты Enso на исходе: осталось ${value} (порог ${floor}). Автоматические котировки отключены; кнопка 🔄 работает, пока кредиты есть.`;
      }
      if (value >= floor && alerted) settingsRepo.setInternal(KEY_ALERTED, false);
      return null;
    },
  };
}
