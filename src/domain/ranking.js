// @ts-check
// Рейтинг: допущенные волты по APY на вход (убыв.), при равенстве — больший TVL; «отсеяно» — с причиной (FR-006);
// watch — «на грани» (оценка Pharos на 1–2 ступени ниже порога): только для показа, в предложения не идут.

/**
 * @template {{ vault:{address:string, name:string}, yield:{total:number}, risk:{excludedReason:string|null, nearMiss?:boolean}, tvl?:number }} R
 * @param {R[]} rows
 */
export function rank(rows) {
  const top = [];
  const watch = [];
  const excluded = [];
  const hasYield = (r) => Number.isFinite(r.yield.total) && r.yield.total > 0;
  for (const r of rows) {
    let reason = r.risk.excludedReason;
    if (!reason && !hasYield(r)) reason = 'нет доходности';
    if (reason) {
      excluded.push({ vault: r.vault.address, name: r.vault.name, reason });
      if (r.risk.nearMiss && hasYield(r)) watch.push(r);
    } else top.push(r);
  }
  const byApy = (a, b) => b.yield.total - a.yield.total || (b.tvl ?? 0) - (a.tvl ?? 0);
  top.sort(byApy);
  watch.sort(byApy);
  return { top, watch, excluded };
}
