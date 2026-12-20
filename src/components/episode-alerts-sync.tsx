import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import { runEpisodeAlertSync } from '@/utils/episodeAlertsSync';
import { recordAiredEpisodes } from '@/state/notificationsSlice';
import { useTitleLanguage } from '@/hooks/useDisplayTitle';
import { setBackgroundAlertRefresh } from '@/background/episodeAlertsTask';

/**
 * Keeps scheduled new-episode alerts in sync with the toggle, watchlist and app foreground, and
 * feeds the in-app notification inbox (bell) with episodes that aired for watching/planned shows.
 * While alerts are on, a periodic background task repeats the reconcile with the app closed.
 */
export default function EpisodeAlertsSync() {
  const dispatch = useDispatch();
  const enabled = useSelector((s: RootState) => s.settings?.newEpisodeAlerts ?? false);
  const alarm = useSelector((s: RootState) => s.settings?.alarmStyleAlerts ?? false);
  const titleLanguage = useTitleLanguage();
  const items = useSelector((s: RootState) => s.watchlist?.items);
  const lastAired = useSelector((s: RootState) => s.notifications?.lastAired);
  // Read through refs so recording an inbox item doesn't re-trigger the sync effect.
  const lastAiredRef = useRef(lastAired ?? {});
  lastAiredRef.current = lastAired ?? {};
  const itemsRef = useRef(items);
  // Hidden (private) titles never produce alerts or inbox entries.
  itemsRef.current = items?.filter((i) => !i.hidden);

  useEffect(() => {
    void setBackgroundAlertRefresh(enabled);
  }, [enabled]);

  useEffect(() => {
    const run = () =>
      void runEpisodeAlertSync(enabled, itemsRef.current, {
        style: alarm ? 'alarm' : 'quiet',
        titleLanguage,
        inbox: {
          lastAired: lastAiredRef.current,
          coverFor: (malId) => itemsRef.current?.find((i) => i.malId === malId)?.coverImage,
          record: (p) => dispatch(recordAiredEpisodes(p)),
        },
      });
    run();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') run();
    });
    return () => sub.remove();
  }, [enabled, alarm, items, dispatch, titleLanguage]);

  return null;
}
