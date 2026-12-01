// @ts-check
// Детерминированные сигналы ресерча (без LLM, конституция IV): инциденты DefiLlama за lookback, сопоставленные с
// монетами пула по символу и эмитенту (из pharos id: usdc-circle → circle). Крупный инцидент (≥ $100K или сумма
// неизвестна) у эмитента монеты → block; мелкий → downgrade. Совпадение — по целому слову (curve ≠ curvetoken).

const GENERIC = new Set([
  'usd',
  'finance',
  'protocol',
  'labs',
  'dao',
  'token',
  'stable',
  'stablecoin',
  'the',
]);
const BLOCK_USD = 100_000;
const SEVERITY = { neutral: 0, downgrade: 1, block: 2 };

/** @param {{ symbol:string, pharosId?:string|null }[]} coins */
export function tokenKeywords(coins) {
  return coins.map((c) => {
    const words = [
      c.symbol,
      ...String(c.pharosId ?? '')
        .split('-')
        .slice(1),
    ]
      .map((w) =>
        String(w ?? '')
          .toLowerCase()
          .trim(),
      )
      .filter((w) => w.length >= 3 && !GENERIC.has(w));
    return { token: c.symbol, words: [...new Set(words)] };
  });
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasWord = (text, w) => new RegExp(`(^|[^a-z0-9])${escapeRe(w)}([^a-z0-9]|$)`, 'i').test(text);

/**
 * @param {{ keywords: ReturnType<typeof tokenKeywords>, hacks: {date:number, name:string, amount:number|null, technique?:string|null, source?:string}[],
 *           now: number, lookbackDays: number }} p
 */
export function deterministicSignals({ keywords, hacks, now, lookbackDays }) {
  const since = now - lookbackDays * 86_400;
  const items = [];
  for (const h of hacks) {
    if (h.date < since) continue;
    const hit = keywords.find((k) => k.words.some((w) => hasWord(h.name, w)));
    if (!hit) continue;
    const big = h.amount === null || h.amount === undefined || h.amount >= BLOCK_USD;
    items.push({
      date: new Date(h.date * 1000).toISOString().slice(0, 10),
      title: `Инцидент: ${h.name}${h.amount ? ` ($${Math.round(h.amount).toLocaleString('en-US')})` : ''}${h.technique ? ` — ${h.technique}` : ''}`,
      url: /^https?:\/\//.test(h.source ?? '') ? h.source : 'https://defillama.com/hacks',
      token: hit.token,
      impact: big ? 'block' : 'downgrade',
    });
  }
  const verdict = items.reduce((v, x) => mergeVerdict(v, x.impact), 'neutral');
  return { verdict, items };
}

/** Строже из двух вердиктов. */
export function mergeVerdict(a, b) {
  return SEVERITY[b] > SEVERITY[a] ? b : a;
}
