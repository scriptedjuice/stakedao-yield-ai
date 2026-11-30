// @ts-check
// Дедупликация предложений по паре (кошелёк, из волта, в волт) (FR-013, SC-006).
const ACTIVE = new Set(['sent', 'signing']);
const CHANGE = 0.2; // изменение выгоды, при котором повторяем

/**
 * @param {{ previous: {id:number, status:string, sent_at:number|null, gain_30d_usd:number}[], gain30dUsd:number, now:number,
 *           settings:{dedupe_hours:number} }} p
 * @returns {{ send: boolean, expire: number[] }}
 */
export function dedupeDecision({ previous, gain30dUsd, now, settings }) {
  const window = settings.dedupe_hours * 3600;
  const recent = previous.filter((x) => x.sent_at && now - x.sent_at < window);
  const changed = (x) =>
    Math.abs(gain30dUsd - x.gain_30d_usd) / Math.max(Math.abs(x.gain_30d_usd), 1) >= CHANGE;

  const active = previous.filter((x) => ACTIVE.has(x.status));
  if (active.some((x) => x.sent_at && now - x.sent_at < window)) return { send: false, expire: [] };
  if (recent.some((x) => !changed(x))) return { send: false, expire: [] };
  return { send: true, expire: active.map((x) => x.id) };
}
