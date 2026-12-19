import { useCallback } from 'react';
import { useSelector } from 'react-redux';
import {
  getDisplayTitle,
  normalizeTitleLanguage,
  type TitleLanguage,
  type TitleSource,
} from '@/utils/displayTitle';

/** Current preference from the store. */
export function useTitleLanguage(): TitleLanguage {
  return useSelector((s: { settings?: { titleLanguage?: unknown } }) =>
    normalizeTitleLanguage(s.settings?.titleLanguage)
  );
}

/** Convenience: returns a `(src, fallback?) => string` bound to the current preference. */
export function useDisplayTitle(): (src: TitleSource | string | null | undefined, fallback?: string) => string {
  const pref = useTitleLanguage();
  return useCallback((src, fallback) => getDisplayTitle(src, pref, fallback ?? ''), [pref]);
}
