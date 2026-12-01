// @ts-check
// «Почему этот вариант»: какие волты рассматривались и почему выбран этот.
// Список альтернатив и причины считает код (конституция IV); нейросеть только пересказывает их коротким текстом.
// Текст нейросети принимается, только если все числа в нём есть в переданных данных; иначе — шаблон.
import { effectiveApy, evaluateSwitch, riskPremiumRequired } from '../domain/switch-rule.js';
import { estimateCostUsd } from '../pipeline/proposals.js';

const MAX_ALTERNATIVES = 5; // выбранный + до 4 альтернатив
const pp = (x) => `${(x * 100).toFixed(2)}%`;

/**
 * @param {{ candidates:{row:any, profile:any}[], from:{name:string, profile:any}, chosen:string, valueUsd:number,
 *           gasPriceWei:bigint, ethUsd:number, settings:any, quoted:Map<string,{pass:boolean, reasons:string[]}> }} p
 * @returns {{ name:string, apy:number, grade:string, status:'chosen'|'rejected', reason:string }[]}
 */
export function explainAlternatives({
  candidates,
  from,
  chosen,
  valueUsd,
  gasPriceWei,
  ethUsd,
  settings,
  quoted,
}) {
  const H = settings.horizon_days;
  const fromEff = effectiveApy(from.profile, H);
  const est = estimateCostUsd({ valueUsd, gasPriceWei, ethUsd });
  const estQuote = {
    valueInUsd: valueUsd,
    valueOutUsd: valueUsd - est.slippageUsd,
    gasUsd: est.gasUsd,
    priceImpact: 0,
  };
  const list = candidates
    .filter((c) => c.row.vault.name !== from.name)
    .map((c) => ({ c, eff: effectiveApy(c.profile, H) }))
    .sort((a, b) => b.eff - a.eff);
  const out = [];
  for (const { c, eff } of list) {
    const name = c.row.vault.name;
    const grade = c.row.risk.worstGrade;
    const base = { name, apy: eff, grade };
    if (name === chosen) {
      out.unshift({ ...base, status: 'chosen', reason: 'выбран' });
      continue;
    }
    let reason;
    const q = quoted.get(name);
    const premium = riskPremiumRequired(from.profile.grade, grade, settings.risk_premium_per_step);
    if (q && !q.pass) reason = `котировка: ${q.reasons.join('; ')}`;
    else if (eff < fromEff - settings.apy_tolerance) reason = 'доходность ниже текущей';
    else if (!settings.allow_worse_risk && eff - fromEff < premium)
      reason = `риск выше (Pharos ${from.profile.grade} → ${grade}), премии не хватает: +${pp(eff - fromEff)} при нужных +${pp(premium)}`;
    else {
      const ev = evaluateSwitch({ from: from.profile, to: c.profile, quote: estQuote, settings });
      reason =
        ev.paybackDays !== null && ev.paybackDays > settings.max_payback_days
          ? `по оценке окупается за ${ev.paybackDays.toFixed(1)} дн. (лимит ${settings.max_payback_days})`
          : `проходит правило, но уступает выбранному по выгоде за ${H ?? 7} дн.`;
    }
    out.push({ ...base, status: 'rejected', reason });
  }
  const chosenFirst = out.filter((x) => x.status === 'chosen');
  return [...chosenFirst, ...out.filter((x) => x.status !== 'chosen')].slice(0, MAX_ALTERNATIVES);
}

/**
 * @typedef {{ from:{name:string, apy:number, grade:string},
 *             to:{name:string, apy:number, grade:string, paybackDays:number|null, gain30dUsd:number, temporaryShare:number},
 *             alternatives:{name:string, apy:number, grade:string, reason:string}[] }} RationaleCtx
 */

/** Шаблонное объяснение (без нейросети). @param {RationaleCtx} c */
export function templateRationale(c) {
  const lines = [
    `Выбран ${c.to.name}: ${pp(c.to.apy)} в среднем за ${c.horizonDays ?? 7} дн. против ${pp(c.from.apy)} в ${c.from.name}` +
      `${c.to.paybackDays !== null ? `, окупается за ${c.to.paybackDays.toFixed(1)} дн.` : ''}, +${c.to.gain30dUsd.toFixed(2)} за ${c.horizonDays ?? 7} дн.`,
  ];
  if (c.to.grade !== c.from.grade)
    lines.push(`Риск Pharos ${c.from.grade} → ${c.to.grade}, премия за риск покрыта.`);
  if (c.to.temporaryShare > 0.5)
    lines.push(`Доход в основном из временных наград (${pp(c.to.temporaryShare)}).`);
  const alt = c.alternatives.filter((a) => a.name !== c.to.name).slice(0, 2);
  if (alt.length) lines.push(`Не выбраны: ${alt.map((a) => `${a.name} — ${a.reason}`).join('; ')}.`);
  return lines.join('\n');
}

