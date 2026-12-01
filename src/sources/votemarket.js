// @ts-check
// Votemarket v2 (StakeDao hub, без ключа): кампании брайбов за голоса veCRV по гейджам Curve. Кампании живут на
// Arbitrum (chainId 42161), гейджи — на Ethereum (gaugeChainId 1). Брайбы получают голосующие, не LP: для LP они
// поддерживают вес гейджа, а значит CRV-доход в следующих эпохах. Необязательный источник (~5 МБ ответ).
export const VOTEMARKET_URL = 'https://hub.stakedao.org/v1/votemarket/curve/campaigns';

const lc = (s) => String(s ?? '').toLowerCase();

/**
 * Активные кампании по гейджам Ethereum: награда текущего периода (неделя) в USD, токены, конец последней кампании.
 * @returns {Map<string, {weeklyUsd:number, campaigns:number, tokens:string[], end:number}>}
 */
export function parseVotemarket(raw, now) {
  const out = new Map();
  const list = Array.isArray(raw?.campaigns) ? raw.campaigns : [];
  for (const c of list) {
    if (c?.gaugeChainId !== 1 || c.isClosed || c.isCanceled || !(c.endTimestamp > now)) continue;
    const p = (c.periods ?? []).find((x) => x.timestampStart <= now && now < x.timestampEnd);
    const usd = Number(p?.rewardPerPeriod ?? 0) * Number(c.rewardTokenPrice ?? 0);
    if (!(usd > 0)) continue;
    const key = lc(c.gauge);
    const g = out.get(key) ?? { weeklyUsd: 0, campaigns: 0, tokens: [], end: 0 };
    g.weeklyUsd += usd;
    g.campaigns += 1;
    const sym = c.rewardToken?.symbol ?? '?';
    if (!g.tokens.includes(sym)) g.tokens.push(sym);
    g.end = Math.max(g.end, c.endTimestamp);
    out.set(key, g);
  }
  return out;
}

/** @param {import('../lib/http.js').Http} http */
export async function fetchVotemarket(http) {
  const r = await http.json(VOTEMARKET_URL, { source: 'votemarket', timeoutMs: 60_000 });
  return { ...r, data: parseVotemarket(r.data, http.now()) };
}
