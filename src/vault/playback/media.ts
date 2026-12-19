/**
 * Uncached AniList lookup of the titles/synonyms a provider needs. Deliberately not routed through
 * cachedQuery (persistent caches would keep vault responses outside the encrypted store).
 */
import { anilistGraphql } from '@/cache/anilistGraphql';
import { stripDescription } from '@/discover/queries';
import { buildTitleCandidates } from './titles';

const MEDIA_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: ANIME) {
      id idMal
      title { english romaji native }
      synonyms episodes seasonYear format
      coverImage { large }
      description(asHtml: false)
    }
  }
`;

export interface VaultMediaInfo {
  anilistId: number;
  malId: number | null;
  titles: string[];
  display: string;
  cover: string;
  episodes: number | null;
  seasonYear: number | null;
  format: string | null;
  description: string;
}

export function normalizeMediaInfo(m: any, hint?: string | null): VaultMediaInfo | null {
  if (!m || typeof m.id !== 'number') return null;
  const titles = buildTitleCandidates({
    english: m.title?.english,
    romaji: m.title?.romaji,
    native: m.title?.native,
    synonyms: m.synonyms,
    hint,
  });
  if (!titles.length) return null;
  return {
    anilistId: m.id,
    malId: m.idMal ?? null,
    titles,
    display: m.title?.english || m.title?.romaji || titles[0],
    cover: m.coverImage?.large ?? '',
    episodes: m.episodes ?? null,
    seasonYear: m.seasonYear ?? null,
    format: m.format ?? null,
    description: stripDescription(m.description),
  };
}

export async function fetchVaultMediaInfo(anilistId: number, hint?: string | null): Promise<VaultMediaInfo | null> {
  const res = await anilistGraphql<any>(MEDIA_QUERY, { id: anilistId }, 'VAULT_POOL_PAGE');
  return normalizeMediaInfo(res?.data?.Media, hint);
}
