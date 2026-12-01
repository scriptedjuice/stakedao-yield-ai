// @ts-check
// Регулярность награды гейджа по истории пополнений (без I/O). Награды гейджей Curve начисляются периодами по 7 дней:
// «конец периода» у регулярно пополняемой награды — это конец недели, а не конец наград (BOLD/USDC: Liquity пополняет
// каждую среду, 80 недель подряд, проверено 2026-12-01). Устойчивый уровень — медиана последних 8 пополнений
// (две недели всплеска 50–62 тыс. BOLD при обычных ~5 тыс. его не искажают).

const DAY = 86_400;
const LOOKBACK_DAYS = 63;
const MIN_DEPOSITS = 4;
const MAX_SINCE_LAST_DAYS = 9;

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0;
};

/**
 * @param {{ts:number, amount:number}[]} deposits новые первыми (или в любом порядке)
 * @returns {{ recurring:boolean, weeks:number, medianWeekly:number, lastAmount:number, intervalDays:number|null, lastTs:number|null }}
 */
export function analyzeRecurring(deposits, now) {
  const d = [...deposits].filter((x) => x.amount > 0).sort((a, b) => b.ts - a.ts);
  const recent = d.filter((x) => x.ts >= now - LOOKBACK_DAYS * DAY);
  const intervals = recent.slice(1).map((x, i) => (recent[i].ts - x.ts) / DAY);
  const intervalDays = intervals.length ? median(intervals) : null;
  const lastTs = d[0]?.ts ?? null;
  const recurring =
    recent.length >= MIN_DEPOSITS &&
    intervalDays !== null &&
    intervalDays >= 5 &&
    intervalDays <= 9 &&
    lastTs !== null &&
    now - lastTs <= MAX_SINCE_LAST_DAYS * DAY;
  return {
    recurring,
    weeks: recent.length,
    medianWeekly: median(d.slice(0, 8).map((x) => x.amount)),
    lastAmount: d[0]?.amount ?? 0,
    intervalDays,
    lastTs,
  };
}