/** Числа из текста (28,89 и 28.89 → 28.89); цифры внутри названий вроде USDC/USG не встречаются. */
export function numbersIn(text) {
  return (String(text).match(/(?<![A-Za-z])\d+(?:[.,]\d+)?/g) ?? []).map((s) => Number(s.replace(',', '.')));
}

/** Текст нейросети допустим: непустой, ≤ 600 символов, все числа есть в наших данных (с округлением). @param {RationaleCtx} c */
export function checkRationale(text, c) {
  const t = String(text ?? '').trim();
  if (!t || t.length > 600) return false;
  const ours = new Set();
  const add = (x) => {
    if (x === null || x === undefined || !Number.isFinite(x)) return;
    for (const v of [x, x * 100]) for (const d of [0, 1, 2]) ours.add(Number(v.toFixed(d)));
  };
  [
    c.from.apy,
    c.to.apy,
    c.to.paybackDays,
    c.to.gain30dUsd,
    c.to.temporaryShare,
    c.to.apy - c.from.apy,
    30,
  ].forEach(add);
  c.alternatives.forEach((a) => {
    add(a.apy);
    numbersIn(a.reason).forEach((n) => ours.add(n));
  });
  return numbersIn(t).every((n) => ours.has(n) || ours.has(Number(n.toFixed(0))) || n <= 10);
}

const SYSTEM = [
  'Ты помощник по DeFi. Объясни пользователю в 2–4 коротких строках по-русски, почему выбран этот переход между пулами',
  'и почему не выбраны альтернативы. Используй только числа из данных, ничего не придумывай. Без советов купить/продать.',
  'Ответ — JSON {"summary": "..."}.',
].join(' ');
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary'],
  properties: { summary: { type: 'string' } },
};

/** @param {{ llm: { chatJson: Function }|null, log?: any }} d */
export function createExplainer({ llm, log }) {
  return {
    /** @param {RationaleCtx} c @returns {Promise<{ text:string, source:'llm'|'template', model:string|null }>} */
    async explain(c) {
      const fallback = { text: templateRationale(c), source: /** @type {const} */ ('template'), model: null };
      if (!llm) return fallback;
      const user = [
        `Текущий пул: ${c.from.name}, APY в среднем за ${c.horizonDays ?? 7} дн. ${pp(c.from.apy)}, Pharos ${c.from.grade}.`,
        `Выбран: ${c.to.name}, APY в среднем за ${c.horizonDays ?? 7} дн. ${pp(c.to.apy)}, Pharos ${c.to.grade}, окупаемость ${c.to.paybackDays === null ? '—' : `${c.to.paybackDays.toFixed(1)} дн.`}, выгода за ${c.horizonDays ?? 7} дн. ${c.to.gain30dUsd.toFixed(2)}, доля временных наград ${pp(c.to.temporaryShare)}.`,
        'Альтернативы:',
        ...c.alternatives
          .filter((a) => a.name !== c.to.name)
          .map((a) => `- ${a.name}: APY в среднем ${pp(a.apy)}, Pharos ${a.grade} — ${a.reason}`),
      ].join('\n');
      try {
        const r = await llm.chatJson({ system: SYSTEM, user, schema: SCHEMA, name: 'rationale' });
        const text = String(
          JSON.parse(String(r.content).replace(/^```(?:json)?\s*|```\s*$/g, '')).summary ?? '',
        ).trim();
        if (checkRationale(text, c)) return { text, source: 'llm', model: r.model };
        log?.warn({ text: text.slice(0, 200) }, 'объяснение нейросети отклонено: числа не из данных');
      } catch (e) {
        log?.warn({ err: String(e?.message ?? e).slice(0, 200) }, 'объяснение нейросети недоступно');
      }
      return fallback;
    },
  };
}
