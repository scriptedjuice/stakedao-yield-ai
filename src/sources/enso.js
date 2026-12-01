// @ts-check
// Enso: котировка и транзакция перехода волт StakeDao → волт StakeDao (research R5).
// Сначала Route API (tokenIn = доля/LP, tokenOut = волт B); если маршрута нет — Bundle redeem → route → deposit;
// если и так нет — «выполнить вручную». Ключ — только в заголовке Authorization. Транзакции НЕ подписываются.
// Поля и единицы — по OpenAPI (https://api.enso.build/api-json, 2026-11-30): priceImpact в bps (nullable),
// slippage — строка в bps, amountOut/minAmountOut — строки в wei.
import { z } from 'zod';

export const ENSO_BASE = 'https://api.enso.build';

export class NoRouteError extends Error {}

const txSchema = z.object({
  to: z.string(),
  data: z.string(),
  value: z.union([z.string(), z.number()]).optional(),
  from: z.string().optional(),
});
const routeSchema = z
  .object({
    amountOut: z
      .union([z.string(), z.array(z.string())])
      .nullable()
      .optional(),
    minAmountOut: z
      .union([z.string(), z.array(z.string())])
      .nullable()
      .optional(),
    priceImpact: z.number().nullable().optional(),
    gas: z.union([z.string(), z.number()]).nullable().optional(),
    tx: txSchema,
    route: z.array(z.object({ action: z.string(), protocol: z.string() }).passthrough()).optional(),
    validUntil: z.number().optional(),
  })
  .passthrough();

const first = (v) => (Array.isArray(v) ? v[0] : v);

/** Ответ Route → нормализованная котировка. Нет amountOut → NoRouteError. */
export function parseRoute(raw) {
  const r = routeSchema.parse(raw);
  const amountOut = first(r.amountOut);
  if (!amountOut) throw new NoRouteError('Enso: маршрут без amountOut');
  return {
    amountOut: String(amountOut),
    minAmountOut: r.minAmountOut ? String(first(r.minAmountOut)) : null,
    priceImpact: r.priceImpact === null || r.priceImpact === undefined ? null : r.priceImpact / 10_000,
    gas: r.gas ? BigInt(r.gas) : 0n,
    tx: { to: r.tx.to.toLowerCase(), data: r.tx.data, value: String(r.tx.value ?? '0') },
    route: r.route ?? [],
    validUntil: r.validUntil ?? null,
  };
}

/** Ответ Bundle → котировка (amountsOut — объект токен → сумма). */
export function parseBundle(raw, tokenOut) {
  const amounts = raw?.amountsOut || {};
  const amountOut =
    amounts[tokenOut] ?? amounts[Object.keys(amounts).find((k) => k.toLowerCase() === tokenOut)] ?? null;
  if (!amountOut) throw new NoRouteError('Enso bundle: нет amountsOut для волта');
  const minOut = raw?.minAmountsOut ? (raw.minAmountsOut[tokenOut] ?? null) : null;
  const base = parseRoute({ ...raw, amountOut: String(amountOut), minAmountOut: minOut });
  return base;
}

/** URL Route GET: массивы — повторяющимися параметрами, slippage — bps. */
export function buildRouteUrl({
  fromAddress,
  tokenIn,
  tokenOut,
  amountIn,
  slippageBps,
  chainId = 1,
  effort,
}) {
  const u = new URL('/api/v1/shortcuts/route', ENSO_BASE);
  u.searchParams.set('chainId', String(chainId));
  u.searchParams.set('fromAddress', fromAddress);
  u.searchParams.set('receiver', fromAddress);
  u.searchParams.append('tokenIn', tokenIn);
  u.searchParams.append('tokenOut', tokenOut);
  u.searchParams.append('amountIn', String(amountIn));
  u.searchParams.set('slippage', String(slippageBps));
  u.searchParams.set('routingStrategy', 'router');
  // effort=light — дешевле (220 против 309 кредитов, 2026-12-01) при том же маршруте стейбл-пулов
  if (effort) u.searchParams.set('effort', effort);
  return u.toString();
}

/** Bundle: redeem волта A (если вход — доли волта) → route LP A → LP B → deposit в волт B. */
export function buildBundle({ wallet, vaultIn, lpIn, lpOut, vaultOut, shares, slippageBps, tokenIn }) {
  const actions = [];
  const fromVault = !tokenIn || tokenIn === vaultIn;
  if (fromVault) {
    actions.push({
      protocol: 'stakedao',
      action: 'redeem',
      args: { tokenIn: vaultIn, tokenOut: lpIn, amountIn: shares, primaryAddress: vaultIn },
    });
  }
  actions.push({
    protocol: 'enso',
    action: 'route',
    args: {
      tokenIn: lpIn,
      tokenOut: lpOut,
      amountIn: fromVault ? { useOutputOfCallAt: actions.length - 1 } : shares,
      slippage: String(slippageBps),
      receiver: wallet,
    },
  });
  actions.push({
    protocol: 'stakedao',
    action: 'deposit',
    args: {
      tokenIn: lpOut,
      tokenOut: vaultOut,
      amountIn: { useOutputOfCallAt: actions.length - 1 },
      primaryAddress: vaultOut,
      receiver: wallet,
    },
  });
  return actions;
}

