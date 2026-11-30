// @ts-check
// OpenRouter: чат с ответом строго по JSON-схеме, модели по приоритету (первая недоступна → следующая).
// Бесплатный ключ (2026-12-01): $0 бюджета, 50 запросов/сутки к :free — считаем каждую попытку и держим запас
// (max_requests_per_day). Ключ — только в заголовке Authorization.

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

export class LlmUnavailableError extends Error {}

const dayKey = (t) => `openrouter_requests_${new Date(t * 1000).toISOString().slice(0, 10)}`;

/**
 * @param {{ http: { json: Function, now: () => number }, key: string, models: string[], settingsRepo: any, maxPerDay: number,
 *           timeoutMs?: number, log?: any }} d
 */
export function createOpenRouter({ http, key, models, settingsRepo, maxPerDay, timeoutMs = 120_000, log }) {
  const usedToday = () => settingsRepo.getInternal(dayKey(http.now())) ?? 0;
  const count = () => settingsRepo.setInternal(dayKey(http.now()), usedToday() + 1);

  return {
    usedToday,
    models: () => [...models],
    /**
     * @param {{ system: string, user: string, schema: object, name?: string }} p
     * @returns {Promise<{ content: string, model: string }>}
     */
    async chatJson({ system, user, schema, name = 'answer' }) {
      if (!key) throw new LlmUnavailableError('нет OPENROUTER_API_KEY');
      const errors = [];
      for (const model of models) {
        if (usedToday() >= maxPerDay)
          throw new LlmUnavailableError(`дневной лимит запросов OpenRouter (${maxPerDay}) исчерпан`);
        count();
        try {
          const r = await http.json(OPENROUTER_URL, {
            source: 'openrouter',
            method: 'POST',
            timeoutMs,
            retries: 0, // при сбое сразу следующая модель, а не повтор той же (экономия дневного лимита)
            headers: { authorization: `Bearer ${key}`, 'x-title': 'StakeDao Yield Advisor' },
            body: {
              model,
              temperature: 0,
              messages: [
                { role: 'system', content: system },
                { role: 'user', content: user },
              ],
              response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
            },
          });
          const content = r.data?.choices?.[0]?.message?.content;
          if (r.data?.error || typeof content !== 'string' || !content.trim()) {
            throw new Error(`ответ без содержимого: ${JSON.stringify(r.data?.error ?? {}).slice(0, 160)}`);
          }
          return { content, model };
        } catch (e) {
          errors.push(`${model}: ${String(e?.message ?? e).slice(0, 160)}`);
          log?.warn(
            { model, err: String(e?.message ?? e).slice(0, 200) },
            'модель OpenRouter недоступна, пробую следующую',
          );
        }
      }
      throw new LlmUnavailableError(`все модели недоступны — ${errors.join('; ')}`);
    },
  };
}
