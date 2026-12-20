import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import { getCachedAny, subscribe } from '@/cache/query';
import type { AiringMedia } from '@/utils/episodeAlerts';
import { AIRING_ALERTS_NAMESPACE, airingAlertsCacheKey } from '@/utils/airingCacheKey';
import { useTitleLanguage } from '@/hooks/useDisplayTitle';
import { buildWidgetSnapshot, widgetAiringMalIds } from '@/widget/buildWidgetSnapshot';
import { isHomeWidgetAvailable, pushHomeWidgetData } from '@/widget/native';

/** Min gap between widget pushes while the app is in use (progress updates churn state). */
const PUSH_THROTTLE_MS = 15_000;
/** Short debounce so a cold start's first push includes the cached airing schedule. */
const PUSH_DEBOUNCE_MS = 2_000;

/**
 * Feeds the Android home screen widget: rebuilds its snapshot when the watchlist, continue
 * watching, vault or cached airing schedule change (throttled) and flushes on background.
 * Renders nothing; a no-op where the native module is missing (iOS, web, Expo Go).
 */
export default function HomeWidgetSync() {
  if (!isHomeWidgetAvailable()) return null;
  return <HomeWidgetSyncInner />;
}

function HomeWidgetSyncInner() {
  const watchlist = useSelector((s: RootState) => s.watchlist?.items);
  const continueEntries = useSelector((s: RootState) => s.continueWatching?.entries);
  const durationByKey = useSelector((s: RootState) => s.episodeProgress?.durationByKey);
  const vault = useSelector((s: RootState) => s.vault);
  const titleLanguage = useTitleLanguage();
  const [airingMedia, setAiringMedia] = useState<AiringMedia[] | null>(null);

  // Same key the episode-alerts sync caches under; the widget never fetches by itself.
  const airingKey = airingAlertsCacheKey(widgetAiringMalIds(watchlist));
  useEffect(() => {
    let alive = true;
    // Media from an older key is harmless: the builder only keeps shows in the current watchlist.
    if (!airingKey) return;
    getCachedAny<AiringMedia[]>(AIRING_ALERTS_NAMESPACE, airingKey)
      .then((r) => {
        if (alive && r.data) setAiringMedia(r.data);
      })
      .catch(() => {});
    const unsub = subscribe<AiringMedia[]>(AIRING_ALERTS_NAMESPACE, airingKey, (data) => {
      if (alive) setAiringMedia(data ?? null);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [airingKey]);

  const buildRef = useRef<() => string>(() => '');
  buildRef.current = () => {
    const snap = buildWidgetSnapshot({
      watchlist,
      continueEntries,
      durationByKey,
      airingMedia,
      vault,
      titleLanguage,
      now: Date.now(),
    });
    return JSON.stringify(snap);
  };

  const lastSent = useRef<{ body: string; at: number }>({ body: '', at: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useRef(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const json = buildRef.current();
    // generatedAt changes every build; compare the content only.
    const body = json.replace(/"generatedAt":\d+,?/, '');
    if (body === lastSent.current.body) return;
    lastSent.current = { body, at: Date.now() };
    void pushHomeWidgetData(json);
  }).current;

  // State changed: push now if we haven't recently, else once the throttle window ends.
  useEffect(() => {
    if (timer.current) return;
    const wait = Math.max(PUSH_DEBOUNCE_MS, lastSent.current.at + PUSH_THROTTLE_MS - Date.now());
    timer.current = setTimeout(flush, wait);
  }, [watchlist, continueEntries, durationByKey, vault, airingMedia, titleLanguage, flush]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') flush();
    });
    return () => {
      sub.remove();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [flush]);

  return null;
}
