// @ts-check
// API страницы подписи (contracts/http-api.md). Сервер не хранит ключей и ничего не подписывает: он отдаёт
// предложение, свежую котировку Enso и calldata (approve на точную сумму + основная транзакция), а подпись и отправка —
// в кошельке пользователя. После отправки сервер ждёт receipt и сообщает результат в Telegram.
import { encodeFunctionData, erc20Abi } from 'viem';
import { tokenMatches } from '../auth.js';
import { proposalsRepo } from '../../db/proposals.js';
import { positionsRepo } from '../../db/positions.js';

const QUOTABLE = new Set(['sent', 'signing', 'stale']);
const HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const lc = (s) => String(s ?? '').toLowerCase();

/**
 * @param {import('fastify').FastifyInstance} app
 * @param {{ db:any, now?:()=>number,
 *           refresh:(id:number, o:{effort:null})=>Promise<any>,
 *           allowance:(token:string, owner:string, spender:string)=>Promise<bigint>,
 *           waitReceipt:(hash:string)=>Promise<{status:string}>,
 *           onSettled:(s:{proposal:any, status:'executed'|'failed', hash:string, chatId:number|undefined})=>Promise<any>,
 *           chatOf:(wallet:string)=>number|undefined, log?:any }} d
 */
export function registerProposalRoutes(app, d) {
  const now = d.now ?? (() => Math.floor(Date.now() / 1000));
  const pr = proposalsRepo(d.db);

  /** Предложение + кошелёк; ответ 401/404 — если доступа нет. */
  const load = (req, reply) => {
    const id = Number(req.params.id);
    const p = Number.isInteger(id) ? pr.get(id) : null;
    if (!p) return void reply.code(404).send({ error: 'not_found' });
    const token = req.headers['x-proposal-token'];
    if (!tokenMatches(typeof token === 'string' ? token : '', p.token_hash) || (p.expires_at && now() >= p.expires_at))
      return void reply.code(401).send({ error: 'link_invalid_or_expired' });
    const pos = positionsRepo(d.db).get(p.position_id);
    return { p, pos, wallet: lc(pos?.wallet) };
  };

  const vault = (addr) => d.db.prepare('SELECT name FROM vaults WHERE address = ?').get(addr)?.name ?? addr;

  app.get('/api/proposals/:id', async (req, reply) => {
    const x = load(req, reply);
    if (!x) return reply;
    const { p, pos, wallet } = x;
    const q = p.quote_id ? d.db.prepare('SELECT value_in_usd FROM swap_quotes WHERE id = ?').get(p.quote_id) : null;
    const research = p.research_id
      ? d.db.prepare('SELECT verdict, summary, items FROM research_summaries WHERE id = ?').get(p.research_id)
      : null;
    return {
      id: p.id,
      status: p.status,
      rule: p.rule,
      wallet,
      from: { vault: p.from_vault, name: vault(p.from_vault), apy: p.apy_from, risk: p.risk_from },
      to: { vault: p.to_vault, name: vault(p.to_vault), apy: p.apy_to, risk: p.risk_to },
      value_in_usd: q?.value_in_usd ?? pos?.value_usd ?? null,
      payback_days: p.payback_days,
      gain_30d_usd: p.gain_30d_usd,
      swap_pnl_usd: p.swap_pnl_usd,
      research: research
        ? { verdict: research.verdict, summary: research.summary, items: safeJson(research.items, []) }
        : null,
      data_at: p.sent_at,
      expires_at: p.expires_at,
    };
  });

  app.post('/api/proposals/:id/quote', async (req, reply) => {
    const x = load(req, reply);
    if (!x) return reply;
    const { p, wallet } = x;
    const body = /** @type {any} */ (req.body ?? {});
    if (!ADDR.test(String(body.wallet ?? ''))) return reply.code(422).send({ error: 'wallet_invalid' });
    if (lc(body.wallet) !== wallet) return reply.code(422).send({ error: 'wallet_mismatch', expected: wallet });
    if (!QUOTABLE.has(p.status)) return reply.code(409).send({ error: 'status', status: p.status });

    let r;
    try {
      r = await d.refresh(p.id, { effort: null }); // точная котировка Enso, правило — заново
    } catch (e) {
      d.log?.warn({ err: String(e?.message ?? e) }, 'котировка для подписи не получена');
      return reply.code(503).send({ error: 'quote_unavailable', reason: String(e?.message ?? e).slice(0, 200) });
    }
    if (!r?.ok) return reply.code(503).send({ error: 'quote_unavailable', reason: r?.reason ?? null });
    const q = r.quote ?? {};
    const pass = !!r.ev?.pass && r.routeKind !== 'manual' && !!q.tx;
    const cur = pr.get(p.id);
    const next = pass ? 'signing' : 'stale';
    if (cur.status !== next) pr.transition(p.id, next, now());
    const quote = {
      route_kind: q.route_kind ?? r.routeKind,
      amount_in: q.amount_in ?? null,
      amount_out: q.amount_out ?? null,
      min_amount_out: q.min_amount_out ?? null,
      price_impact: q.price_impact ?? null,
      gas_usd: q.gas_usd ?? null,
      value_in_usd: q.value_in_usd ?? null,
      value_out_usd: q.value_out_usd ?? null,
      expires_at: q.expires_at ?? null,
    };
    const ev = r.ev ?? null;
    const summary = ev
      ? { apy_from: ev.apyFrom, apy_to: ev.apyTo, payback_days: ev.paybackDays, gain_usd: ev.gain30dUsd, swap_pnl_usd: ev.swapPnlUsd, horizon_days: ev.horizonDays }
      : null;
    if (!pass)
      return {
        status: 'stale',
        rule_passed: false,
        quote,
        summary,
        warnings: ev?.reasons?.length ? ev.reasons : [r.routeKind === 'manual' ? 'Enso не строит маршрут' : 'переход сейчас невыгоден'],
      };

    // approve токена-входа роутеру Enso — ровно на сумму свопа (конституция I), только если текущего разрешения мало
    const token = lc(r.position?.tokenIn ?? p.from_vault);
    const spender = lc(q.tx.to);
    const amount = BigInt(q.amount_in ?? r.position?.shares ?? 0);
    const allowed = await d.allowance(token, wallet, spender);
    const approvals =
      allowed >= amount
        ? []
        : [
            {
              token,
              spender,
              amount: amount.toString(),
              tx: {
                to: token,
                data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] }),
                value: '0',
              },
            },
          ];
    return {
      status: 'signing',
      rule_passed: true,
      quote,
      summary,
      approvals,
      tx: { to: q.tx.to, data: q.tx.data, value: String(q.tx.value ?? '0') },
      warnings: ev?.warnings ?? [],
    };
  });

  app.post('/api/proposals/:id/submitted', async (req, reply) => {
    const x = load(req, reply);
    if (!x) return reply;
    const { p, wallet } = x;
    const body = /** @type {any} */ (req.body ?? {});
    if (!['approve', 'main'].includes(body.kind) || !HASH.test(String(body.hash ?? '')))
      return reply.code(422).send({ error: 'invalid' });
    if (p.status !== 'signing') return reply.code(409).send({ error: 'status', status: p.status });
    const hash = lc(body.hash);
    if (body.kind === 'approve') {
      d.log?.info({ proposal: p.id, hash }, 'approve отправлен');
      return reply.code(202).send({ status: p.status });
    }
    pr.transition(p.id, 'submitted', now());
    d.db
      .prepare(`INSERT OR REPLACE INTO executions (proposal_id, tx_hash, status) VALUES (?, ?, 'pending')`)
      .run(p.id, hash);
    // ждём receipt в фоне; результат — в Telegram
    void (async () => {
      let status = /** @type {'executed'|'failed'} */ ('failed');
      try {
        const rc = await d.waitReceipt(hash);
        status = rc.status === 'success' ? 'executed' : 'failed';
      } catch (e) {
        d.log?.warn({ err: String(e?.message ?? e), hash }, 'receipt не получен');
      }
      d.db
        .prepare('UPDATE executions SET status = ?, confirmed_at = ? WHERE proposal_id = ? AND tx_hash = ?')
        .run(status === 'executed' ? 'confirmed' : 'failed', now(), p.id, hash);
      pr.transition(p.id, status, now());
      await d
        .onSettled({ proposal: pr.get(p.id), status, hash, chatId: d.chatOf(wallet) })
        .catch((e) => d.log?.error({ err: e }, 'отчёт об исполнении не отправлен'));
    })();
    return reply.code(202).send({ status: 'submitted' });
  });

  app.post('/api/proposals/:id/reject', async (req, reply) => {
    const x = load(req, reply);
    if (!x) return reply;
    if (!QUOTABLE.has(x.p.status)) return reply.code(409).send({ error: 'status', status: x.p.status });
    pr.transition(x.p.id, 'rejected', now());
    return { status: 'rejected' };
  });
}

function safeJson(s, fallback) {
  try {
    return s ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
}
