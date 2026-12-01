// @ts-check
// Merkl — первоисточник наград Merkl на волтах StakeDao (api.merkl.xyz, без ключа). StakeDao показывает свою ставку
// раздачи, которая бывает в разы выше кампании: PYUSD/crvUSD 30.11.2026 — 24–34 % у StakeDao, ~1,6–6 % у Merkl
// (кампания ybwcrvUSD — голландский аукцион, ставка плавает). Берём меньшую из двух.
export const MERKL_URL =
  'https://api.merkl.xyz/v4/opportunities?chainId=1&search=Stake%20DAO&status=LIVE&items=100';

const lc = (s) => String(s ?? '').toLowerCase();

/** @returns {Map<string, {apr:number, dailyUsd:number, tvl:number, name:string}>} адрес волта → APR (доля) */
export function parseMerkl(raw) {
  const out = new Map();
  for (const o of Array.isArray(raw) ? raw : []) {
    if (o?.chainId !== 1 || o?.status !== 'LIVE' || o?.protocol?.id !== 'Stake DAO') continue;
    const apr = Number(o.apr);
    if (!Number.isFinite(apr)) continue;
    const key = lc(o.identifier);
    const prev = out.get(key);
    out.set(key, {
      apr: (prev?.apr ?? 0) + apr / 100,
      dailyUsd: (prev?.dailyUsd ?? 0) + (Number(o.dailyRewards) || 0),
      tvl: Number(o.tvl) || 0,
      name: o.name,
    });
  }
  return out;
}

/**
 * Ставка Merkl волта не выше, чем у самого Merkl. Чистая функция: возвращает новый объект (или тот же, если правки нет).
 * @template {{ apr:{extras:number, total:number, extrasDetail:{label:string, apr:number}[]}, rewardsDetail?:{symbol:string, apr:number}[] }} V
 * @param {V} v @param {{apr:number}|undefined} m
 * @returns {V & { merklCap?: {stakedao:number, merkl:number} }}
 */
export function capMerkl(v, m) {
  if (!m) return v;
  const items = v.apr.extrasDetail.filter((x) => /merkl/i.test(x.label));
  const sd = items.reduce((s, x) => s + x.apr, 0);
  if (!(sd > m.apr)) return v;
  const k = sd > 0 ? m.apr / sd : 0;
  const symbols = new Set(items.map((x) => x.label.split(/\s/)[0]));
  return {
    ...v,
    apr: {
      ...v.apr,
      extrasDetail: v.apr.extrasDetail.map((x) => (/merkl/i.test(x.label) ? { ...x, apr: x.apr * k } : x)),
      extras: v.apr.extras - sd + m.apr,
      total: v.apr.total - sd + m.apr,
    },
    rewardsDetail: v.rewardsDetail?.map((r) => (symbols.has(r.symbol) ? { ...r, apr: r.apr * k } : r)),
    merklCap: { stakedao: sd, merkl: m.apr },
  };
}

/** @param {import('../lib/http.js').Http} http */
export async function fetchMerkl(http) {
  const r = await http.json(MERKL_URL, { source: 'merkl', timeoutMs: 30_000 });
  return { ...r, data: parseMerkl(r.data) };
}
