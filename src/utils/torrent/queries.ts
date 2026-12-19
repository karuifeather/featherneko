/** Build anime episode search queries for torrent indexers. */

export function buildAnimeSearchQuery(
  title: string,
  episodeNum: number,
  opts?: { dub?: boolean }
): string {
  const clean = title.trim();
  if (!clean) return '';
  const padded = String(episodeNum).padStart(2, '0');
  const dubSuffix = opts?.dub ? ' dub' : '';
  return `${clean} - ${padded}${dubSuffix}`;
}

export function buildAnimeSearchQueries(
  titleRomaji: string | null | undefined,
  titleEnglish: string | null | undefined,
  episodeNum: number,
  opts?: { dub?: boolean }
): string[] {
  const titles = [titleRomaji, titleEnglish]
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .map((t) => t.trim());
  const uniqueTitles = [...new Set(titles)];
  const queries: string[] = [];

  for (const title of uniqueTitles) {
    queries.push(buildAnimeSearchQuery(title, episodeNum, opts));
    const ep2 = String(episodeNum).padStart(2, '0');
    const ep3 = String(episodeNum).padStart(3, '0');
    queries.push(`${title} S01E${ep2}${opts?.dub ? ' dub' : ''}`);
    queries.push(`${title} ${ep2}${opts?.dub ? ' dub' : ''}`);
    queries.push(`${title} ${ep3}${opts?.dub ? ' dub' : ''}`);
  }

  return [...new Set(queries)].filter(Boolean);
}
