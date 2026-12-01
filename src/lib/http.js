// @ts-check
// HTTP-клиент для внешних источников: повторы на сеть/429/5xx, таймауты, единый формат результата
// { data, source, fetched_at, status } (конституция II: у каждого значения есть источник и время).

export class SourceError extends Error {
  /** @param {string} source @param {string} message @param {{ status?: number, cause?: unknown }} [extra] */
  constructor(source, message, extra = {}) {
    super(`${source}: ${message}`, { cause: extra.cause });
    this.source = source;
    this.status = extra.status;
  }
}

const RETRIES = 4;
const pause = (attempt) => Math.min(2000 * attempt, 8000); // 2, 4, 6, 8 с

/**
 * @param {{ fetchImpl?: typeof fetch, sleep?: (ms:number)=>Promise<any>, now?: ()=>number, userAgent?: string }} [deps]
 */
export function createHttp(deps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const userAgent = deps.userAgent ?? 'stakedao-yield-ai/0.1';

  /**
   * @param {string} url
   * @param {{ source: string, timeoutMs?: number, method?: string, body?: unknown, headers?: Record<string,string>, retries?: number }} opts
   * @param {'json'|'text'} [as]
   */
  async function request(url, opts, as = 'json') {
    const { source, timeoutMs = 60_000, method = 'GET', body, headers = {}, retries = RETRIES } = opts;
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await sleep(pause(attempt));
      let res;
      try {
        res = await fetchImpl(url, {
          method,
          body: body === undefined ? undefined : JSON.stringify(body),
          headers: {
            accept: as === 'json' ? 'application/json' : '*/*',
            'user-agent': userAgent,
            ...(body ? { 'content-type': 'application/json' } : {}),
            ...headers,
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        lastErr = new SourceError(source, `сеть: ${e?.message ?? e}`, { cause: e });
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        lastErr = new SourceError(source, `HTTP ${res.status}`, { status: res.status });
        continue;
      }
      if (!res.ok) throw new SourceError(source, `HTTP ${res.status}`, { status: res.status });
      const text = await res.text();
      try {
        const out = {
          data: as === 'json' ? JSON.parse(text) : text,
          source,
          fetched_at: now(),
          status: /** @type {'ok'} */ ('ok'),
        };
        // заголовки (кредиты Enso и т.п.) — не перечисляемое поле, чтобы не попадали в снимки/логи
        Object.defineProperty(out, 'headers', { value: res.headers, enumerable: false });
        return out;
      } catch (e) {
        throw new SourceError(source, 'ответ не JSON', { cause: e });
      }
    }
    throw lastErr;
  }

  /** @param {string} url @param {Parameters<typeof request>[1]} opts */
  const json = (url, opts) => request(url, opts, 'json');
  /** Текстовый ответ (RSS/XML). @param {string} url @param {Parameters<typeof request>[1]} opts */
  const text = (url, opts) => request(url, opts, 'text');

  return { json, text, now };
}

/** @typedef {ReturnType<typeof createHttp>} Http */
