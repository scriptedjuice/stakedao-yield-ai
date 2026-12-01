// @ts-check
// Шкала оценок Pharos: лучше → хуже. NR — нет оценки (хуже F). «*» — оценка на неполных данных (partialEvidence).
export const GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F', 'NR'];

const strip = (g) => String(g ?? 'NR').replace(/\*$/, '');

/** Ранг оценки (0 — лучшая). Неизвестная буква = NR. */
export function gradeRank(g) {
  const i = GRADES.indexOf(strip(g));
  return i === -1 ? GRADES.length - 1 : i;
}

export const isPartial = (g) => String(g ?? '').endsWith('*');

/** -1 если a лучше b, 0 равны, 1 хуже. */
export function compareGrades(a, b) {
  return Math.sign(gradeRank(a) - gradeRank(b));
}

/** Худшая оценка; если среди монет есть частичная — результат с «*» (кроме NR). */
export function worstGrade(grades) {
  if (!grades.length) return 'NR';
  const worst = grades.reduce((w, g) => (gradeRank(g) > gradeRank(w) ? g : w));
  const base = strip(worst);
  if (base === 'NR') return 'NR';
  return grades.some(isPartial) ? `${base}*` : base;
}

/** Оценка не ниже минимальной; NR никогда не проходит. */
export function isAtLeast(g, min) {
  return strip(g) !== 'NR' && gradeRank(g) <= gradeRank(min);
}
