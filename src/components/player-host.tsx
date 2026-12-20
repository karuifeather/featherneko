import { useState, useEffect, useRef, useCallback, useMemo, type ComponentRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Platform,
  NativeModules,
  BackHandler,
  StatusBar,
  Animated,
  PanResponder,
  useWindowDimensions,
  Share,
} from 'react-native';
import { Image } from 'expo-image';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useRouter, useSegments } from 'expo-router';
import { NavigationBar } from 'expo-navigation-bar';
import type { Episode } from '@/types';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { useSelectedAnime } from '@/context/anime-provider';
import { useEpisodeContext } from '@/context/episode-provider';
import { usePlayerSession } from '@/context/player-session';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import VideoPlayerControls from '@/components/video-player-controls';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import {
  faChevronLeft,
  faCheck,
  faInfoCircle,
  faComment,
  faComments,
  faChevronRight,
  faPlay,
  faPause,
  faXmark,
  faThLarge,
  faAngleDown,
  faCircleExclamation,
  faShareNodes,
} from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import AnimeDetails from '@/components/anime-details';
import AnimeForum, { type AnimeForumRef } from '@/components/forum';
import { getEpisodeForumTopicId } from '@/utils/episodeForumTopic';
import { getDebridProviderMeta } from '@/utils/debrid/types';
import { DIRECT_PROVIDER_CATALOG, getDirectProviderMeta } from '@/utils/direct/providers';
import { isLocalServerAvailable } from '@/utils/localServer';
import { getTorrentProviderMeta } from '@/utils/torrent/providers';
import { useEpisodeStream } from '@/hooks/useEpisodeStream';
import { isEpisodeReleased, type ReleaseAnimeInfo } from '@/utils/episodeRelease';
import { resolveKitsuAnimeId } from '@/utils/kitsuResolver';
import { loadDetails } from '@/metadata';
import { getEpisodeByNumber } from '@/entities/kitsuEpisodePages';
import { getLocalEpisode, mergeLocalAnime } from '@/utils/localDb';
import EpisodesList from '@/components/episodes-list';
import AnimeRecommendation from '@/components/recom-grid';
import { autoTrackWatching, needsAutoTrack } from '@/state/watchlistSlice';
import { upsertContinueWatching, advanceContinueWatching } from '@/state/continueWatchingSlice';
import { markEpisodeWatched } from '@/state/watchHistorySlice';
import { runAutoDownloadAfterCompletion } from '@/downloads/autoDownloadRunner';
import type { EnqueueAnime } from '@/downloads/downloadManager';
import {
  setEpisodeProgress,
  setEpisodeDuration,
  clearEpisodeProgress,
  selectEpisodeProgress,
  selectEpisodeDuration,
  isEpisodeCompleted,
  meetsWatchThreshold,
} from '@/state/episodeProgressSlice';
import { fetchSkipSegments, type SkipSegment } from '@/utils/aniskip';
import {
  selectPlaybackPrefs,
  selectShowPlaybackOverride,
  setShowPlaybackPref,
  resetShowPlaybackPrefs,
} from '@/state/settingsSlice';
import { resolveShowPlayback } from '@/utils/showPlaybackPrefs';
import { useFillerKinds } from '@/hooks/useFillerGuide';
import { countFiller, episodeNeighbors, type FillerAnimeInput } from '@/utils/fillerList';
import { RootState } from '@/state/store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { isLikelyRdBlockedRelease } from '@/utils/torrentMatcher';
import {
  bindScopedCallbacks,
  buildEpisodeScope,
  decideInitialSeek,
  planProgressFlush,
  playerInstanceKey,
  shouldCompleteOnNext,
  type EpisodeScope,
  type NextEpisodeTrigger,
} from '@/components/player/episodeSession';
import { buildWatchHref, WATCH_ROUTE } from '@/components/player/watchNavigation';
import { titleFields, type TitleSource } from '@/utils/displayTitle';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { buildAnimeShare } from '@/utils/shareLinks';

/** Frozen identity of the episode a player instance was created for. */
type DrawerId = 'comments' | 'discussion' | 'more' | 'about';

const DRAWERS: { id: DrawerId; label: string; icon: typeof faComment }[] = [
  { id: 'comments', label: 'Comments', icon: faComment },
  { id: 'discussion', label: 'Discussion', icon: faComments },
  { id: 'more', label: 'More like this', icon: faThLarge },
  { id: 'about', label: 'About', icon: faInfoCircle },
];

/** Height of the compact "now playing" strip shown when the drawer is pulled all the way up. */
const STRIP_H = 56;

/**
 * Mounted once in the (root) layout. Renders the full watch UI while the watch route is focused
 * ("expanded") and a YouTube-style mini player over whatever screen the user navigates to
 * afterwards. The same player tree is resized between the two, so playback never restarts.
 */
const PlayerHost = () => {
  const { expanded, session } = usePlayerSession();
  if (!expanded && !session) return null;
  return <PlayerHostInner />;
};

