// @ts-check
// Blockscout (eth.blockscout.com, без ключа): история пополнений награды гейджа Curve — переводы токена награды
// на адрес гейджа. Публичные RPC без ключа историю логов не отдают (проверено 2026-12-01), а Blockscout отдаёт.
import { z } from 'zod';

export const BLOCKSCOUT = 'https://eth.blockscout.com/api/v2';

const itemSchema = z
  .object({
    timestamp: z.string(),
    from: z.object({ hash: z.string(), name: z.string().nullish() }).passthrough(),
    to: z.object({ hash: z.string() }).passthrough(),
    total: z
      .object({ value: z.string(), decimals: z.union([z.string(), z.number()]).nullish() })
      .passthrough(),
  })
  .passthrough();

/** Пополнения гейджа: [{ts, date, amount (в токенах), from, fromName}], новые первыми. */
export function parseGaugeDeposits(raw, gauge) {
  const items = z.object({ items: z.array(z.unknown()) }).parse(raw).items;
  const g = gauge.toLowerCase();
  const out = [];
  for (const it of items) {
    const p = itemSchema.safeParse(it);
    if (!p.success || p.data.to.hash.toLowerCase() !== g) continue;
    const dec = Number(p.data.total.decimals ?? 18);
    const ts = Math.floor(Date.parse(p.data.timestamp) / 1000);
    if (!Number.isFinite(ts)) continue;
    out.push({
      ts,
      date: new Date(ts * 1000).toISOString().slice(0, 10),
      amount:
        Number(BigInt(p.data.total.value) / 10n ** BigInt(Math.max(dec - 6, 0))) / 10 ** Math.min(dec, 6),
      from: p.data.from.hash.toLowerCase(),
      fromName: p.data.from.name ?? null,
    });
  }
  return out.sort((a, b) => b.ts - a.ts);
}

/** @param {{ json: Function }} http */
export async function fetchGaugeDeposits(http, gauge, token) {
  const url = `${BLOCKSCOUT}/addresses/${gauge}/token-transfers?type=ERC-20&filter=to&token=${token}`;
  const r = await http.json(url, { source: 'blockscout', timeoutMs: 30_000, retries: 1 });
  return parseGaugeDeposits(r.data, gauge);
}
