// @ts-check
// Рейтинг: допущенные волты по APY на вход (убыв.), при равенстве — больший TVL; «отсеяно» — с причиной (FR-006).

/**
 * @template {{ vault:{address:string, name:string}, yield:{total:number}, risk:{excludedReason:string|null}, tvl?:number }} R
 * @param {R[]} rows
 */
export function rank(rows) {
  const top = [];
  const excluded = [];
  for (const r of rows) {
    let reason = r.risk.excludedReason;
    if (!reason && !(Number.isFinite(r.yield.total) && r.yield.total > 0)) reason = 'нет доходности';
    if (reason) excluded.push({ vault: r.vault.address, name: r.vault.name, reason });
    else top.push(r);
  }
  top.sort((a, b) => b.yield.total - a.yield.total || (b.tvl ?? 0) - (a.tvl ?? 0));
  return { top, excluded };
}
