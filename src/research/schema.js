// @ts-check
// Схема ответа модели и его проверка (FR-014, конституция II/IV): ссылки — только из переданных нами данных,
// вердикт block/downgrade без подтверждённого пункта не принимается, сводка ≤ 8 строк.
import { z } from 'zod';

const IMPACT = ['block', 'downgrade', 'neutral'];

/** JSON-схема для structured outputs OpenRouter. */
export const RESEARCH_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'summary', 'items'],
  properties: {
    verdict: { type: 'string', enum: IMPACT },
    summary: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['date', 'title', 'url', 'token', 'impact'],
        properties: {
          date: { type: 'string' },
          title: { type: 'string' },
          url: { type: 'string' },
          token: { type: 'string' },
          impact: { type: 'string', enum: IMPACT },
        },
      },
    },
  },
};

const zItem = z.object({
  date: z.string().max(40),
  title: z.string().max(300),
  url: z.string().max(2000),
  token: z.string().max(40),
  impact: z.enum(/** @type {[string, ...string[]]} */ (IMPACT)),
});
const zAnswer = z.object({
  verdict: z.enum(/** @type {[string, ...string[]]} */ (IMPACT)),
  summary: z.string(),
  items: z.array(z.any()),
});

/**
 * @param {string} content ответ модели (возможно в ```json … ```)
 * @param {Set<string>} allowedUrls ссылки, которые мы передали модели
 * @returns {{ verdict: 'block'|'downgrade'|'neutral', summary: string, items: z.infer<typeof zItem>[] }}
 */
export function validateResearch(content, allowedUrls) {
  const text = String(content ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  const parsed = zAnswer.parse(JSON.parse(text));
  const items = parsed.items
    .map((x) => zItem.safeParse(x))
    .filter((x) => x.success)
    .map((x) => x.data)
    .filter((x) => x.url && allowedUrls.has(x.url))
    .slice(0, 8);
  const summary = parsed.summary.split('\n').slice(0, 8).join('\n').slice(0, 800);
  const sourced = items.some((x) => x.impact !== 'neutral');
  const verdict = parsed.verdict !== 'neutral' && !sourced ? 'neutral' : parsed.verdict;
  return { verdict: /** @type {any} */ (verdict), summary, items };
}