const PlayerHostInner = () => {
  const router = useRouter();
  const dispatch = useDispatch();
  const store = useStore();
  const insets = useSafeAreaInsets();
  const { bg, cardBg, text, subtext, elevated, border, hex } = useThemeColors();
  const { expanded, session, launch, setSession, close, restoreContext } = usePlayerSession();
  const { selectedAnime: ctxAnime, setSelectedAnime } = useSelectedAnime();
  const dt = useDisplayTitle();
  const {
    selectedEpisode: ctxEpisode,
    selectedEpisodeMalId: ctxEpisodeMalId,
    setSelectedEpisode,
  } = useEpisodeContext();
  // Expanded: follow the app-wide selection. Minimized: stay on the frozen session so browsing
  // other series can't swap the stream underneath the mini player.
  // A context whose episode belongs to another series (a details page pushed over the watch screen
  // sets selectedAnime before the watch route blurs) is never followed: keep the session pair.
  const ctxConsistent =
    !ctxEpisode || (ctxAnime?.idMal != null && ctxEpisodeMalId === (ctxAnime.idMal as number));
  const followCtx = !session || (expanded && ctxConsistent);
  const selectedAnime = followCtx ? ctxAnime : session.anime;
  const selectedEpisode = followCtx ? ctxEpisode : session.episode;
  const selectedEpisodeMalId = followCtx ? ctxEpisodeMalId : session.malId;
  const params = useMemo(
    () => ({
      malId: launch ? String(launch.malId) : undefined,
      episodeNumber: launch ? String(launch.episodeNumber) : undefined,
      resumeSeconds: launch?.resumeSeconds != null ? String(launch.resumeSeconds) : undefined,
    }),
    [launch]
  );
  // Resume position / duration are read under the same identity progress is written under
  // (the episode's own series first; see buildEpisodeScope).
  const progressMalId = (selectedEpisodeMalId ?? (selectedAnime?.idMal as number | undefined)) || null;
  const selectedEpisodeNumber = selectedEpisode?.attributes?.number ?? null;
  const resumeSeconds = useSelector((state: RootState) =>
    progressMalId != null && selectedEpisodeNumber != null
      ? selectEpisodeProgress(state, progressMalId, selectedEpisodeNumber)
      : 0
  );
  const storedDuration = useSelector((state: RootState) =>
    progressMalId != null && selectedEpisodeNumber != null
      ? selectEpisodeDuration(state, progressMalId, selectedEpisodeNumber)
      : 0
  );
  const selectedEpisodeWatched = useSelector((state: RootState) =>
    progressMalId != null && selectedEpisodeNumber != null
      ? (state.watchHistory?.byAnime?.[String(progressMalId)] ?? []).includes(selectedEpisodeNumber)
      : false
  );
  const selectedEpisodeWatchedRef = useRef(false);
  selectedEpisodeWatchedRef.current = selectedEpisodeWatched;
  const playbackPrefs = useSelector(selectPlaybackPrefs);
  // Per-show playback overrides (speed, subtitles, quality, audio, auto-skip) for this anime.
  const showMalId = (selectedAnime?.idMal as number | undefined) ?? null;
  const showOverride = useSelector((state: RootState) => selectShowPlaybackOverride(state, showMalId));
  const globalPreferSub = useSelector((state: RootState) => state.settings?.torrentPrefs?.preferSub ?? true);
  const showPlayback = useMemo(
    () => resolveShowPlayback(playbackPrefs, globalPreferSub, showOverride),
    [playbackPrefs, globalPreferSub, showOverride]
  );
  const saveShowPref = useCallback(
    (patch: Parameters<typeof setShowPlaybackPref>[0]['patch']) => {
      if (showMalId) dispatch(setShowPlaybackPref({ malId: showMalId, patch }));
    },
    [showMalId, dispatch]
  );
  const preferredDirectProvider = useSelector(
    (state: RootState) => state.settings?.directPrefs?.preferredProvider
  );
  const resumeSecondsRef = useRef(0);
  resumeSecondsRef.current = resumeSeconds;
  const durationRef = useRef(0);
  durationRef.current = storedDuration;

  // Hide Android nav bar while the watch UI is expanded; restore for the mini player / other screens.
  // User can swipe from bottom to reveal. Native immersive module is the fallback.
  useEffect(() => {
    if (Platform.OS !== 'android' || !expanded) return;
    const applyHidden = () => {
      NavigationBar.setHidden(true);
      if (NativeModules.ImmersiveMode?.setImmersiveMode) {
        NativeModules.ImmersiveMode.setImmersiveMode(true);
      }
    };
    const frameId = requestAnimationFrame(() => applyHidden());
    return () => {
      cancelAnimationFrame(frameId);
      NavigationBar.setHidden(false);
      if (NativeModules.ImmersiveMode?.setImmersiveMode) {
        NativeModules.ImmersiveMode.setImmersiveMode(false);
      }
    };
  }, [expanded]);

  // ---- Fullscreen: owned here (not by the player) so it survives per-episode player remounts. ----
  const [playerFullscreen, setPlayerFullscreen] = useState(false);
  // Mini player: mirrors the player's play state and drives its play/pause toggle.
  const [miniPlaying, setMiniPlaying] = useState(true);
  const miniControllerRef = useRef<{ toggle: () => void } | null>(null);
  const segments = useSegments() as string[];
  const onTabs = segments.includes('(tabs)');
  const edgeInsets = useEdgeToEdgeInsets();
  // Inline player box follows the video's real ratio (4:3 shows etc.), clamped so the
  // controls and the content below stay usable.
  const [playerAspect, setPlayerAspect] = useState(16 / 9);
  const handleAspectRatio = useCallback((r: number) => {
    setPlayerAspect(Math.min(Math.max(r, 4 / 3), 21 / 9));
  }, []);
  const fullscreenTouchedRef = useRef(false);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (!fullscreenTouchedRef.current) {
      if (!playerFullscreen) return;
      fullscreenTouchedRef.current = true;
    }
    if (playerFullscreen) {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
      StatusBar.setHidden(true, 'fade');
      if (Platform.OS === 'android') {
        NavigationBar.setHidden(true);
        NativeModules.ImmersiveMode?.setImmersiveMode?.(true);
      }
    } else {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      StatusBar.setHidden(false, 'fade');
    }
  }, [playerFullscreen]);
  // Leaving the expanded UI (back / pushing another screen): drop fullscreen, release the
  // orientation lock and show the status bar again.
  useEffect(() => {
    if (expanded) return;
    if (Platform.OS === 'web') return;
    setPlayerFullscreen(false);
    if (fullscreenTouchedRef.current) {
      fullscreenTouchedRef.current = false;
      ScreenOrientation.unlockAsync().catch(() => {});
    }
    StatusBar.setHidden(false, 'fade');
  }, [expanded]);
  // Hardware back exits fullscreen first.
  useEffect(() => {
    if (!playerFullscreen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setPlayerFullscreen(false);
      return true;
    });
    return () => sub.remove();
  }, [playerFullscreen]);

  const [localEpisodePoster, setLocalEpisodePoster] = useState<{ thumbnail?: string; image?: string } | null>(null);
  // Bottom drawer (comments / discussion / more like this / about). It snaps right under the
  // video and can be pulled all the way up; the video keeps playing, collapsed to a top strip.
  const { height: winH, width: winW } = useWindowDimensions();
  const [drawer, setDrawer] = useState<DrawerId | null>(null);
  const [drawerFull, setDrawerFull] = useState(false);
  const drawerY = useRef(new Animated.Value(winH)).current;

  const handleEpisodePoster = useCallback((imageUrl: string) => {
    setLocalEpisodePoster((prev) => ({ ...prev, thumbnail: prev?.thumbnail, image: imageUrl }));
  }, []);

  // Hard guard: never resolve streams for an episode that has not aired (deep links, Continue
  // Watching and stale context can all land here). A null episode keeps the hook idle.
  const episodeReleased = isEpisodeReleased(
    selectedAnime as ReleaseAnimeInfo | null,
    selectedEpisode?.attributes?.number,
    selectedEpisode?.attributes?.airdate
  );
  const {
    activeEngine,
    debridProvider,
    effectiveDebridToken,
    kuhiApiUrl,
    torrentPrefs,
    directProviderOverride,
    loading,
    resolvingProvider,
    streamError,
    sources,
    subtitles,
    availableStreams,
    selectedStreamIndex,
    headers,
    episodeImage,
    loadingMessage,
    activeSourceLabel,
    fallbackNote,
    playbackHint,
    reloadNonce,
    setPictureInPictureActive,
    reportPlaybackError,
    reportPlaybackStarted,
    torrentStatus,
    setSelectedTorrent,
    torrentResults,
    sourceDrawerVisible,
    setSourceDrawerVisible,
    torrentSearchLoading,
    retryCurrent,
    switchEngine,
    pickDirectProvider,
    selectDirectSourceIndex,
  } = useEpisodeStream({
    anime: selectedAnime,
    episode: episodeReleased ? selectedEpisode : null,
    onEpisodePoster: handleEpisodePoster,
  });
  /** When opening from Continue Watching (URL params), we fetch anime + episode and set context. */
  const hasResumeParams =
    params.malId != null &&
    params.episodeNumber != null &&
    Number.isInteger(Number(params.malId)) &&
    Number(params.malId) >= 1 &&
    Number.isInteger(Number(params.episodeNumber)) &&
    Number(params.episodeNumber) >= 1;
  const [loadingResumeParams, setLoadingResumeParams] = useState(() => hasResumeParams);
  // A new launch while this host is already mounted (mini player showing): show the loader on the
  // very first render of the launch instead of one frame of the previous/other series.
  const [seenLaunchToken, setSeenLaunchToken] = useState(launch?.token);
  if (launch?.token !== seenLaunchToken) {
    setSeenLaunchToken(launch?.token);
    setLoadingResumeParams(hasResumeParams);
  }
  const [resumeFromParamsError, setResumeFromParamsError] = useState<string | null>(null);

  // Sync resume time from URL params into store so player can seek
  useEffect(() => {
    const malId = params.malId != null ? Number(params.malId) : NaN;
    const episodeNumber = params.episodeNumber != null ? Number(params.episodeNumber) : NaN;
    const seconds = params.resumeSeconds != null ? Number(params.resumeSeconds) : 0;
    if (!Number.isInteger(malId) || malId < 1 || !Number.isInteger(episodeNumber) || episodeNumber < 1) return;
    dispatch(setEpisodeProgress({ malId, episodeNumber, seconds }));
  }, [params, dispatch]);

  // Open from Continue Watching: fetch anime + episode by URL params and set context.
  // Only depend on params so we don't re-run when setSelectedAnime/setSelectedEpisode trigger re-renders (avoids race and loading stuck).
  useEffect(() => {
    const malIdParam = params.malId != null ? Number(params.malId) : NaN;
    const episodeNumberParam = params.episodeNumber != null ? Number(params.episodeNumber) : NaN;
    if (!Number.isInteger(malIdParam) || malIdParam < 1 || !Number.isInteger(episodeNumberParam) || episodeNumberParam < 1) {
      setLoadingResumeParams(false);
      return;
    }
    // The episode must belong to this anime too: comparing only the episode number let another
    // series' Ep 1 (left in context) play under this series' page.
    const alreadyMatching =
      selectedAnime?.idMal === malIdParam &&
      selectedEpisodeMalId === malIdParam &&
      selectedEpisode?.attributes?.number === episodeNumberParam;
    if (alreadyMatching) {
      setLoadingResumeParams(false);
      setResumeFromParamsError(null);
      return;
    }

    let cancelled = false;
    setResumeFromParamsError(null);
    setLoadingResumeParams(true);
    // Drop any episode left over from a different series right away, so the stream hook never
    // runs on a mismatched anime/episode pair while we fetch the right one.
    if (selectedEpisodeMalId !== malIdParam) setSelectedEpisode(null);

    (async () => {
      try {
        // Cached details (stable + volatile segments) first; a miss is one source-health aware request
        // that also seeds the cache for the details screen.
        // Through the metadata repository: during an AniList outage this is the Jikan / Kitsu
        // record (AniList id mapped from the MAL id), so resuming still works.
        const anime = ((await loadDetails(malIdParam))?.legacy ?? null) as Record<string, any> | null;
        if (cancelled) return;
        if (!anime) {
          setResumeFromParamsError('Could not load anime.');
          return;
        }
        // Keep the richer anime already in context (e.g. coming from details) instead of the slim resume query.
        if (selectedAnime?.idMal !== malIdParam) setSelectedAnime(anime);

        const kitsuResult = await resolveKitsuAnimeId({
          idMal: malIdParam,
          anilistId: (anime?.id as number) ?? null,
          titleEnglish: anime?.title?.english ?? null,
          titleRomaji: anime?.title?.romaji ?? null,
        });
        if (cancelled) return;
        if (!kitsuResult) {
          setResumeFromParamsError('Could not find episode.');
          return;
        }
        // Cached Kitsu page / entity store first; at most one conditional page request on a miss.
        const episode = await getEpisodeByNumber({
          malId: malIdParam,
          episodeNumber: episodeNumberParam,
          info: {
            status: (anime?.status as string | undefined) ?? null,
            nextAiringAt: (anime?.nextAiringEpisode as { airingAt?: number } | null | undefined)?.airingAt ?? null,
          },
          resolveKitsuId: async () => kitsuResult.kitsuId,
        });
        if (cancelled) return;
        if (!episode) {
          setResumeFromParamsError('Could not find episode.');
          return;
        }
        setSelectedEpisode(episode, malIdParam);
      } catch (e) {
        if (cancelled) return;
        if (__DEV__) console.warn('Resume from params failed', e);
        setResumeFromParamsError('Failed to load. Try again.');
      } finally {
        if (!cancelled) setLoadingResumeParams(false);
      }
    })();
    return () => { cancelled = true; };
    // Intentionally omit selectedAnime/selectedEpisode so we don't re-run when we set them during fetch (avoids duplicate fetches and stuck loading).
  }, [params, setSelectedAnime, setSelectedEpisode]);
  // (selectedAnime / selectedEpisode / selectedEpisodeMalId are read at run time on purpose.)

  const [episodeForumTopicId, setEpisodeForumTopicId] = useState<number | null>(null);
  const [hasPlayStarted, setHasPlayStarted] = useState(false);
  const [playerOverlayVisible, setPlayerOverlayVisible] = useState(true);
  const playerOverlayHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playerContainerRef = useRef<ComponentRef<typeof View>>(null);
  const [episodeForumResolved, setEpisodeForumResolved] = useState(false);

  useEffect(() => {
    setHasPlayStarted(false);
    setPlayerOverlayVisible(true);
    if (playerOverlayHideTimerRef.current) {
      clearTimeout(playerOverlayHideTimerRef.current);
      playerOverlayHideTimerRef.current = null;
    }
  }, [selectedEpisode?.id, sources?.[0]?.url, activeEngine]);

  // Keep the frozen session in step with what is playing while the watch UI is expanded.
  useEffect(() => {
    if (!expanded) return;
    if (!ctxAnime || !ctxEpisode || ctxEpisodeMalId == null) return;
    if (ctxEpisodeMalId !== (ctxAnime.idMal as number)) return;
    if (session && session.anime === ctxAnime && session.episode === ctxEpisode) return;
    setSession({ anime: ctxAnime, episode: ctxEpisode, malId: ctxEpisodeMalId });
  }, [expanded, ctxAnime, ctxEpisode, ctxEpisodeMalId, session, setSession]);

  // A minimized player that has nothing to play (stream failed / no episode) has no business
  // lingering as a mini player.
  const miniDead =
    !expanded && !loading && !resolvingProvider && (!sources?.length || !!streamError);
  useEffect(() => {
    if (miniDead) close();
  }, [miniDead, close]);

  // Merge anime into local DB when we have it (fill gaps over time from any source)
  useEffect(() => {
    if (!selectedAnime?.idMal) return;
    const malId = selectedAnime.idMal as number;
    const cover = (selectedAnime.coverImage as { large?: string })?.large;
    const titleObj = selectedAnime.title as { romaji?: string; english?: string } | undefined;
    const title = titleObj?.romaji ?? titleObj?.english;
    mergeLocalAnime(malId, {
      coverImage: cover ?? undefined,
      title: title ?? undefined,
      bannerImage: (selectedAnime.bannerImage as string) ?? undefined,
      status: (selectedAnime.status as string) ?? undefined,
      episodeCount: (selectedAnime.episodes as number) ?? undefined,
    }).catch(() => {});
  }, [selectedAnime]);

  // Load local episode for poster: prefer cached Kitsu thumbnail
  useEffect(() => {
    if (!selectedAnime?.idMal || selectedEpisode?.attributes?.number == null) {
      setLocalEpisodePoster(null);
      return;
    }
    let cancelled = false;
    getLocalEpisode(selectedAnime.idMal as number, selectedEpisode.attributes.number).then((ep) => {
      if (!cancelled && ep) {
        setLocalEpisodePoster({ thumbnail: ep.thumbnail, image: ep.image });
      } else if (!cancelled) {
        setLocalEpisodePoster(null);
      }
    });
    return () => { cancelled = true; };
  }, [selectedAnime?.idMal, selectedEpisode?.attributes?.number]);

  useEffect(() => {
    if (!selectedAnime?.idMal || !selectedEpisode?.attributes?.number) {
      setEpisodeForumTopicId(null);
      setEpisodeForumResolved(false);
      return;
    }
    let cancelled = false;
    setEpisodeForumResolved(false);
    // Only the episode AniList says is airing next has a known airing time; earlier ones have aired.
    const nextAiring = (selectedAnime as { nextAiringEpisode?: { episode?: number; airingAt?: number } })
      .nextAiringEpisode;
    const airingAtSec =
      nextAiring?.episode === selectedEpisode.attributes.number ? nextAiring?.airingAt ?? null : null;
    getEpisodeForumTopicId(
      selectedAnime.idMal as number,
      selectedEpisode.attributes.number,
      airingAtSec
    )
      .then((topicId) => {
        if (!cancelled) setEpisodeForumTopicId(topicId);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setEpisodeForumResolved(true);
      });
    return () => { cancelled = true; };
  }, [selectedAnime?.idMal, selectedEpisode?.attributes?.number]);

  // Continue Watching registration happens in saveProgress once the episode has actually been
  // watched for a bit (meetsWatchThreshold), so sampling an episode doesn't fill the row.

  // ---- Next episode (prefetched from Kitsu so we can autoplay / show "Next episode") ----
  // With "Skip filler episodes" on, "next" is the next non-filler episode (animefillerlist.com).
  const fillerKinds = useFillerKinds(selectedAnime as FillerAnimeInput | null);
  const skipFillerKinds = playbackPrefs.skipFiller ? fillerKinds : null;
  const [nextEpisode, setNextEpisode] = useState<Episode | null>(null);
  // Previous episode (same source and filler rules), for the in-player Previous button.
  const [prevEpisode, setPrevEpisode] = useState<Episode | null>(null);
  useEffect(() => {
    setNextEpisode(null);
    setPrevEpisode(null);
    const malId = selectedAnime?.idMal as number | undefined;
    const epNum = selectedEpisode?.attributes?.number;
    if (!selectedAnime || !malId || epNum == null) return;
    const total = selectedAnime.episodes as number | null | undefined;
    const { prev, next } = episodeNeighbors(epNum, total, skipFillerKinds);
    let cancelled = false;
    const load = async (target: number, apply: (ep: Episode) => void) => {
      try {
        // Cached page / entity store first: no request (and no id resolution) when it covers target.
        const ep = await getEpisodeByNumber({
          malId,
          episodeNumber: target,
          info: {
            status: (selectedAnime.status as string | undefined) ?? null,
            nextAiringAt:
              (selectedAnime.nextAiringEpisode as { airingAt?: number } | null | undefined)?.airingAt ?? null,
          },
          resolveKitsuId: async () => {
            const kitsu = await resolveKitsuAnimeId({
              idMal: malId,
              anilistId: (selectedAnime.id as number) ?? null,
              titleEnglish: selectedAnime.title?.english ?? null,
              titleRomaji: selectedAnime.title?.romaji ?? null,
            });
            return kitsu?.kitsuId ?? null;
          },
          priority: 'background',
        });
        if (
          !cancelled &&
          ep &&
          ep.attributes?.number === target &&
          isEpisodeReleased(selectedAnime as ReleaseAnimeInfo, ep.attributes.number, ep.attributes.airdate)
        ) {
          apply(ep);
        }
      } catch {
        // no episode info; the player simply hides / disables the button
      }
    };
    if (next != null) void load(next, setNextEpisode);
    if (prev != null) void load(prev, setPrevEpisode);
    return () => {
      cancelled = true;
    };
  }, [selectedAnime?.idMal, selectedEpisode?.id, skipFillerKinds]);
  const curEpNum = selectedEpisode?.attributes?.number ?? null;
  const nextNum = nextEpisode?.attributes?.number ?? null;
  const skippedFillerCount =
    skipFillerKinds && curEpNum != null && nextNum != null ? countFiller(skipFillerKinds, curEpNum + 1, nextNum - 1) : 0;

  // ---- Skip intro / outro / recap (AniSkip) ----
  const [skipSegments, setSkipSegments] = useState<SkipSegment[]>([]);
  const [skipSegmentsResolved, setSkipSegmentsResolved] = useState(false);
  useEffect(() => {
    setSkipSegments([]);
    setSkipSegmentsResolved(false);
    const malId = selectedAnime?.idMal as number | undefined;
    const epNum = selectedEpisode?.attributes?.number;
    if (!malId || epNum == null) return;
    let cancelled = false;
    fetchSkipSegments(malId, epNum)
      .then((segs) => {
        if (!cancelled) setSkipSegments(segs);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setSkipSegmentsResolved(true);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedAnime?.idMal, selectedEpisode?.id]);

  const completedKeyRef = useRef<string | null>(null);

  // Frozen per-episode scope. Each player instance (keyed by episode id) receives callbacks bound
  // to its own scope, so an outgoing player's late flush can never write into the new episode.
  // Use the episode's own anime, not selectedAnime: another details page can swap selectedAnime
  // while this player is still mounted underneath, which used to file this episode's progress
  // under the wrong series (and made unrelated shows show "Resume Ep 1").
  const episodeScope = useMemo<EpisodeScope | null>(
    () =>
      buildEpisodeScope({
        episodeMalId: selectedEpisodeMalId,
        animeMalId: selectedAnime?.idMal as number | undefined,
        episodeNumber: selectedEpisode?.attributes?.number,
        episodeId: selectedEpisode?.id,
      }),
    [selectedEpisodeMalId, selectedAnime?.idMal, selectedEpisode?.attributes?.number, selectedEpisode?.id]
  );
  const currentScopeKeyRef = useRef<string | null>(null);
  currentScopeKeyRef.current = episodeScope?.key ?? null;
  const isCurrentScope = (scope: EpisodeScope) => currentScopeKeyRef.current === scope.key;

  /** Episode finished (>= completion threshold or ended): mark watched, advance Continue Watching. */
  const completeEpisode = useCallback(
    (scope: EpisodeScope) => {
      if (completedKeyRef.current === scope.key) return;
      completedKeyRef.current = scope.key;
      dispatch(markEpisodeWatched({ malId: scope.malId, episodeNumber: scope.episodeNumber, at: Date.now() }));
      // nextEpisode / total describe the *selected* episode; only advance for that one.
      if (currentScopeKeyRef.current !== scope.key) return;
      const total = selectedAnime?.episodes as number | null | undefined;
      if (nextEpisode?.attributes?.number != null) {
        dispatch(
          advanceContinueWatching({
            malId: scope.malId,
            next: { episodeNumber: nextEpisode.attributes.number, episodeId: nextEpisode.id },
          })
        );
        // Opt-in: queue the next episode for offline viewing (nextEpisode is only set once aired).
        if (selectedAnime && (selectedAnime.idMal as number | undefined) === scope.malId) {
          void runAutoDownloadAfterCompletion({
            anime: selectedAnime as EnqueueAnime,
            finished: { malId: scope.malId, episodeNumber: scope.episodeNumber },
            next: {
              episodeNumber: nextEpisode.attributes.number,
              aired: true,
              title: nextEpisode.attributes.canonicalTitle,
            },
          });
        }
      } else if (total && scope.episodeNumber >= total) {
        dispatch(advanceContinueWatching({ malId: scope.malId, next: null }));
      }
    },
    [selectedAnime, nextEpisode, dispatch]
  );

  const saveProgress = useCallback(
    (scope: EpisodeScope, currentTimeSeconds: number, playerDurationSeconds: number) => {
      const duration =
        playerDurationSeconds > 0 ? playerDurationSeconds : isCurrentScope(scope) ? durationRef.current : 0;
      // The position always goes to the flushing player's own episode. A flush from a player whose
      // episode is no longer selected (or whose series was swapped) records only that.
      const plan = planProgressFlush({
        scope,
        currentScopeKey: currentScopeKeyRef.current,
        contextAnimeMalId: (selectedAnime?.idMal as number | undefined) ?? null,
        seconds: currentTimeSeconds,
        duration,
        isCompleted: isEpisodeCompleted,
        meetsThreshold: meetsWatchThreshold,
      });
      dispatch(setEpisodeProgress(plan.progress));
      if (plan.outcome === 'own-position-only' || !selectedAnime) return;
      const coverImage = (selectedAnime.coverImage as { large?: string })?.large ?? '';
      const titles = titleFields(selectedAnime.title);
      // Series watched past the threshold show up in the Watchlist as Watching (not if removed).
      if (
        (isEpisodeCompleted(currentTimeSeconds, duration) || meetsWatchThreshold(currentTimeSeconds, duration)) &&
        needsAutoTrack((store.getState() as { watchlist?: Parameters<typeof needsAutoTrack>[0] }).watchlist, scope.malId)
      ) {
        dispatch(
          autoTrackWatching({
            malId: scope.malId,
            anilistId: (selectedAnime.id as number) ?? 0,
            ...titles,
            coverImage,
            addedAt: Date.now(),
          })
        );
      }
      if (plan.outcome === 'complete') {
        // Completion owns the Continue Watching entry from here on.
        completeEpisode(scope);
        return;
      }
      // A few-second sample doesn't count for Continue Watching / history.
      if (plan.outcome === 'sample') return;
      dispatch(
        upsertContinueWatching({
          malId: scope.malId,
          anilistId: selectedAnime.id as number,
          ...titles,
          coverImage,
          episodeNumber: scope.episodeNumber,
          episodeId: scope.episodeId,
          lastWatchedAt: Date.now(),
          progressSeconds: currentTimeSeconds,
        })
      );
    },
    [selectedAnime, dispatch, store, completeEpisode]
  );

  const saveDuration = useCallback(
    (scope: EpisodeScope, seconds: number) => {
      if (!(seconds > 0) || !Number.isFinite(seconds)) return;
      if (isCurrentScope(scope)) durationRef.current = seconds;
      dispatch(
        setEpisodeDuration({ malId: scope.malId, episodeNumber: scope.episodeNumber, seconds })
      );
    },
    [dispatch]
  );

  // Callbacks bound to the frozen scope of the episode the current player was mounted for.
  const scopedPlayerCallbacks = useMemo(() => {
    if (!episodeScope) return null;
    return bindScopedCallbacks(episodeScope, {
      onProgress: saveProgress,
      onDuration: saveDuration,
      onEnded: completeEpisode,
    });
  }, [episodeScope, saveProgress, saveDuration, completeEpisode]);

  const handleNextEpisode = useCallback((trigger?: NextEpisodeTrigger) => {
    if (!nextEpisode || nextEpisode.id === selectedEpisode?.id) return;
    // Autoplay-next (episode ended) completes; a manual skip only past the completion threshold,
    // so no watched mark and no AniList/MAL progress push for an episode that was skipped.
    if (episodeScope && shouldCompleteOnNext(trigger, durationRef.current, isEpisodeCompleted)) {
      completeEpisode(episodeScope);
    }
    const malId = (selectedAnime?.idMal as number | undefined) ?? null;
    if (expanded || !selectedAnime || malId == null) {
      setSelectedEpisode(nextEpisode, malId);
    } else {
      // Minimized (e.g. autoplay-next while browsing): advance the frozen session, leave the
      // app-wide selection alone.
      setSession({ anime: selectedAnime, episode: nextEpisode, malId });
    }
  }, [nextEpisode, selectedEpisode?.id, episodeScope, completeEpisode, setSelectedEpisode, expanded, selectedAnime, setSession]);

  // Manual step back: never marks the current episode watched (its progress is flushed by the
  // outgoing player's unmount through its own frozen scope).
  const handlePreviousEpisode = useCallback(() => {
    if (!prevEpisode || prevEpisode.id === selectedEpisode?.id) return;
    const malId = (selectedAnime?.idMal as number | undefined) ?? null;
    if (expanded || !selectedAnime || malId == null) {
      setSelectedEpisode(prevEpisode, malId);
    } else {
      setSession({ anime: selectedAnime, episode: prevEpisode, malId });
    }
  }, [prevEpisode, selectedEpisode?.id, setSelectedEpisode, expanded, selectedAnime, setSession]);

  // In-player Sub/Dub: direct/kuhi only (torrent re-search would reopen the picker). Hidden when a
  // pinned direct provider can't serve dubs, unless dub is currently set (so Sub stays reachable).
  const pinnedDirectProvider = directProviderOverride ?? preferredDirectProvider ?? 'auto';
  const audioSelectable =
    activeEngine === 'kuhi' ||
    (activeEngine === 'direct' &&
      (pinnedDirectProvider === 'auto' ||
        !torrentPrefs.preferSub ||
        getDirectProviderMeta(pinnedDirectProvider)?.supportsDub !== false));

  // Resume position is frozen per (episode, stream) so live progress updates don't re-seek.
  const sourceUrlForSeek = sources?.[0]?.url;
  const seekDecision = useMemo(
    () =>
      decideInitialSeek({
        resumeSeconds: resumeSecondsRef.current,
        storedDuration: durationRef.current,
        watched: selectedEpisodeWatchedRef.current,
      }),
    // reloadNonce: a same-stream reload (after a background error) resumes from the latest position.
    [episodeScope?.key, selectedEpisode?.id, sourceUrlForSeek, reloadNonce]
  );
  const initialSeek = seekDecision.seekTo;
  // A stored position at the very end of an unwatched episode is stale (older builds leaked the
  // previous episode's end time into the next one): drop it so it can't poison later visits.
  const clearStale = seekDecision.clearStalePosition;
  useEffect(() => {
    if (clearStale && episodeScope) {
      dispatch(clearEpisodeProgress({ malId: episodeScope.malId, episodeNumber: episodeScope.episodeNumber }));
    }
  }, [clearStale, episodeScope, dispatch]);

  // On an episode switch, `sources` still holds the previous episode's stream for a render or two
  // (useEpisodeStream clears it in an effect). Don't mount the new episode's player on it.
  const prevEpisodeIdRef = useRef(selectedEpisode?.id);
  const staleSourceUrlRef = useRef<string | null>(null);
  if (prevEpisodeIdRef.current !== selectedEpisode?.id) {
    prevEpisodeIdRef.current = selectedEpisode?.id;
    staleSourceUrlRef.current = sources?.[0]?.url ?? null;
  }
  if (!sources?.length || loading || resolvingProvider || streamError) staleSourceUrlRef.current = null;
  const sourcesAreStale =
    staleSourceUrlRef.current != null && sources?.[0]?.url === staleSourceUrlRef.current;

  // Header label must reflect the provider actually playing / being fetched.
  const sourceLabel = (() => {
    if (activeEngine === 'torrent' && torrentStatus) {
      return `${activeSourceLabel ?? 'P2P'} · ${torrentStatus.numPeers}p · ${(torrentStatus.downloadRate / 1024 / 1024).toFixed(1)} MB/s`;
    }
    if (activeSourceLabel) return activeSourceLabel;
    if (resolvingProvider || loading) {
      if (activeEngine === 'direct' && directProviderOverride && directProviderOverride !== 'auto') {
        return (
          DIRECT_PROVIDER_CATALOG.find((p) => p.id === directProviderOverride)?.name ??
          directProviderOverride
        );
      }
      return 'Finding source…';
    }
    return activeEngine === 'direct'
      ? 'Direct'
      : activeEngine === 'torrent'
        ? 'Torrent P2P'
        : activeEngine === 'kuhi'
          ? 'Kuhi'
          : getDebridProviderMeta(debridProvider).name;
  })();

  // ---- Drawer geometry & gestures ----
  const playerH = winW / playerAspect;
  const attachedTop = insets.top + playerH;
  const fullTop = insets.top + STRIP_H;
  const geomRef = useRef({ attachedTop, fullTop, winH });
  geomRef.current = { attachedTop, fullTop, winH };
  const drawerBase = useRef(0);
  const drawerFullRef = useRef(false);

  const snapDrawer = useCallback(
    (to: 'attached' | 'full' | 'closed') => {
      const g = geomRef.current;
      const target = to === 'closed' ? g.winH : to === 'full' ? g.fullTop : g.attachedTop;
      drawerFullRef.current = to === 'full';
      setDrawerFull(to === 'full');
      Animated.spring(drawerY, {
        toValue: target,
        useNativeDriver: false,
        bounciness: 0,
        speed: 18,
      }).start(({ finished }) => {
        if (finished && to === 'closed') setDrawer(null);
      });
    },
    [drawerY]
  );
  const openDrawer = useCallback(
    (id: DrawerId) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      if (drawer == null) drawerY.setValue(geomRef.current.winH);
      setDrawer(id);
      snapDrawer(drawerFullRef.current ? 'full' : 'attached');
    },
    [drawer, drawerY, snapDrawer]
  );
  const drawerPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > 4,
        onPanResponderGrant: () => {
          drawerY.stopAnimation((v) => {
            drawerBase.current = v;
          });
        },
        onPanResponderMove: (_e, g) => {
          const { fullTop: ft, winH: h } = geomRef.current;
          drawerY.setValue(Math.max(ft, Math.min(h, drawerBase.current + g.dy)));
        },
        onPanResponderRelease: (_e, g) => {
          const { attachedTop: at, fullTop: ft } = geomRef.current;
          const y = drawerBase.current + g.dy;
          if (g.vy > 1.2 && y > at - 20) return snapDrawer(y > at + 40 ? 'closed' : 'attached');
          if (g.vy < -0.6) return snapDrawer('full');
          if (g.vy > 0.6) return snapDrawer(drawerFullRef.current ? 'attached' : 'closed');
          if (y > at + 90) return snapDrawer('closed');
          if (y < (at + ft) / 2) return snapDrawer('full');
          snapDrawer('attached');
        },
      }),
    [drawerY, snapDrawer]
  );
  // Keep the drawer glued under the video when its height changes (aspect ratio / rotation).
  useEffect(() => {
    if (drawer != null) drawerY.setValue(drawerFullRef.current ? fullTop : attachedTop);
  }, [attachedTop, fullTop, drawer, drawerY]);
  // New episode / series: close the drawer. Leaving the expanded UI: reset it.
  useEffect(() => {
    if (!expanded) {
      drawerY.setValue(geomRef.current.winH);
      drawerFullRef.current = false;
      setDrawerFull(false);
      setDrawer(null);
    }
  }, [expanded, drawerY]);
  // Hardware back closes the drawer before leaving the screen.
  useEffect(() => {
    if (!expanded || drawer == null || playerFullscreen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      // An open discussion thread goes back to the topic list first.
      if (drawer === 'discussion' && forumRef.current?.closeThread()) return true;
      snapDrawer('closed');
      return true;
    });
    return () => sub.remove();
  }, [expanded, drawer, playerFullscreen, snapDrawer]);

  const forumRef = useRef<AnimeForumRef>(null);
  const renderDrawerContent = () => {
    switch (drawer) {
      case 'comments':
        return (
          <AnimeForum
            key="forum-comments"
            id={selectedAnime?.idMal as number}
            filter="episode"
            initialTopicId={episodeForumTopicId ?? undefined}
            initialTopicTitle={
              selectedEpisode?.attributes?.number != null
                ? `Episode ${selectedEpisode.attributes.number} Discussion`
                : undefined
            }
            commentsMode
            threadLoading={!episodeForumResolved}
            onBrowseAll={() => setDrawer('discussion')}
            episodeNumber={selectedEpisode?.attributes?.number ?? null}
          />
        );
      case 'discussion':
        return (
          <AnimeForum
            key="forum-discussion"
            ref={forumRef}
            id={selectedAnime?.idMal as number}
            filter="all"
            initialTopicId={episodeForumTopicId ?? undefined}
            initialTopicTitle={
              selectedEpisode?.attributes?.number != null
                ? `Episode ${selectedEpisode.attributes.number} Discussion`
                : undefined
            }
            episodeNumber={selectedEpisode?.attributes?.number ?? null}
          />
        );
      case 'more':
        return <AnimeRecommendation />;
      case 'about':
        return <AnimeDetails />;
      default:
        return null;
    }
  };
  // Mini-style layout of the player: the mini bar, or the strip above a fully pulled-up drawer.
  const stripLayout = expanded && drawer != null && drawerFull && !playerFullscreen;
  const miniLike = !expanded || stripLayout;

  const posterUri =
    localEpisodePoster?.thumbnail ??
    localEpisodePoster?.image ??
    episodeImage ??
    selectedEpisode?.attributes?.thumbnail?.original ??
    (selectedAnime?.coverImage as { large?: string })?.large ??
    null;

  if (expanded && loadingResumeParams) {
    return (
      <View className={`flex-1 justify-center items-center ${bg}`} style={[StyleSheet.absoluteFill, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color={ACCENT.primary} />
        <Text className={`${subtext} mt-4`}>Loading…</Text>
      </View>
    );
  }
  if (expanded && selectedEpisode && !episodeReleased) {
    const epNum = selectedEpisode.attributes?.number;
    const nextAt = (selectedAnime?.nextAiringEpisode as { episode?: number; airingAt?: number } | null | undefined);
    const when =
      nextAt?.airingAt && nextAt.episode === epNum
        ? new Date(nextAt.airingAt * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
        : selectedEpisode.attributes?.airdate
          ? new Date(selectedEpisode.attributes.airdate).toLocaleDateString()
          : null;
    return (
      <View className={`flex-1 justify-center items-center px-6 ${bg}`} style={[StyleSheet.absoluteFill, { paddingTop: insets.top }]}>
        <Text className={`${text} text-center font-semibold`} style={{ fontSize: 17 }}>
          Episode {epNum} hasn&apos;t aired yet
        </Text>
        <Text className={`${subtext} text-center mt-2`}>
          {when ? `Expected ${when}.` : 'There is nothing to stream for this episode yet.'}
        </Text>
        <TouchableOpacity
          onPress={() => router.back()}
          className="mt-5 px-5 rounded-full bg-primary items-center justify-center"
          style={{ minHeight: 44 }}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <Text className="text-primary-foreground font-semibold">Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }
  if (expanded && params.malId && params.episodeNumber && !loadingResumeParams && resumeFromParamsError) {
    return (
      <View className={`flex-1 justify-center items-center px-6 ${bg}`} style={[StyleSheet.absoluteFill, { paddingTop: insets.top }]}>
        <Text className={`${subtext} text-center`}>{resumeFromParamsError}</Text>
        <TouchableOpacity
          onPress={() => router.back()}
          className="mt-4 px-5 rounded-full bg-primary items-center justify-center"
          style={{ minHeight: 44 }}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <Text className="text-primary-foreground font-semibold">Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const animeName = dt(selectedAnime?.title as TitleSource | undefined, 'Now playing');
  const miniBottom = (onTabs ? edgeInsets.tabBarHeight : insets.bottom) + 8;
  const expandMini = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    restoreContext();
    const ep = session?.episode.attributes?.number;
    // Identify what is playing (no launchId): the watch route only expands it, never restarts it.
    router.navigate(
      session && ep != null
        ? buildWatchHref({ malId: session.malId, episodeNumber: ep })
        : WATCH_ROUTE
    );
  };
  const miniNotReady = miniLike && (resolvingProvider || sourcesAreStale || loading || !sources?.length);

  return (
    <View
      className={expanded ? `flex-1 ${playerFullscreen ? 'bg-black' : bg}` : undefined}
      style={
        expanded
          ? [StyleSheet.absoluteFill, { paddingTop: playerFullscreen ? 0 : insets.top }]
          : [styles.miniRoot, { bottom: miniBottom, backgroundColor: hex.surface, borderColor: hex.border }]
      }
    >
      <View
        ref={playerContainerRef}
        collapsable={false}
        style={
          stripLayout
            ? [styles.stripVideo, { top: insets.top }]
            : expanded
              ? playerFullscreen
                ? styles.fsPlayerContainer
                : undefined
              : styles.miniVideo
        }
      >
        {/* Video first (YouTube-style): reserve 16:9 space so layout doesn't jump before stream loads */}
        <View
          style={
            miniLike
              ? styles.miniVideoBox
              : playerFullscreen
                ? styles.fsPlayerBox
                : { width: '100%', aspectRatio: playerAspect, backgroundColor: '#000' }
          }
        >
          {miniNotReady ? (
            <View className="flex-1 justify-center items-center">
              {posterUri ? (
                <Image cachePolicy="memory-disk" source={{ uri: posterUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
              ) : null}
              <View className="absolute inset-0 bg-black/50" />
              <ActivityIndicator size="small" color="#fff" />
            </View>
          ) : resolvingProvider || sourcesAreStale ? (
            <View className="flex-1 justify-center items-center">
              {posterUri ? (
                <Image cachePolicy="memory-disk"
                  source={{ uri: posterUri }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
              ) : null}
              <View className="absolute inset-0 bg-black/60" />
              <ActivityIndicator size="large" color="#fff" />
              <Text className="text-white mt-2 text-sm">
                {loadingMessage ?? 'Searching providers…'}
              </Text>
              <Text className="text-white/80 mt-1 text-xs">This may take a few seconds</Text>
            </View>
          ) : loading ? (
            <View className="flex-1 justify-center items-center">
              {posterUri ? (
                <Image cachePolicy="memory-disk"
                  source={{ uri: posterUri }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
              ) : null}
              <View className="absolute inset-0 bg-black/60" />
              <ActivityIndicator size="large" color="#fff" />
              <Text className="text-white mt-2 text-sm">{loadingMessage ?? 'Loading stream…'}</Text>
              <Text className="text-white/80 mt-1 text-xs">
                {activeEngine === 'torrent'
                  ? 'Streaming P2P via built-in server…'
                  : activeEngine === 'debrid'
                    ? `${getDebridProviderMeta(debridProvider).name} is preparing your stream`
                    : 'Extracting playable stream…'}
              </Text>
            </View>
          ) : sources?.length ? (
            <VideoPlayerControls
              key={playerInstanceKey(episodeScope, reloadNonce)}
              sources={sources}
              headers={headers ?? null}
              subtitles={subtitles}
              posterUri={posterUri}
              autoPlay
              onOpenSources={() => setSourceDrawerVisible(true)}
              errorHint={playbackHint}
              onRetryHint={retryCurrent}
              initialSeekToSeconds={initialSeek}
              onProgress={scopedPlayerCallbacks?.onProgress}
              onDuration={scopedPlayerCallbacks?.onDuration}
              onEnded={scopedPlayerCallbacks?.onEnded}
              miniMode={miniLike}
              onPlayingChange={setMiniPlaying}
              controllerRef={miniControllerRef}
              isFullscreen={playerFullscreen}
              onAspectRatioChange={handleAspectRatio}
              onFullscreenChange={setPlayerFullscreen}
              onNextEpisode={nextEpisode ? handleNextEpisode : undefined}
              nextEpisodeLabel={
                nextEpisode?.attributes?.number != null
                  ? `Next: Ep ${nextEpisode.attributes.number}${
                      skippedFillerCount > 0 ? ` · skips ${skippedFillerCount} filler` : ''
                    }`
                  : undefined
              }
              nextEpisodeAccessibilityLabel={
                nextEpisode?.attributes?.number != null
                  ? `Next episode, Episode ${nextEpisode.attributes.number}${
                      nextEpisode.attributes.canonicalTitle ? `: ${nextEpisode.attributes.canonicalTitle}` : ''
                    }${skippedFillerCount > 0 ? `, skipping ${skippedFillerCount} filler episodes` : ''}`
                  : undefined
              }
              onPreviousEpisode={prevEpisode ? handlePreviousEpisode : undefined}
              previousEpisodeAccessibilityLabel={
                prevEpisode?.attributes?.number != null
                  ? `Previous episode, Episode ${prevEpisode.attributes.number}${
                      prevEpisode.attributes.canonicalTitle ? `: ${prevEpisode.attributes.canonicalTitle}` : ''
                    }`
                  : undefined
              }
              autoplayNext={playbackPrefs.autoplayNext}
              skipSegments={skipSegments}
              skipSegmentsResolved={skipSegmentsResolved}
              streamOptions={availableStreams}
              activeStreamIndex={selectedStreamIndex}
              onSelectStream={selectDirectSourceIndex}
              audioPreference={showPlayback.audio}
              onChangeAudio={audioSelectable ? (audio) => saveShowPref({ audio }) : undefined}
              autoSkipSegments={showPlayback.autoSkipIntro}
              defaultPlaybackRate={showPlayback.speed}
              subtitlesDefault={showPlayback.subtitlesDefault}
              preferredSubtitle={showPlayback.subtitle}
              preferredQuality={showPlayback.preferredQuality}
              onUserChangeRate={(speed) => saveShowPref({ speed })}
              onUserChangeSubtitle={(subtitle) => saveShowPref({ subtitle })}
              onUserChangeQuality={(quality) => saveShowPref({ quality })}
              onChangeAutoSkip={showMalId ? (autoSkipIntro) => saveShowPref({ autoSkipIntro }) : undefined}
              onResetShowPrefs={
                showMalId && showOverride ? () => dispatch(resetShowPlaybackPrefs(showMalId)) : undefined
              }
              onPlaybackError={reportPlaybackError}
              onPictureInPictureChange={setPictureInPictureActive}
              controlsVisible={
                sources?.length && hasPlayStarted ? playerOverlayVisible : true
              }
              onOverlayTap={() => setPlayerOverlayVisible(false)}
              onBack={() => router.back()}
              animeTitle={
                dt(selectedAnime?.title as TitleSource | undefined) || null
              }
              episodeTitle={selectedEpisode?.attributes?.canonicalTitle ?? null}
              episodeNumber={selectedEpisode?.attributes?.number ?? null}
              onPlayStarted={() => {
                reportPlaybackStarted();
                setHasPlayStarted(true);
                setPlayerOverlayVisible(true);
                if (playerOverlayHideTimerRef.current) clearTimeout(playerOverlayHideTimerRef.current);
                playerOverlayHideTimerRef.current = setTimeout(() => {
                  playerOverlayHideTimerRef.current = null;
                  setPlayerOverlayVisible(false);
                }, 3000);
              }}
            />
          ) : sourceDrawerVisible ? (
            <View className="flex-1 justify-center items-center px-4">
              <Text className={`${subtext} text-center`}>
                {streamError ??
                  `Pick a stream source below (${
                    activeEngine === 'torrent'
                      ? 'Torrent P2P'
                      : getDebridProviderMeta(debridProvider).name
                  }).`}
              </Text>
            </View>
          ) : (
            <View className="flex-1 justify-center items-center px-4">
              <FontAwesomeIcon icon={faCircleExclamation} size={32} color={hex.textTertiary} />
              <Text className={`${subtext} text-center mt-2`}>
                {streamError ?? "Couldn't load the stream. Tap Retry or switch source."}
              </Text>
              <View className="flex-row items-center gap-3 mt-4">
                <TouchableOpacity
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    retryCurrent();
                  }}
                  className="px-5 rounded-full bg-primary items-center justify-center"
                  style={{ minHeight: 44 }}
                  accessibilityLabel={streamError ? `Retry. ${streamError}` : 'Retry loading stream'}
                  accessibilityRole="button"
                >
                  <Text className="text-primary-foreground font-semibold">Retry</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setSourceDrawerVisible(true)}
                  className={`px-5 rounded-full ${elevated} items-center justify-center`}
                  style={{ minHeight: 44 }}
                  accessibilityLabel="Choose stream source"
                  accessibilityRole="button"
                >
                  <Text className={`${text} font-semibold`}>Sources</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
          {expanded && !miniLike && fallbackNote ? (
            <View
              pointerEvents="none"
              className="absolute left-0 right-0 items-center"
              style={{ bottom: 56 }}
            >
              <View className="px-3 py-1.5 rounded-full bg-black/75">
                <Text className="text-white text-xs font-semibold" accessibilityLiveRegion="polite">
                  {fallbackNote}
                </Text>
              </View>
            </View>
          ) : null}
          {/* Back button when no sources (resolving, loading, error); player has its own back when sources loaded */}
          {expanded && !miniLike && !sources?.length ? (
            <TouchableOpacity
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                if (playerFullscreen) setPlayerFullscreen(false);
                else router.back();
              }}
              className="absolute left-2 z-10 w-10 h-10 rounded-full items-center justify-center bg-black/50"
              style={{ top: 8 }}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityLabel="Go back"
              accessibilityRole="button"
            >
              <FontAwesomeIcon icon={faChevronLeft} size={20} color="#fff" />
            </TouchableOpacity>
          ) : null}
        </View>
        {miniLike ? (
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            onPress={stripLayout ? () => snapDrawer('attached') : expandMini}
            accessibilityRole="button"
            accessibilityLabel="Expand player"
          />
        ) : null}
      </View>

      {stripLayout ? (
        <View
          pointerEvents="none"
          style={[styles.stripBg, { height: insets.top + STRIP_H, backgroundColor: hex.bg }]}
        />
      ) : null}
      {stripLayout ? (
        <View style={[styles.stripRow, { top: insets.top }]}>
          <TouchableOpacity
            style={styles.miniText}
            onPress={() => snapDrawer('attached')}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Show video"
          >
            <Text className={`${text} font-semibold text-sm`} numberOfLines={1}>
              {animeName}
            </Text>
            <Text className={`${subtext} text-xs mt-0.5`} numberOfLines={1}>
              {fallbackNote
                ? fallbackNote
                : selectedEpisode?.attributes?.number != null
                ? `Episode ${selectedEpisode.attributes.number}`
                : 'Now playing'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              miniControllerRef.current?.toggle();
            }}
            style={styles.miniBtn}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={miniPlaying ? 'Pause' : 'Play'}
          >
            <FontAwesomeIcon icon={miniPlaying ? faPause : faPlay} size={18} color={hex.text} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => snapDrawer('attached')}
            style={styles.miniBtn}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Show video"
          >
            <FontAwesomeIcon icon={faAngleDown} size={20} color={hex.textTertiary} />
          </TouchableOpacity>
        </View>
      ) : null}

      {!expanded ? (
        <>
          <TouchableOpacity
            style={styles.miniText}
            onPress={expandMini}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`Expand player. ${animeName}, episode ${selectedEpisode?.attributes?.number ?? ''}`}
          >
            <Text className={`${text} font-semibold text-sm`} numberOfLines={1}>
              {animeName}
            </Text>
            <Text className={`${subtext} text-xs mt-0.5`} numberOfLines={1}>
              {selectedEpisode?.attributes?.number != null
                ? `Episode ${selectedEpisode.attributes.number}${
                    selectedEpisode.attributes.canonicalTitle ? ` · ${selectedEpisode.attributes.canonicalTitle}` : ''
                  }`
                : 'Now playing'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              miniControllerRef.current?.toggle();
            }}
            style={styles.miniBtn}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={miniPlaying ? 'Pause' : 'Play'}
          >
            <FontAwesomeIcon icon={miniPlaying ? faPause : faPlay} size={18} color={hex.text} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              close();
            }}
            style={styles.miniBtn}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Close player"
          >
            <FontAwesomeIcon icon={faXmark} size={18} color={hex.textTertiary} />
          </TouchableOpacity>
        </>
      ) : null}

      {/* Episode title + stream source pill below player (hidden in fullscreen; the player keeps its tree position) */}
      {expanded && !playerFullscreen ? (
      <View
        className={`px-3 py-2 border-b ${border} ${cardBg} flex-row items-center justify-between gap-2`}
        accessibilityRole="summary"
        accessibilityLabel={`Episode ${selectedEpisode?.attributes?.number ?? '—'}. ${selectedEpisode?.attributes?.canonicalTitle ?? ''}`}
      >
        <Text
          className={`${text} font-semibold text-base flex-1`}
          numberOfLines={2}
          ellipsizeMode="tail"
        >
          {selectedEpisode?.attributes?.canonicalTitle
            ? `Episode ${selectedEpisode.attributes.number}: ${selectedEpisode.attributes.canonicalTitle}`
            : `Episode ${selectedEpisode?.attributes?.number ?? '—'}`}
        </Text>
        {selectedAnime?.idMal && selectedEpisode?.attributes?.number != null ? (
          <TouchableOpacity
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              // Links to the series details (a cold-started player overlay is not a safe target).
              Share.share(
                buildAnimeShare({
                  title: dt(selectedAnime.title, 'Untitled'),
                  malId: selectedAnime.idMal as number,
                  anilistId: selectedAnime.id as number | undefined,
                  episodeNumber: Number(selectedEpisode.attributes.number),
                })
              ).catch(() => {});
            }}
            hitSlop={8}
            className="px-2 py-1.5"
            accessibilityLabel="Share episode"
            accessibilityRole="button"
          >
            <FontAwesomeIcon icon={faShareNodes} size={15} color={hex.textTertiary} />
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          onPress={() => setSourceDrawerVisible(true)}
          className={`px-3 py-1.5 rounded-full ${elevated}`}
          accessibilityLabel="Change streaming source or provider"
          accessibilityRole="button"
        >
          <Text className={`${subtext} text-xs font-semibold`} numberOfLines={1}>
            {sourceLabel}
          </Text>
        </TouchableOpacity>
      </View>
      ) : null}

      {/* Series row: one tap to the detail screen of the series being watched */}
      {expanded && !playerFullscreen && selectedAnime?.idMal ? (
        <TouchableOpacity
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            router.push(`/(root)/anime/details/${selectedAnime.idMal}`);
          }}
          activeOpacity={0.7}
          className={`px-3 py-2 border-b ${border} flex-row items-center gap-3`}
          accessibilityRole="button"
          accessibilityLabel={`Open series details for ${
            dt(selectedAnime.title, 'this series')
          }`}
        >
          {(selectedAnime.coverImage as { large?: string } | undefined)?.large ? (
            <Image cachePolicy="memory-disk"
              source={{ uri: (selectedAnime.coverImage as { large?: string }).large }}
              style={{ width: 30, height: 42, borderRadius: 5 }}
              contentFit="cover"
            />
          ) : null}
          <View className="flex-1">
            <Text className={`${text} font-semibold text-sm`} numberOfLines={1}>
              {dt(selectedAnime.title, 'Series')}
            </Text>
            <Text className="text-primary text-xs font-semibold mt-0.5">Series details</Text>
          </View>
          <FontAwesomeIcon icon={faChevronRight} size={13} color={hex.textTertiary} />
        </TouchableOpacity>
      ) : null}

      {/* Unified Stream Sources & Provider Switcher Modal */}
      <Modal
        visible={expanded && sourceDrawerVisible}
        transparent
        animationType="slide"
        supportedOrientations={['portrait', 'landscape']}
        onRequestClose={() => setSourceDrawerVisible(false)}
      >
        <Pressable
          style={[styles.modalBackdrop, { paddingBottom: Math.max(40, insets.bottom) }]}
          onPress={() => setSourceDrawerVisible(false)}
        >
          <Pressable
            style={styles.modalCard}
            onPress={(e) => e.stopPropagation()}
          >
            <View className={`${cardBg} rounded-3xl overflow-hidden`} style={styles.modalCardInner}>
              <View style={[styles.modalHandle, { backgroundColor: hex.border }]} />
              <View className="flex-row items-center justify-between mb-2">
                <Text className={`${text} font-bold text-lg`}>Stream sources</Text>
                <TouchableOpacity
                  onPress={() => setSourceDrawerVisible(false)}
                  hitSlop={12}
                  className={`w-10 h-10 rounded-full items-center justify-center ${elevated}`}
                >
                  <Text className={`${text} text-xl`}>×</Text>
                </TouchableOpacity>
              </View>

              {/* Engine switcher */}
              <View className="flex-row flex-wrap gap-2 mb-3">
                <TouchableOpacity
                  onPress={() => switchEngine('direct')}
                  className={`px-3 py-1.5 rounded-full ${activeEngine === 'direct' ? 'bg-primary' : elevated}`}
                >
                  <Text className={`text-xs font-semibold ${activeEngine === 'direct' ? 'text-primary-foreground' : subtext}`}>
                    Direct (10 providers)
                  </Text>
                </TouchableOpacity>
                {isLocalServerAvailable() ? (
                  <TouchableOpacity
                    onPress={() => switchEngine('torrent')}
                    className={`px-3 py-1.5 rounded-full ${activeEngine === 'torrent' ? 'bg-primary' : elevated}`}
                  >
                    <Text className={`text-xs font-semibold ${activeEngine === 'torrent' ? 'text-primary-foreground' : subtext}`}>
                      Torrent (P2P)
                    </Text>
                  </TouchableOpacity>
                ) : null}
                {effectiveDebridToken ? (
                  <TouchableOpacity
                    onPress={() => switchEngine('debrid')}
                    className={`px-3 py-1.5 rounded-full ${activeEngine === 'debrid' ? 'bg-primary' : elevated}`}
                  >
                    <Text className={`text-xs font-semibold ${activeEngine === 'debrid' ? 'text-primary-foreground' : subtext}`}>
                      {getDebridProviderMeta(debridProvider).name}
                    </Text>
                  </TouchableOpacity>
                ) : null}
                {kuhiApiUrl ? (
                  <TouchableOpacity
                    onPress={() => switchEngine('kuhi')}
                    className={`px-3 py-1.5 rounded-full ${activeEngine === 'kuhi' ? 'bg-primary' : elevated}`}
                  >
                    <Text className={`text-xs font-semibold ${activeEngine === 'kuhi' ? 'text-primary-foreground' : subtext}`}>
                      Kuhi API
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              {activeEngine === 'debrid' || activeEngine === 'torrent' ? (
                <>
                  <Text className={`${subtext} text-xs mb-3`}>
                    Episode {selectedEpisode?.attributes?.number ?? '—'} ·{' '}
                    {torrentPrefs.preferSub ? 'Sub preferred' : 'Dub OK'} ·{' '}
                    {torrentPrefs.qualityFilter === 'any' ? 'Any quality' : `${torrentPrefs.qualityFilter}+`} ·{' '}
                    {torrentPrefs.enabledProviders.length} source
                    {torrentPrefs.enabledProviders.length === 1 ? '' : 's'}
                  </Text>
                  {torrentSearchLoading ? (
                    <View className="py-8 items-center">
                      <ActivityIndicator size="large" color={ACCENT.primary} />
                      <Text className={`${subtext} mt-2`}>Searching torrents…</Text>
                    </View>
                  ) : torrentResults.length === 0 ? (
                    <View className="py-6 items-center">
                      <Text className={`${subtext} text-center`}>
                        No torrents found. Try Direct streaming or adjust Settings.
                      </Text>
                      <TouchableOpacity
                        onPress={() => {
                          switchEngine('direct');
                          setSourceDrawerVisible(false);
                        }}
                        className="mt-4 py-2.5 rounded-full bg-primary px-6"
                      >
                        <Text className="text-primary-foreground font-semibold">Switch to Direct</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <ScrollView style={{ maxHeight: 340 }} showsVerticalScrollIndicator={false}>
                      {torrentResults.map((torrent) => (
                        <TouchableOpacity
                          key={torrent.hash}
                          onPress={() => {
                            setSelectedTorrent(torrent);
                            setSourceDrawerVisible(false);
                          }}
                          activeOpacity={0.8}
                          className={`flex-row items-center py-3 px-2 rounded-xl mb-1 ${elevated}`}
                        >
                          <View className="flex-1">
                            <Text className={`${text} font-medium`} numberOfLines={2}>
                              {torrent.title}
                            </Text>
                            <Text className={`${subtext} text-xs mt-1`}>
                              {getTorrentProviderMeta(torrent.provider)?.name ?? torrent.provider}
                              {torrent.seeders > 0 ? ` · ${torrent.seeders} seeders` : ''}
                              {torrent.size ? ` · ${torrent.size}` : ''}
                              {activeEngine === 'debrid' &&
                              debridProvider === 'realdebrid' &&
                              isLikelyRdBlockedRelease(torrent.title)
                                ? ' · may be RD-blocked'
                                : ''}
                            </Text>
                          </View>
                          <FontAwesomeIcon icon={faCheck} size={14} color={hex.textTertiary} />
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  )}
                </>
              ) : (
                <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
                  {availableStreams.length > 0 ? (
                    <View className="mb-4">
                      <Text className={`${subtext} text-xs font-semibold mb-2`}>
                        Available streams ({activeSourceLabel ?? activeEngine})
                      </Text>
                      {availableStreams.map((stream, idx) => (
                        <TouchableOpacity
                          key={`${stream.url}-${idx}`}
                          onPress={() => {
                            selectDirectSourceIndex(idx);
                            setSourceDrawerVisible(false);
                          }}
                          className={`flex-row items-center justify-between py-2.5 px-3 rounded-xl mb-1.5 ${elevated}`}
                        >
                          <View className="flex-1 pr-2">
                            <Text className={`${text} font-medium text-sm`} numberOfLines={1}>
                              {stream.quality || `Server ${idx + 1}`}
                            </Text>
                            <Text className={`${subtext} text-xs`}>
                              {stream.isM3U8 ? 'HLS stream' : 'Direct video'}
                            </Text>
                          </View>
                          {idx === selectedStreamIndex ? (
                            <FontAwesomeIcon icon={faCheck} size={14} color={ACCENT.primary} />
                          ) : null}
                        </TouchableOpacity>
                      ))}
                    </View>
                  ) : null}

                  <Text className={`${subtext} text-xs font-semibold mb-2`}>
                    Try another direct provider
                  </Text>
                  <View className="flex-row flex-wrap gap-2">
                    <TouchableOpacity
                      onPress={() => pickDirectProvider('auto')}
                      className={`px-3 py-1.5 rounded-full ${directProviderOverride === 'auto' ? 'bg-primary' : elevated}`}
                    >
                      <Text className={`text-xs font-semibold ${directProviderOverride === 'auto' ? 'text-primary-foreground' : subtext}`}>
                        Auto (fastest)
                      </Text>
                    </TouchableOpacity>
                    {DIRECT_PROVIDER_CATALOG.map((p) => (
                      <TouchableOpacity
                        key={p.id}
                        onPress={() => pickDirectProvider(p.id)}
                        className={`px-3 py-1.5 rounded-full ${directProviderOverride === p.id ? 'bg-primary' : elevated}`}
                      >
                        <Text className={`text-xs font-semibold ${directProviderOverride === p.id ? 'text-primary-foreground' : subtext}`}>
                          {p.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
              )}
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {expanded ? (
      <>
      {/* Home: quick actions + episodes. The detail chips below open the drawer. */}
      <View
        className={`flex-row items-center border-b ${border}`}
        style={[styles.chipsRow, playerFullscreen ? styles.hidden : undefined]}
      >
        {DRAWERS.map((d) => (
          <TouchableOpacity
            key={d.id}
            onPress={() => openDrawer(d.id)}
            className={`flex-row items-center px-3 py-1.5 rounded-full ${
              drawer === d.id ? 'bg-primary' : elevated
            }`}
            accessibilityRole="button"
            accessibilityLabel={d.label}
          >
            <FontAwesomeIcon
              icon={d.icon}
              size={12}
              color={drawer === d.id ? ACCENT.primaryForeground : hex.textTertiary}
            />
            <Text
              className={`text-xs font-medium ml-1.5 ${
                drawer === d.id ? 'text-primary-foreground' : subtext
              }`}
              numberOfLines={1}
            >
              {d.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <View className="flex-1" style={playerFullscreen ? styles.hidden : undefined}>
        <EpisodesList variant="watch" />
      </View>

      {/* Drawer: magnetically attached under the video; drag the header up to pull it over the
          page (video keeps playing in the strip), down to dismiss. */}
      {drawer != null && !playerFullscreen ? (
        <Animated.View
          style={[
            styles.drawer,
            { top: drawerY, backgroundColor: hex.bg, borderColor: hex.border },
          ]}
        >
          <View {...drawerPan.panHandlers} style={styles.drawerHeader}>
            <View style={[styles.drawerGrip, { backgroundColor: hex.border }]} />
            <View className="flex-row items-center justify-between" style={{ paddingHorizontal: 16 }}>
              <Text className={`${text} font-bold text-base`}>
                {DRAWERS.find((d) => d.id === drawer)?.label}
              </Text>
              <TouchableOpacity
                onPress={() => snapDrawer('closed')}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <Text className={`${subtext} text-xl`}>×</Text>
              </TouchableOpacity>
            </View>
          </View>
          <View style={{ flex: 1, minHeight: 0 }}>{renderDrawerContent()}</View>
        </Animated.View>
      ) : null}
      </>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  miniRoot: {
    position: 'absolute',
    left: 8,
    right: 8,
    height: 76,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    elevation: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
  },
  miniVideo: { width: 128, height: 74, marginLeft: 1, borderRadius: 8, overflow: 'hidden', backgroundColor: '#000' },
  stripVideo: {
    position: 'absolute',
    left: 0,
    width: 100,
    height: STRIP_H,
    overflow: 'hidden',
    backgroundColor: '#000',
    zIndex: 30,
  },
  stripBg: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 25 },
  stripRow: {
    position: 'absolute',
    left: 100,
    right: 0,
    height: STRIP_H,
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 30,
  },
  chipsRow: { paddingHorizontal: 10, paddingVertical: 6, gap: 6 },
  drawer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    zIndex: 20,
    elevation: 16,
  },
  drawerHeader: { paddingTop: 6, paddingBottom: 8 },
  drawerGrip: { width: 38, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 8 },
  miniVideoBox: { width: '100%', height: '100%', backgroundColor: '#000' },
  miniText: { flex: 1, minWidth: 0, paddingHorizontal: 12, justifyContent: 'center' },
  miniBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  fsPlayerContainer: { flex: 1, backgroundColor: '#000' },
  fsPlayerBox: { flex: 1, width: '100%', backgroundColor: '#000' },
  hidden: { display: 'none' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  modalCard: {
    borderRadius: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 24,
    elevation: 12,
  },
  modalCardInner: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
  },
  modalHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignSelf: 'center',
    marginBottom: 16,
  },
});

export default PlayerHost;