/** Остаток и цена запроса в кредитах Enso — из заголовков ответа (x-enso-credits-*). */
function credits(r) {
  const h = r?.headers;
  const num = (k) => {
    const v = h?.get?.(k);
    return v === null || v === undefined || v === '' ? null : Number(v);
  };
  return { creditsRemaining: num('x-enso-credits-remaining'), creditsCost: num('x-enso-credits-request') };
}

const auth = (key) => ({ authorization: `Bearer ${key}` });
const isNoRoute = (e) =>
  e instanceof NoRouteError ||
  (e?.status >= 400 && e?.status < 500 && e?.status !== 401 && e?.status !== 403 && e?.status !== 429);

/**
 * Котировка перехода. Возвращает { routeKind, amountOut, minAmountOut, priceImpact, gas, tx, fetchedAt, error? }.
 * Ошибки авторизации/лимитов/сети пробрасываются (это сбой источника, а не «нет маршрута»).
 * @param {import('../lib/http.js').Http} http @param {string} key
 * @param {{ wallet:string, vaultIn:string, lpIn:string, lpOut:string, vaultOut:string, shares:string, slippageBps:number, tokenIn?:string }} p
 */
export async function quoteSwitch(http, key, p) {
  const tokenIn = p.tokenIn ?? p.vaultIn;
  let routeErr;
  let bundleErr;
  try {
    const r = await http.json(
      buildRouteUrl({
        fromAddress: p.wallet,
        tokenIn,
        tokenOut: p.vaultOut,
        amountIn: p.shares,
        slippageBps: p.slippageBps,
        effort: p.effort,
      }),
      { source: 'enso', timeoutMs: 30_000, headers: auth(key) },
    );
    return { routeKind: 'route', ...parseRoute(r.data), fetchedAt: r.fetched_at, ...credits(r) };
  } catch (e) {
    if (!isNoRoute(e)) throw e;
    routeErr = e;
  }
  try {
    const u = new URL('/api/v1/shortcuts/bundle', ENSO_BASE);
    u.searchParams.set('chainId', '1');
    u.searchParams.set('fromAddress', p.wallet);
    u.searchParams.set('receiver', p.wallet);
    u.searchParams.set('routingStrategy', 'router');
    const r = await http.json(u.toString(), {
      source: 'enso',
      method: 'POST',
      body: buildBundle({ ...p, tokenIn }),
      timeoutMs: 45_000,
      headers: auth(key),
    });
    return {
      routeKind: 'bundle',
      ...parseBundle(r.data, p.vaultOut),
      fetchedAt: r.fetched_at,
      ...credits(r),
    };
  } catch (e) {
    if (!isNoRoute(e)) throw e;
    bundleErr = e;
  }
  return {
    routeKind: 'manual',
    amountOut: null,
    minAmountOut: null,
    priceImpact: null,
    gas: 0n,
    tx: null,
    route: [],
    fetchedAt: http.now(),
    error: `route: ${routeErr?.message ?? routeErr}; bundle: ${bundleErr?.message ?? bundleErr}`.slice(
      0,
      300,
    ),
  };
}

/** Approve на точную сумму (конституция I). @param {import('../lib/http.js').Http} http */
export async function approveTx(http, key, { wallet, token, amount }) {
  const u = new URL('/api/v1/wallet/approve', ENSO_BASE);
  u.searchParams.set('chainId', '1');
  u.searchParams.set('fromAddress', wallet);
  u.searchParams.set('tokenAddress', token);
  u.searchParams.set('amount', String(amount));
  u.searchParams.set('routingStrategy', 'router');
  const r = await http.json(u.toString(), { source: 'enso', timeoutMs: 30_000, headers: auth(key) });
  const d = z
    .object({ tx: txSchema, spender: z.string(), amount: z.union([z.string(), z.number()]) })
    .passthrough()
    .parse(r.data);
  if (String(d.amount) !== String(amount)) throw new Error('Enso approve: сумма не совпадает с запрошенной');
  return { tx: d.tx, spender: d.spender.toLowerCase(), amount: String(d.amount), token };
}
