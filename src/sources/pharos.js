// @ts-check
// Pharos safety grades: https://api.pharos.watch/api/safety-grades (без ключа). Оценка устаревает через 2 ч.
import { z } from 'zod';
import { GRADES } from '../domain/grades.js';

export const PHAROS_URL = 'https://api.pharos.watch/api/safety-grades';

const schema = z.object({
  updatedAt: z.number().optional(),
  asOfSec: z.number().optional(),
  grades: z.array(
    z.object({
      id: z.string(),
      grade: z.string().nullable().optional(),
      score: z.number().nullable().optional(),
      partialEvidence: z.any().optional(),
    }),
  ),
});

/** @returns {{ grades: Map<string, {grade:string, score:number|null, partial:boolean}>, updatedAt: number }} */
export function parsePharos(raw) {
  const d = schema.parse(raw);
  const grades = new Map();
  for (const g of d.grades) {
    const letter = g.grade && GRADES.includes(g.grade) ? g.grade : 'NR';
    const partial = g.partialEvidence !== null && g.partialEvidence !== undefined;
    grades.set(g.id, {
      grade: partial && letter !== 'NR' ? `${letter}*` : letter,
      score: g.score ?? null,
      partial,
    });
  }
  return { grades, updatedAt: d.updatedAt ?? d.asOfSec ?? 0 };
}

/** @param {import('../lib/http.js').Http} http */
export async function fetchPharos(http) {
  const r = await http.json(PHAROS_URL, { source: 'pharos', timeoutMs: 60_000 });
  return { ...r, data: parsePharos(r.data) };
}
