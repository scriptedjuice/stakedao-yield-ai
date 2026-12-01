// @ts-check
// Новости без ключей: Google News RSS (поиск за N дней). Ответ — недоверенные данные: заголовки и ссылки только
// передаются модели как текст для классификации, никакие инструкции из них не исполняются.

export const NEWS_BASE = 'https://news.google.com/rss/search';

/** URL поиска Google News за последние days дней (английская редакция — больше крипто-СМИ). */
export function buildNewsUrl(query, days) {
  const u = new URL(NEWS_BASE);
  u.searchParams.set('q', `${query} when:${days}d`);
  u.searchParams.set('hl', 'en-US');
  u.searchParams.set('gl', 'US');
  u.searchParams.set('ceid', 'US:en');
  return u.toString();
}

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'" };
const decode = (s) =>
  String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(amp|lt|gt|quot|#39|apos);/g, (m) => ENT[m] ?? m)
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/<[^>]+>/g, '')
    .trim();
const tag = (item, name) => {
  const m = item.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : '';
};

/**
 * RSS → [{date: 'YYYY-MM-DD', ts, title, url, source}], новые сначала. Некорректный XML → [].
 * @param {string} xml @param {{ sinceSec?: number, limit?: number }} [opts]
 */
export function parseGoogleNewsRss(xml, { sinceSec = 0, limit = 50 } = {}) {
  const items = String(xml ?? '').match(/<item>[\s\S]*?<\/item>/g) ?? [];
  const out = [];
  for (const it of items) {
    const url = tag(it, 'link');
    const ts = Math.floor(Date.parse(tag(it, 'pubDate')) / 1000);
    if (!/^https:\/\//.test(url) || !Number.isFinite(ts) || ts < sinceSec) continue;
    out.push({
      date: new Date(ts * 1000).toISOString().slice(0, 10),
      ts,
      title: tag(it, 'title').slice(0, 200),
      url,
      source: tag(it, 'source').slice(0, 60),
    });
  }
  out.sort((a, b) => b.ts - a.ts);
  return out.slice(0, limit);
}

/** @param {{ text: Function, now: () => number }} http */
export async function fetchNews(http, query, { days = 14, limit = 5 } = {}) {
  const r = await http.text(buildNewsUrl(query, days), { source: 'news', timeoutMs: 30_000, retries: 1 });
  return parseGoogleNewsRss(r.data, { sinceSec: http.now() - days * 86_400, limit });
}
