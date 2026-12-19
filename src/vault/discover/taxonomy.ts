/**
 * Static browse taxonomy for the vault: AniList genres/tags, sorts, years. Pure.
 * Every title in the vault already carries the area's flag, so the redundant genre that
 * names it is never listed or shown (see isHiddenGenre).
 */
import type { VaultSort } from '../types';

/** AniList's genre collection (stable, tiny). The redundant flag-genre is intentionally absent. */
export const VAULT_GENRES: readonly string[] = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Fantasy',
  'Horror',
  'Mahou Shoujo',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
];

/**
 * Curated browse sections of real AniList tag names (verified against the live adult catalogue;
 * each has 20+ titles). Ordered by relevance. Section ids map to `VAULT_UI.genres.sections`.
 */
export type VaultTagSection = { id: string; tags: readonly string[] };

export const VAULT_TAG_SECTIONS: readonly VaultTagSection[] = [
  {
    id: 'relationships',
    tags: [
      'Female Harem', 'Heterosexual', 'Cheating', 'Netorare', 'Netori', 'Age Gap', 'Love Triangle',
      'Yuri', 'Boys\' Love', 'Bisexual',
    ],
  },
  {
    id: 'characters',
    tags: [
      'Large Breasts', 'Maids', 'Teacher', 'Office Lady', 'MILF', 'DILF', 'Nudity', 'Tsundere',
      'Gyaru', 'Kemonomimi', 'Nekomimi', 'Monster Girl', 'Elf', 'Succubus', 'Demons', 'Tanned Skin',
      'Flat Chest', 'Futanari', 'Twins', 'Idol', 'Cosplay',
    ],
  },
  {
    id: 'scenarios',
    tags: [
      'Virginity', 'Defloration', 'Pregnancy', 'Public Sex', 'Exhibitionism', 'Voyeur', 'Threesome',
      'Group Sex', 'Bondage', 'Femdom', 'Masturbation', 'Sex Toys', 'Tentacles', 'Lactation',
      'Hypersexuality', 'Prostitution',
    ],
  },
  {
    id: 'settings',
    tags: ['School', 'School Club', 'College', 'Work', 'Historical', 'Urban Fantasy'],
  },
  {
    id: 'stories',
    tags: [
      'Isekai', 'Magic', 'Revenge', 'Tragedy', 'Blackmail', 'Gender Bending', 'Gore', 'Body Horror',
      'Robots', 'Aliens', 'Female Protagonist', 'Male Protagonist', 'Primarily Adult Cast',
      'Primarily Female Cast', 'Ensemble Cast',
    ],
  },
] as const;

/** Generic genres that actually have 20+ titles in the catalogue; shown as a small secondary group. */
export const VAULT_BROWSE_GENRES: readonly string[] = [
  'Romance', 'Comedy', 'Fantasy', 'Drama', 'Action', 'Supernatural', 'Sci-Fi', 'Horror',
  'Adventure', 'Mahou Shoujo',
];

/** Every curated tag, in display order, de-duplicated. */
export const VAULT_CURATED_TAGS: readonly string[] = Array.from(
  new Set(VAULT_TAG_SECTIONS.flatMap((s) => s.tags))
);

/** Short curated shortcut list (search filters etc.). */
export const VAULT_POPULAR_TAGS: readonly string[] = [
  'Female Harem', 'Cheating', 'School', 'Large Breasts', 'Maids', 'Teacher', 'Office Lady', 'MILF',
  'Isekai', 'Monster Girl', 'Elf', 'Yuri', 'Age Gap', 'Tsundere', 'Cosplay', 'Gyaru', 'Succubus',
];

/**
 * Most frequent tags across a sample of cards (the "popular in this catalogue" row). Counts each
 * tag once per card, weighted lightly by rank so incidental tags lose to defining ones.
 */
export function popularTagsFromCards(
  cards: readonly { tags: readonly { name: string; rank: number }[] }[],
  limit = 14,
  minRank = 40
): string[] {
  const counts = new Map<string, number>();
  for (const c of cards) {
    const seen = new Set<string>();
    for (const t of c.tags) {
      if (t.rank < minRank || seen.has(t.name) || isHiddenGenre(t.name)) continue;
      seen.add(t.name);
      counts.set(t.name, (counts.get(t.name) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([n]) => n);
}

export const VAULT_SORTS: readonly VaultSort[] = [
  'POPULARITY_DESC',
  'SCORE_DESC',
  'TRENDING_DESC',
  'START_DATE_DESC',
];

/**
 * True for genres never listed or shown in the vault: the one that merely restates the area's
 * flag, and Ecchi (non-explicit ecchi lives in the main app: Search -> Ecchi with Mature content on).
 */
export function isHiddenGenre(g: string): boolean {
  const n = g.trim().toLowerCase();
  return n.startsWith('hent') || n === 'ecchi';
}

export function visibleGenres(genres: readonly string[]): string[] {
  return genres.filter((g) => !isHiddenGenre(g));
}

export function vaultYears(now = new Date().getFullYear(), count = 14): number[] {
  return Array.from({ length: count }, (_, i) => now - i);
}
