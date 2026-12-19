import { useEffect, useState } from 'react';
import { getFillerGuide, peekFillerGuide, type FillerAnimeInput } from '@/utils/fillerList';

/**
 * Per-episode kinds string for a series (see fillerList.ts), or null while unknown / when the
 * series has no filler guide. Shared in-memory, so the list, details CTA and player agree.
 */
export function useFillerKinds(anime: FillerAnimeInput | null | undefined): string | null {
  const id = anime?.id ?? null;
  const [kinds, setKinds] = useState<string | null>(() => peekFillerGuide(id)?.kinds || null);
  useEffect(() => {
    setKinds(peekFillerGuide(id)?.kinds || null);
    if (!anime || !id) return;
    let cancelled = false;
    getFillerGuide(anime)
      .then((g) => {
        if (!cancelled) setKinds(g?.kinds || null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // The series identity is the AniList id; other fields only gate / verify the lookup.
  }, [id, anime?.episodes, anime?.status]);
  return kinds;
}
