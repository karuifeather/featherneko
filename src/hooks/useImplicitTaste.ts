import { useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import { getAnimeMedia } from '@/cache';
import { fetchCardsByIds } from '@/discover/sources';
import { buildImplicitVec, type ImplicitItem } from '@/discover/profile';
import { libraryMalIds } from '@/discover/filters';
import { MATURE_GENRE, type DiscoverCard, type Vec } from '@/discover/types';

const EMPTY_HISTORY: Record<string, number[]> = {};
const MAX_IDS = 50;

export interface ImplicitTaste {
  vec: Vec;
  /** False until the library's genres/tags have resolved (or there is nothing to resolve). */
  loaded: boolean;
  /** Library items contributing signal (after the mature filter). */
  count: number;
  /** Library malIds best-first (completed > watching > plan), mature-filtered; seed candidates. */
  seedIds: number[];
  /** All ids the user owns (watchlist incl. hidden + history), for exclusion. */
  ownedIds: Set<number>;
  /** Ids with any progress (watchlist, history, continue-watching) for the sequel rule. */
  startedIds: Set<number>;
}

/**
 * Derives a taste vector from existing slices without copying them. Hidden watchlist items are
 * included on purpose (hiding is a privacy feature, not a taste signal). Titles with the mature
 * genre only contribute when mature content is enabled.
 */
export function useImplicitTaste(mature: boolean): ImplicitTaste {
  const items = useSelector((s: RootState) => s.watchlist?.items);
  const history = useSelector((s: RootState) => s.watchHistory?.byAnime ?? EMPTY_HISTORY);
  const continueEntries = useSelector((s: RootState) => s.continueWatching?.entries);

  const weighted = useMemo(() => {
    const w = new Map<number, number>();
    for (const it of items ?? []) {
      const eps = history[String(it.malId)]?.length ?? 0;
      let weight = 0;
      switch (it.status ?? 'plan') {
        case 'completed': weight = 3; break;
        case 'watching': weight = 2 + Math.min(1.2, 0.1 * eps); break;
        case 'plan': weight = 1; break;
        case 'on_hold': weight = 1; break;
        case 'dropped': weight = eps < 3 ? -1.5 : 0; break;
      }
      if (weight !== 0) w.set(it.malId, weight);
    }
    for (const e of continueEntries ?? []) if (!w.has(e.malId)) w.set(e.malId, 2);
    return [...w.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_IDS);
  }, [items, history, continueEntries]);

  const idsKey = weighted.map(([id]) => id).join(',');
  const [cards, setCards] = useState<Map<number, Pick<DiscoverCard, 'genres' | 'tags'>>>(new Map());
  const [resolvedKey, setResolvedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!idsKey) {
      setCards(new Map());
      setResolvedKey('');
      return;
    }
    let cancelled = false;
    const ids = idsKey.split(',').map(Number);
    (async () => {
      const map = new Map<number, Pick<DiscoverCard, 'genres' | 'tags'>>();
      try {
        for (const c of await fetchCardsByIds(ids, true)) map.set(c.malId, c);
      } catch {
        /* fall through to cached genres */
      }
      // Anything the batch didn't cover (or a failed request): genres from the details cache.
      await Promise.all(
        ids
          .filter((id) => !map.has(id))
          .map(async (id) => {
            const m = await getAnimeMedia(id).catch(() => null);
            if (m?.genres?.length) map.set(id, { genres: m.genres, tags: [] });
          })
      );
      if (!cancelled) {
        setCards(map);
        setResolvedKey(idsKey);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  return useMemo(() => {
    const impl: ImplicitItem[] = [];
    const seedIds: number[] = [];
    for (const [id, weight] of weighted) {
      const c = cards.get(id);
      if (!c) continue;
      if (!mature && c.genres.includes(MATURE_GENRE)) continue;
      impl.push({ genres: c.genres, tags: c.tags.map((t) => [t.name, t.rank] as const), weight });
      if (weight > 0) seedIds.push(id);
    }
    // Watchlist ∪ history ∪ continue-watching: all of these are excluded from Discover.
    const library = libraryMalIds({
      watchlist: items ?? [],
      history,
      continueWatching: continueEntries ?? [],
    });
    return {
      loaded: resolvedKey === idsKey,
      vec: buildImplicitVec(impl),
      count: impl.length,
      seedIds,
      ownedIds: library,
      startedIds: library,
    };
  }, [weighted, cards, mature, items, history, continueEntries, resolvedKey, idsKey]);
}
