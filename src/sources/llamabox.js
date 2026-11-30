// @ts-check
// llama.box: CurveDEX (https://llama.box/curvedex/?_v=0.60) — один из источников истины по пулам Curve,
// и ratings cache — сопоставление адрес токена → pharos.id (оценки оттуда не берём: отстают от Pharos).
import { z } from 'zod';

export const LB = 'https://llama.box';
export const RATINGS_URL = `${LB}/ratings/data/cache.json`;

const lc = (s) => String(s ?? '').toLowerCase();

const ratingsSchema = z.object({
  tokens: z.record(
    z.string(),
    z
      .object({ address: z.string().optional(), chain: z.string().optional(), pharos: z.object({ id: z.string() }).passthrough().nullish() })
      .passthrough(),
  ),
});

/** @returns {Map<string, string>} адрес (lowercase, Ethereum) → pharos id */
export function parseRatingsMap(raw) {
  const { tokens } = ratingsSchema.parse(raw);
  const m = new Map();
  for (const [key, t] of Object.entries(tokens)) {
    if (t.chain !== 'ethereum' || !t.pharos?.id) continue;
    m.set(lc(t.address || key), t.pharos.id);
  }
  return m;
}

/** @param {import('../lib/http.js').Http} http */
export async function fetchRatingsMap(http) {
  const r = await http.json(RATINGS_URL, { source: 'ratings_map', timeoutMs: 120_000 });
  return { ...r, data: parseRatingsMap(r.data) };
}
