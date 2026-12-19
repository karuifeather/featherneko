import { useMemo } from 'react';
import { useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import { useImplicitTaste } from '@/hooks/useImplicitTaste';
import { summarizeTaste, type TasteSummary } from '@/discover/tasteSummary';

/** The taste profile Discover ranks with (minus the in-session part), for display. */
export function useTasteSummary(): TasteSummary & { loaded: boolean; mature: boolean } {
  const taste = useSelector((s: RootState) => s.taste);
  const mature = useSelector((s: RootState) => s.settings?.matureContent === true);
  const implicit = useImplicitTaste(mature);
  return useMemo(
    () => ({
      ...summarizeTaste({ taste, implicitVec: implicit.vec, implicitCount: implicit.count, mature }),
      loaded: implicit.loaded,
      mature,
    }),
    [taste, implicit.vec, implicit.count, implicit.loaded, mature]
  );
}
