// @ts-check
// ResearchSummary (data-model.md ResearchSummary.verdict, ResearchSummary.items, ResearchSummary.summary,
// ResearchSummary.cache_until). Ключ кэша — отсортированный список символов монет пула.
import { toJson, fromJson } from './index.js';

/** @param {import('./index.js').Db} db */
export function researchRepo(db) {
  const decode = (r) => (r ? { ...r, tokens: fromJson(r.tokens, []), items: fromJson(r.items, []) } : null);
  return {
    save({ tokens, verdict, items, summary, model, createdAt, cacheUntil }) {
      return Number(
        db
          .prepare(
            `INSERT INTO research_summaries (created_at, tokens, verdict, items, summary, model, cache_until)
             VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
          )
          .get(createdAt, toJson(tokens), verdict, toJson(items), summary, model ?? null, cacheUntil).id,
      );
    },
    get(id) {
      return decode(db.prepare('SELECT * FROM research_summaries WHERE id = ?').get(id));
    },
    findCached(tokens, now) {
      return decode(
        db
          .prepare(
            'SELECT * FROM research_summaries WHERE tokens = ? AND cache_until > ? ORDER BY id DESC LIMIT 1',
          )
          .get(toJson(tokens), now),
      );
    },
  };
}
