/**
 * Anime-scoped forum topic list scraped from myanimelist.net/forum/?animeid=N.
 *
 * MAL tags every thread with the anime it belongs to, so this is exact (no title guessing: a
 * "Dragon Ball" search also matches Dragon Ball Super/Z/GT threads) and it paginates (50 rows per
 * `show` offset), unlike Jikan's list endpoint which only returns the most recent handful.
 */

import type { JikanForum } from '@tutkli/jikan-ts';
import { fetchWithSourceHealth } from '@/cache/fetchWithSourceHealth';
import { decodeEntities } from '@/content/rich-text/normalize';

export type MalForumFilter = 'all' | 'episode' | 'other';

export const MAL_FORUM_PAGE_SIZE = 50;
const MAL_WEB = 'https://myanimelist.net';
const REQUEST_TIMEOUT_MS = 8_000;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function atTime(base: Date, timeText: string | undefined): Date {
  const d = new Date(base);
  const m = timeText?.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (m) {
    let h = parseInt(m[1], 10) % 12;
    if (m[3].toUpperCase() === 'PM') h += 12;
    d.setHours(h, parseInt(m[2], 10), 0, 0);
  }
  return d;
}

/**
 * MAL list dates come as "Oct 11, 2009", "Dec 3, 2026, 4:10 PM", "5 hours ago",
 * "Today, 3:12 PM" or "Yesterday, 11:12 PM". Returns an ISO string, or null when unrecognised.
 */
export function parseMalForumDate(raw: string | undefined, now: Date = new Date()): string | null {
  const s = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  let m = s.match(/^(\d+)\s+(second|minute|hour|day)s?\s+ago$/i);
  if (m) {
    const unit = { second: 1_000, minute: 60_000, hour: 3_600_000, day: 86_400_000 }[m[2].toLowerCase() as 'second'];
    return new Date(now.getTime() - parseInt(m[1], 10) * unit).toISOString();
  }
  m = s.match(/^(Today|Yesterday)(?:,\s*(.*))?$/i);
  if (m) {
    const base = new Date(now);
    if (m[1].toLowerCase() === 'yesterday') base.setDate(base.getDate() - 1);
    return atTime(base, m[2]).toISOString();
  }
  // "Oct 11, 2009" | "Dec 3, 2026 4:10 PM" | "Oct 25" (current year) | "Oct 25, 4:10 PM"
  m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?(?:,?\s*(\d{1,2}:\d{2}\s*[AP]M))?$/i);
  if (m) {
    const mon = MONTHS.indexOf(m[1].toLowerCase());
    if (mon >= 0) {
      const day = parseInt(m[2], 10);
      let year = m[3] ? parseInt(m[3], 10) : now.getFullYear();
      let d = atTime(new Date(year, mon, day, 12), m[4]);
      // Year-less dates are always in the past.
      if (!m[3] && d.getTime() > now.getTime() + 86_400_000) {
        year -= 1;
        d = atTime(new Date(year, mon, day, 12), m[4]);
      }
      return d.toISOString();
    }
  }
  return null;
}

const strip = (v: string) => decodeEntities(v.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

/** Parse one forum-list HTML page into Jikan-shaped rows (page order = MAL's activity order). */
export function parseForumListHtml(html: string, now: Date = new Date()): JikanForum[] {
  const out: JikanForum[] = [];
  if (!html || typeof html !== 'string') return out;
  const seen = new Set<number>();
  const rows = html.match(/<tr id="topicRow\d+" data-topic-id="\d+">[\s\S]*?<\/tr>/g) ?? [];
  for (const row of rows) {
    const id = parseInt(row.match(/data-topic-id="(\d+)"/)?.[1] ?? '', 10);
    if (!Number.isFinite(id) || seen.has(id)) continue;
    const title = strip(row.match(/<a href="\/forum\/\?topicid=\d+"\s*>([\s\S]*?)<\/a>/)?.[1] ?? '');
    if (!title) continue;
    seen.add(id);
    const author = row.match(/forum_postusername"><a href="\/profile\/([^"]+)"/)?.[1];
    const startedText = row.match(/class="lightLink">([^<]*)</)?.[1];
    const replies = parseInt(row.match(/<td align="center" width="75"[^>]*>\s*(\d+)\s*<\/td>/)?.[1] ?? '0', 10);
    const last = row.match(/by <a href="\/profile\/([^"]+)">[\s\S]*?&raquo;&raquo;<\/a><br>([^<]*)</);
    // Unknown dates stay empty (the UI hides them) instead of pretending to be "just now".
    const started = parseMalForumDate(startedText, now) ?? '';
    const lastAt = parseMalForumDate(last?.[2], now) ?? started;
    out.push({
      mal_id: id,
      url: `${MAL_WEB}/forum/?topicid=${id}`,
      title,
      date: started,
      author_username: author ? decodeURIComponent(author) : '',
      author_url: author ? `${MAL_WEB}/profile/${author}` : '',
      comments: Number.isFinite(replies) ? replies : 0,
      last_comment: {
        url: `${MAL_WEB}/forum/?topicid=${id}&goto=lastpost`,
        author_username: last?.[1] ? decodeURIComponent(last[1]) : '',
        author_url: '',
        date: lastAt,
      },
    } as JikanForum);
  }
  return out;
}

/**
 * One 50-row page of an anime's forum topics. Throws when the page is not a forum list at all
 * (blocked / layout change) so callers fall back instead of caching "no discussions".
 */
export async function fetchForumPageFromMal(
  malId: number,
  filter: MalForumFilter,
  page: number
): Promise<JikanForum[]> {
  const params: Record<string, string | number> = { animeid: malId };
  if (filter !== 'all') params.topic = filter;
  const offset = Math.max(0, page - 1) * MAL_FORUM_PAGE_SIZE;
  if (offset > 0) params.show = offset;
  const res = await fetchWithSourceHealth<string>(`${MAL_WEB}/forum/`, {
    source: 'mal',
    namespace: 'MAL_FORUM_TOPIC',
    params,
    timeout: REQUEST_TIMEOUT_MS,
    responseType: 'text',
    headers: { Accept: 'text/html' },
  });
  const html = typeof res.data === 'string' ? res.data : '';
  const rows = parseForumListHtml(html);
  if (rows.length === 0 && !html.includes('forum_boardrow')) {
    throw new Error('MAL forum list page not recognised');
  }
  return rows;
}
