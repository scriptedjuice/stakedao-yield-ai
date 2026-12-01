// @ts-check
// DefiLlama: цены (coins.llama.fi) и база взломов (api.llama.fi/hacks).
import { z } from 'zod';

export const CRV = '0xD533a949740bb3306d119CC777fa900bA034cd52';
const ETH_KEY = 'coingecko:ethereum';
const CRV_KEY = `ethereum:${CRV}`;
export const PRICES_URL = `https://coins.llama.fi/prices/current/${ETH_KEY},${CRV_KEY}`;
export const HACKS_URL = 'https://api.llama.fi/hacks';

const priceSchema = z.object({
  coins: z.record(z.string(), z.object({ price: z.number().positive() }).passthrough()),
});

export function parsePrices(raw) {
  const { coins } = priceSchema.parse(raw);
  const eth = coins[ETH_KEY]?.price;
  if (!eth) throw new Error('DefiLlama: нет цены ETH');
  const crvEntry = Object.entries(coins).find(([k]) => k.toLowerCase() === CRV_KEY.toLowerCase());
  return { eth, crv: crvEntry ? crvEntry[1].price : null };
}

/** @param {import('../lib/http.js').Http} http */
export async function fetchPrices(http) {
  const r = await http.json(PRICES_URL, { source: 'prices', timeoutMs: 30_000 });
  return { ...r, data: parsePrices(r.data) };
}

const hackSchema = z.array(
  z
    .object({
      date: z.number(),
      name: z.string(),
      amount: z.number().nullable().optional(),
      chain: z.array(z.string()).nullable().optional(),
      classification: z.string().nullable().optional(),
      technique: z.string().nullable().optional(),
    })
    .passthrough(),
);

/** Инциденты за последние N дней. */
export function parseHacks(raw, { sinceSec = 0 } = {}) {
  return hackSchema
    .parse(raw)
    .filter((h) => h.date >= sinceSec)
    .map((h) => ({
      date: h.date,
      name: h.name,
      amount: h.amount ?? null,
      chains: h.chain ?? [],
      technique: h.technique ?? null,
      source: typeof h.source === 'string' && /^https?:\/\//.test(h.source) ? h.source : null,
    }));
}

/** @param {import('../lib/http.js').Http} http */
export async function fetchHacks(http, sinceSec) {
  const r = await http.json(HACKS_URL, { source: 'defillama_hacks', timeoutMs: 60_000 });
  return { ...r, data: parseHacks(r.data, { sinceSec }) };
}
