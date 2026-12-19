import { buildAnimeSearchQueries } from '@/utils/torrent/queries';
import { DEFAULT_ENABLED_PROVIDERS, getTorrentProviderSearch } from '@/utils/torrent/providers';
import type {
  AnimeEpisodeSearchInput,
  TorrentProviderId,
  TorrentResult,
  TorrentSearchPrefs,
} from '@/utils/torrent/types';
import { rankTorrentsForEpisode } from '@/utils/torrentMatcher';

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const querySearchCache = new Map<string, { expiresAt: number; results: TorrentResult[] }>();

export function clearTorrentSearchCache(): void {
  querySearchCache.clear();
}

async function searchProviderSafe(
  providerId: TorrentProviderId,
  query: string
): Promise<TorrentResult[]> {
  const search = getTorrentProviderSearch(providerId);
  if (!search) return [];
  try {
    return await search(query);
  } catch (err) {
    if (__DEV__) {
      console.warn(`[torrent] ${providerId} search failed for "${query}":`, err);
    }
    return [];
  }
}

export async function searchTorrents(query: string, prefs: TorrentSearchPrefs): Promise<TorrentResult[]> {
  const providers = prefs.enabledProviders?.length
    ? prefs.enabledProviders
    : DEFAULT_ENABLED_PROVIDERS;
  const maxPerQuery = prefs.maxResults ?? 40;
  const cacheKey = `${query.trim().toLowerCase()}::${[...providers].sort().join(',')}::${maxPerQuery}`;
  const cached = querySearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.results;
  }

  const seen = new Set<string>();
  const merged: TorrentResult[] = [];

  const results = await Promise.all(
    providers.map((providerId) => searchProviderSafe(providerId, query))
  );

  for (const batch of results) {
    for (const torrent of batch) {
      if (seen.has(torrent.hash)) continue;
      seen.add(torrent.hash);
      merged.push(torrent);
      if (merged.length >= maxPerQuery) break;
    }
    if (merged.length >= maxPerQuery) break;
  }

  if (merged.length > 0) {
    querySearchCache.set(cacheKey, { expiresAt: Date.now() + SEARCH_CACHE_TTL_MS, results: merged });
  }
  return merged;
}

export async function searchTorrentsForEpisode(
  input: AnimeEpisodeSearchInput,
  prefs: TorrentSearchPrefs
): Promise<TorrentResult[]> {
  const queries = buildAnimeSearchQueries(
    input.titleRomaji,
    input.titleEnglish,
    input.episodeNum,
    { dub: input.dub }
  );
  const seen = new Set<string>();
  const merged: TorrentResult[] = [];
  const maxResults = prefs.maxResults ?? 30;

  for (const query of queries) {
    const results = await searchTorrents(query, prefs);
    for (const torrent of results) {
      if (seen.has(torrent.hash)) continue;
      seen.add(torrent.hash);
      merged.push(torrent);
    }
    if (merged.length >= maxResults) break;
  }

  const targetTitles = [input.titleRomaji, input.titleEnglish].filter(
    (t): t is string => Boolean(t && t.trim())
  );
  return rankTorrentsForEpisode(merged, input.episodeNum, {
    ...prefs,
    targetTitles,
  }).slice(0, maxResults);
}
