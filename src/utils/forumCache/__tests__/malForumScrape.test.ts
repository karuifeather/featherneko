import fs from 'fs';
import path from 'path';
import { parseForumListHtml, parseMalForumDate } from '../malForumScrape';

const html = fs.readFileSync(path.join(__dirname, 'fixtures/malForumList.html'), 'utf8');
const NOW = new Date(2026, 11, 18, 16, 0, 0);

describe('parseForumListHtml', () => {
  const rows = parseForumListHtml(html, NOW);
  it('parses rows from MAL anime-scoped forum HTML', () => {
    expect(rows.map((r) => r.mal_id)).toEqual([122698, 477891, 329971]);
    expect(rows[0].title).toBe('Dragon Ball Episode 50 Discussion');
    expect(rows[0].author_username).toBe('Scribbly');
    expect(rows[0].comments).toBe(31);
    expect(rows[0].last_comment.author_username).toBe('Sanjinosebleed');
    expect(new Date(rows[0].date).getFullYear()).toBe(2009);
    expect(NOW.getTime() - new Date(rows[0].last_comment.date).getTime()).toBe(5 * 3600_000);
  });
  it('dedupes repeated topic ids and ignores non-forum html', () => {
    expect(parseForumListHtml(html + html, NOW)).toHaveLength(3);
    expect(parseForumListHtml('<html></html>', NOW)).toEqual([]);
  });
});

describe('parseMalForumDate', () => {
  it('handles absolute, relative and today/yesterday forms', () => {
    expect(parseMalForumDate('Oct 11, 2009', NOW)).toMatch(/^2009-10-11/);
    const y = new Date(parseMalForumDate('Yesterday, 11:12 PM', NOW)!);
    expect([y.getDate(), y.getHours(), y.getMinutes()]).toEqual([17, 23, 12]);
    expect(new Date(parseMalForumDate('Today, 3:05 AM', NOW)!).getHours()).toBe(3);
    expect(new Date(parseMalForumDate('Dec 3, 2026, 4:10 PM', NOW)!).getHours()).toBe(16);
    // MAL has no comma between year and time, and omits the year for the current year.
    const a = new Date(parseMalForumDate('Dec 5, 2026 3:12 PM', NOW)!);
    expect([a.getFullYear(), a.getMonth(), a.getDate(), a.getHours(), a.getMinutes()]).toEqual([2026, 11, 5, 15, 12]);
    expect(new Date(parseMalForumDate('Oct 25', NOW)!).getFullYear()).toBe(2026);
    expect(new Date(parseMalForumDate('Dec 30', NOW)!).getFullYear()).toBe(2025);
    expect(parseMalForumDate('garbage', NOW)).toBeNull();
  });
});
