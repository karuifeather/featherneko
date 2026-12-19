import { useCallback, useRef } from 'react';
import { View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { usePlayerSession } from '@/context/player-session';
import { decideWatchFocus, parseWatchParams } from '@/components/player/watchNavigation';

/**
 * Thin route for the watch screen. The actual player UI lives in <PlayerHost /> (mounted once in
 * the (root) layout) so playback survives navigation and can shrink into a mini player.
 * Focusing this route expands the host; leaving it (back, or any screen pushed over it) minimizes.
 *
 * Only one instance exists (the layout marks it singular), and re-focusing it never starts a new
 * episode: only a fresh request (new launchId, or a first visit) can. See decideWatchFocus.
 */
export default function WatchEpisodeRoute() {
  const params = useLocalSearchParams<{
    malId?: string;
    episodeNumber?: string;
    resumeSeconds?: string;
    launchId?: string;
  }>();
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const { startPlayback, expand, restore, getFocusState, minimize } = usePlayerSession();
  const { malId, episodeNumber, resumeSeconds, launchId } = params;
  /** The request this route instance already handled (params stay in the route after that). */
  const consumedRef = useRef<{ launchId: string | null } | null>(null);

  useFocusEffect(
    useCallback(() => {
      const target = parseWatchParams({ malId, episodeNumber, resumeSeconds, launchId });
      const decision = decideWatchFocus({ target, ...getFocusState(), consumed: consumedRef.current });
      if (target && decision !== 'dismiss') consumedRef.current = { launchId: target.launchId };
      switch (decision) {
        case 'launch':
          if (target) startPlayback(target);
          break;
        case 'restore':
          restore();
          break;
        case 'expand':
          expand();
          break;
        case 'dismiss':
          if (routerRef.current.canGoBack()) routerRef.current.back();
          break;
      }
      return () => minimize();
    }, [malId, episodeNumber, resumeSeconds, launchId, getFocusState, startPlayback, restore, expand, minimize])
  );

  return <View style={{ flex: 1 }} />;
}
