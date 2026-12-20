import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, Text, FlatList, Modal, Pressable, TouchableOpacity, Alert } from 'react-native';
import { heroDragProps, reportListAtTop, type HeroDragHandlers } from '@/components/collapsible-hero';
import { useStartWatching } from '@/context/player-session';
import * as Haptics from 'expo-haptics';

import { useEpisodeContext } from '@/context/episode-provider';
import { useSelectedAnime } from '@/context/anime-provider';
import { useSelector, useDispatch, useStore } from 'react-redux';
import { getEpisodePageCacheContext } from '@/cache/utils/frontierPage';
import { getCachedAny, refreshCachedQuery } from '@/cache/query/cachedQuery';
import { subscribe } from '@/cache/query/subscribe';
import {
  EPISODES_PAGE_NS,
  episodePageKey,
  episodePageContext,
  episodePageExpiryFor,
  episodePageFetcher,
  queryEpisodePage,
  isEpisodePagePayload,
  type EpisodePagePayload,
} from '@/entities/kitsuEpisodePages';
import { Episode } from '@/types';
import { selectWatchedEpisodeIdsForAnime } from '@/state/selectors';
import { markEpisodeWatched, clearHistoryForAnime } from '@/state/watchHistorySlice';
import { useResumeInfo, useEpisodeProgressInfo } from '@/hooks/useResumeInfo';
import { selectResumeInfo, type ProgressSelectorState } from '@/state/episodeProgressSlice';
import {
  buildWatchCta,
  filterEpisodesByWatched,
  firstUnwatchedEpisode,
  type EpisodeFilter,
} from '@/utils/animeUi';
import { RootState } from '@/state/store';
import {
  getLocalEpisodes,
  getLocalAnime,
  getEpisodeRepairState,
  setEpisodeRepairState,
} from '@/utils/localDb';
import { buildPageFromEntities } from '@/cache/utils/episodeEntityToPage';
import { resolveKitsuAnimeId } from '@/utils/kitsuResolver';
import {
  classifyEpisodeCache,
  shouldTrustCache,
  getRepairDecision,
  type EpisodeRepairState,
} from '@/utils/episodeCacheValidation';
import { recordCacheMetric } from '@/cache/metrics';

import { EpisodeRow, EpisodeRangeNav, EpisodeListSkeleton } from '@/components/episodes';
import type { EpisodeRowProps } from '@/components/episodes/episode-row';
import { EPISODE_ROW_HEIGHT } from '@/components/episodes/episode-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { TYPOGRAPHY, SPACING, RADIUS } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';
import { selectDownload } from '@/state/downloadsSlice';
import {
  deleteDownload,
  enqueueDownload,
  initDownloads,
  isDownloadsSupported,
  resumeDownload,
} from '@/downloads/downloadManager';

/** Row that subscribes to its own progress so only changed rows re-render. */
function ConnectedEpisodeRow({
  malId,
  ...props
}: Omit<EpisodeRowProps, 'progressRatio' | 'durationSeconds'> & { malId: number }) {
  const num = props.episode.attributes?.number ?? 0;
  const { fraction, duration } = useEpisodeProgressInfo(malId, num);
  const download = useSelector((state: RootState) => selectDownload(state, malId, num));
  return (
    <EpisodeRow
      {...props}
      progressRatio={fraction ?? 0}
      durationSeconds={duration || undefined}
      downloadStatus={download?.status ?? null}
      downloadProgress={download?.progress ?? 0}
    />
  );
}

interface ScrollProps extends HeroDragHandlers {
  onScroll: import('react-native').ScrollViewProps['onScroll'];
  scrollEventThrottle: number;
  /** Top padding so content starts below the (overlaid) expanded hero. */
  contentInsetTop?: number;
}

export type EpisodesListVariant = 'details' | 'watch';

interface EpisodesListProps {
  scrollProps?: ScrollProps;
  /** 'details' = tap navigates to watch screen; 'watch' = tap only switches episode (already on watch screen) */
  variant?: EpisodesListVariant;
}

import { isEpisodeReleased, type ReleaseAnimeInfo } from '@/utils/episodeRelease';
import { useFillerKinds } from '@/hooks/useFillerGuide';
import { countFiller, isFillerEpisode, kindAt, peekFillerGuide, type FillerAnimeInput } from '@/utils/fillerList';
import { selectAutoDownloadPrefs, selectPlaybackPrefs, setAutoDownloadShow } from '@/state/settingsSlice';

const EpisodeList = ({ scrollProps, variant = 'details' }: EpisodesListProps) => {
  const { selectedAnime } = useSelectedAnime();
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [totalTabs, setTotalTabs] = useState(1);
  const [totalEpisodesCount, setTotalEpisodesCount] = useState(0);
  const store = useStore();
  const [currentTab, setCurrentTab] = useState(() => {
    if (variant !== 'details') return 1;
    // Open on the page that contains the episode to resume / watch next.
    const id = (selectedAnime?.idMal as number | undefined) ?? 0;
    const initial = id ? selectResumeInfo(store.getState() as unknown as ProgressSelectorState, id) : null;
    if (!initial) return 1;
    const kinds = selectPlaybackPrefs(store.getState() as RootState).skipFiller
      ? peekFillerGuide((selectedAnime?.id as number | undefined) ?? null)?.kinds
      : null;
    const target = buildWatchCta(initial, null, kinds ? (n) => isFillerEpisode(kinds, n) : undefined).episodeNumber;
    return Math.max(1, Math.ceil(target / 10));
  });
  const [filter, setFilter] = useState<EpisodeFilter>('all');
  const [menuEpisode, setMenuEpisode] = useState<Episode | null>(null);
  const listRef = useRef<FlatList<Episode>>(null);
  const scrolledKeyRef = useRef<string | null>(null);
  const dispatch = useDispatch();
  const [loading, setLoading] = useState(false);
  const [loadMessage, setLoadMessage] = useState<string | null>(null);

  const { setSelectedEpisode, selectedEpisode } = useEpisodeContext();
  const { hex } = useThemeColors();
  const malId = selectedAnime?.idMal ?? 0;

  const watchedIds = useSelector((state: RootState) =>
    selectWatchedEpisodeIdsForAnime(state, String(malId))
  );
  const watchedSet = useMemo(() => new Set(watchedIds), [watchedIds]);

  const resume = useResumeInfo(malId);

  // Filler guide (animefillerlist.com): badges always; "Skip filler episodes" also moves the
  // up-next target past filler and starts the list with filler hidden.
  const fillerKinds = useFillerKinds(selectedAnime as FillerAnimeInput | null);
  const skipFiller = useSelector(selectPlaybackPrefs).skipFiller;
  const hasFiller = countFiller(fillerKinds) > 0;
  const [hideFiller, setHideFiller] = useState(skipFiller);
  useEffect(() => setHideFiller(skipFiller), [skipFiller, malId]);
  const skipPredicate = useMemo(
    () => (skipFiller && fillerKinds ? (n: number) => isFillerEpisode(fillerKinds, n) : undefined),
    [skipFiller, fillerKinds]
  );

  const startWatching = useStartWatching();
  const episodesPerTab = 10;

  // When in watch screen, start on the page containing the current episode
  useEffect(() => {
    if (variant !== 'watch' || !selectedEpisode?.attributes?.number) return;
    const epNum = selectedEpisode.attributes.number;
    const page = Math.ceil(epNum / episodesPerTab);
    if (page >= 1 && page <= totalTabs) setCurrentTab(page);
  }, [variant, selectedEpisode?.attributes?.number, totalTabs, episodesPerTab]);

  useEffect(() => {
    const loadEpisodes = async (page: number) => {
      if (!selectedAnime?.idMal) return;
      setLoading(true);
      setLoadMessage(null);
      const id = selectedAnime.idMal as number;
      const cacheKey = `${id}_${page}`;

      try {
        const animeMeta = selectedAnime as {
          episodes?: number;
          status?: string;
          format?: string;
          id?: number;
          title?: { english?: string; romaji?: string };
        };
        const expectedEpisodes = animeMeta.episodes ?? null;
        const status = animeMeta.status ?? null;
        const format = animeMeta.format ?? null;

        const nextAiringAt =
          (selectedAnime as { nextAiringEpisode?: { airingAt?: number } | null }).nextAiringEpisode?.airingAt ?? null;
        const pageInfo = { status, nextAiringAt };

        const [repairState, localAnime, cachedRead, entities] = await Promise.all([
          getEpisodeRepairState(id),
          getLocalAnime(id),
          getCachedAny<EpisodePagePayload>(EPISODES_PAGE_NS, cacheKey),
          getLocalEpisodes(id),
        ]);
        const cached = cachedRead.data;
        // Stale/expired pages are shown at once and revalidated (conditionally) in the background.
        const cachedIsFresh = cachedRead.status === 'fresh' || cachedRead.status === 'immutable';

        const kitsuResult = await resolveKitsuAnimeId({
          idMal: id,
          anilistId: animeMeta.id ?? null,
          titleEnglish: animeMeta.title?.english ?? null,
          titleRomaji: animeMeta.title?.romaji ?? null,
          bypassLocalCache: false,
        });

        const cachedKitsuId = localAnime?.kitsuId ?? null;
        const kitsuId = kitsuResult?.kitsuId ?? null;
        const confidence = kitsuResult?.confidence ?? 'low';

        const validateAndMaybeUse = (
          observedCount: number,
          dataSource: 'page_cache' | 'local_entities'
        ) => {
          const result = classifyEpisodeCache({
            expectedEpisodes,
            status,
            format,
            malId: id,
            observedEpisodeCount: observedCount,
            currentPage: page,
            pageSize: episodesPerTab,
            dataSource,
            kitsuId,
            kitsuResolutionConfidence: confidence,
            cachedKitsuId,
            repairState,
          });
          return { result, shouldUse: shouldTrustCache(result) };
        };

        const c = isEpisodePagePayload(cached) ? cached : null;

        if (c && c.episodes.length > 0) {
          const { result, shouldUse } = validateAndMaybeUse(c.totalEpisodesCount, 'page_cache');
          if (shouldUse) {
            recordCacheMetric('episode_page_validated', {
              namespace: 'KITSU_EPISODES_PAGE',
              classification: result.classification,
            });
            if (result.shouldAcceptSparse) {
              setEpisodeRepairState(id, {
                ...(repairState ?? { malId: id, repairAttemptCount: 0 }),
                malId: id,
                repairAttemptCount: repairState?.repairAttemptCount ?? 0,
                acceptedSparseAt: Date.now(),
                acceptedSparseReason: result.reason,
              }).catch(() => {});
            }
            setEpisodes(c.episodes);
            setTotalEpisodesCount(c.totalEpisodesCount);
            setTotalTabs(c.totalTabs);
            setLoading(false);
            if (!cachedIsFresh && kitsuId != null) {
              // Result arrives through the subscription below if the page changed.
              queryEpisodePage(id, kitsuId, page, pageInfo, { priority: 'background' }).catch(() => {});
            }
            return;
          }
        }

        const entityPage = buildPageFromEntities(entities, page, episodesPerTab);
        if (entityPage && entityPage.episodes.length > 0) {
          const { result, shouldUse } = validateAndMaybeUse(
            entityPage.totalEpisodesCount,
            'local_entities'
          );
          if (shouldUse) {
            recordCacheMetric('episode_page_reconstructed_from_entities', {
              namespace: 'KITSU_EPISODES_PAGE',
              classification: result.classification,
            });
            if (result.shouldAcceptSparse) {
              setEpisodeRepairState(id, {
                ...(repairState ?? { malId: id, repairAttemptCount: 0 }),
                malId: id,
                repairAttemptCount: repairState?.repairAttemptCount ?? 0,
                acceptedSparseAt: Date.now(),
                acceptedSparseReason: result.reason,
              }).catch(() => {});
            }
            setEpisodes(entityPage.episodes);
            setTotalEpisodesCount(entityPage.totalEpisodesCount);
            setTotalTabs(entityPage.totalTabs);
            setLoading(false);
            // Entities carry no TTL: for the frontier page of an airing series, let the cached
            // page query decide (0 requests until the next airingAt).
            if (
              kitsuId != null &&
              getEpisodePageCacheContext(id, page, episodesPerTab, entityPage.totalEpisodesCount, status ?? undefined)
                .isFrontier
            ) {
              queryEpisodePage(id, kitsuId, page, pageInfo, { priority: 'background' }).catch(() => {});
            }
            return;
          }
        }

        const needsRepair =
          (c && c.episodes.length > 0) || (entityPage && entityPage.episodes.length > 0)
            ? validateAndMaybeUse(
                (c ?? entityPage)!.totalEpisodesCount,
                c ? 'page_cache' : 'local_entities'
              ).result.shouldAttemptRepair
            : false;

        const kitsuResultForFetch = needsRepair
          ? await resolveKitsuAnimeId({
              idMal: id,
              anilistId: animeMeta.id ?? null,
              titleEnglish: animeMeta.title?.english ?? null,
              titleRomaji: animeMeta.title?.romaji ?? null,
              bypassLocalCache: true,
            })
          : kitsuResult;

        if (!kitsuResultForFetch) {
          setEpisodes([]);
          setTotalEpisodesCount(0);
          setTotalTabs(1);
          setLoadMessage('Episodes are not available for this series yet.');
          setLoading(false);
          return;
        }

        // Repair / untrusted cached page: force a refetch (at most once per 60 s per key via the
        // refetch guard); otherwise a normal cached read (miss -> one blocking request).
        const pageResult = await (c || entityPage
          ? refreshCachedQuery<EpisodePagePayload>(
              EPISODES_PAGE_NS,
              cacheKey,
              episodePageFetcher(id, kitsuResultForFetch.kitsuId, page),
              episodePageContext(pageInfo),
              {
                expiryFrom: episodePageExpiryFor(id, page, pageInfo),
                validate: (d) => isEpisodePagePayload(d) && d.episodes.length > 0,
              }
            )
          : queryEpisodePage(id, kitsuResultForFetch.kitsuId, page, pageInfo));
        const payload = pageResult.data;
        if (!isEpisodePagePayload(payload)) throw new Error('No episode page');

        if (needsRepair) {
          const sparseResult = validateAndMaybeUse(
            (c ?? entityPage)!.totalEpisodesCount,
            c ? 'page_cache' : 'local_entities'
          ).result;
          const baseState: EpisodeRepairState = repairState ?? {
            malId: id,
            repairAttemptCount: 0,
          };
          const decision = getRepairDecision(sparseResult, baseState);
          if (decision.nextRepairState) {
            setEpisodeRepairState(id, {
              ...baseState,
              ...decision.nextRepairState,
              malId: id,
              lastResolvedKitsuId: kitsuResultForFetch.kitsuId,
              lastObservedEpisodeCount: payload.totalEpisodesCount,
              lastExpectedEpisodeCount: expectedEpisodes ?? undefined,
            }).catch(() => {});
          }
        }

        setEpisodes(payload.episodes);
        setTotalEpisodesCount(payload.totalEpisodesCount);
        setTotalTabs(payload.totalTabs);
      } catch (error) {
        if (__DEV__) {
          const err = error as Error & { response?: { status?: number; data?: unknown } };
          console.error('[Episodes] fetch failed', {
            id,
            message: err?.message,
            status: err?.response?.status,
            stack: err?.stack?.slice(0, 200),
          });
        }
        setLoadMessage('Failed to load episodes. Try again later.');
      } finally {
        setLoading(false);
      }
    };

    loadEpisodes(currentTab);

    // A background revalidation (ETag 200 with new content) of this page updates the list.
    const malIdForSub = selectedAnime?.idMal as number | undefined;
    if (!malIdForSub) return;
    return subscribe<EpisodePagePayload>(EPISODES_PAGE_NS, episodePageKey(malIdForSub, currentTab), (p) => {
      if (!isEpisodePagePayload(p)) return;
      setEpisodes(p.episodes);
      setTotalEpisodesCount(p.totalEpisodesCount);
      setTotalTabs(p.totalTabs);
    });
  }, [currentTab, selectedAnime?.idMal]);

  // When in watch screen, start on the page containing the current episode
  useEffect(() => {
    if (variant === 'watch' && selectedEpisode?.attributes?.number != null && totalTabs > 0) {
      const epNum = selectedEpisode.attributes.number;
      const page = Math.ceil(epNum / episodesPerTab);
      const clamped = Math.max(1, Math.min(page, totalTabs));
      if (clamped !== currentTab) setCurrentTab(clamped);
    }
  }, [variant, selectedEpisode?.attributes?.number, totalTabs, episodesPerTab]);

  const paginationTabs =
    totalEpisodesCount > 0
      ? Array.from({ length: totalTabs }, (_, i) => {
          const start = i * episodesPerTab + 1;
          const end = Math.min((i + 1) * episodesPerTab, totalEpisodesCount);
          return { index: i + 1, label: `${start}–${end}` };
        })
      : [];

  const handlePlay = (episode: Episode) => {
    const num = episode.attributes?.number ?? 0;
    const isAired = isEpisodeReleased(
      selectedAnime as ReleaseAnimeInfo | null,
      num,
      episode.attributes?.airdate
    );
    if (isAired) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const animeMalId = (selectedAnime?.idMal as number | undefined) ?? null;
      setSelectedEpisode(episode, animeMalId);
      // Details: an explicit tap starts this episode and opens the (single) watch screen at once,
      // with the episode in the route. The watch variant just switches episodes in place.
      if (variant === 'details' && animeMalId != null && num >= 1) {
        startWatching({ malId: animeMalId, episodeNumber: num });
      }
    }
  };

  const targetEpisodeNumber = useMemo(() => {
    if (variant === 'watch') return selectedEpisode?.attributes?.number ?? null;
    if (resume) return buildWatchCta(resume, totalEpisodesCount || null, skipPredicate).episodeNumber;
    if (watchedSet.size > 0 && totalEpisodesCount > 0) {
      return firstUnwatchedEpisode(watchedSet, totalEpisodesCount, skipPredicate);
    }
    return null;
  }, [variant, selectedEpisode?.attributes?.number, resume, watchedSet, totalEpisodesCount, skipPredicate]);

  const fillerHidden = hideFiller && hasFiller;
  const visibleEpisodes = useMemo(() => {
    const byWatched = filterEpisodesByWatched(episodes, filter, watchedSet);
    if (!fillerHidden) return byWatched;
    // The playing episode stays visible even if it is filler (it was picked explicitly).
    return byWatched.filter((e) => {
      const n = e.attributes?.number ?? 0;
      return !isFillerEpisode(fillerKinds, n) || (variant === 'watch' && selectedEpisode?.id === e.id);
    });
  }, [episodes, filter, watchedSet, fillerHidden, fillerKinds, variant, selectedEpisode?.id]);

  // Auto-scroll to the current / next episode once per page load.
  useEffect(() => {
    // Details screen: never auto-scroll. Scrolling the list collapses the hero, which reads as
    // the list "expanding" by itself when the user merely opened the Episodes tab.
    if (variant === 'details') return;
    if (loading || targetEpisodeNumber == null || visibleEpisodes.length === 0) return;
    const idx = visibleEpisodes.findIndex((e) => e.attributes?.number === targetEpisodeNumber);
    if (idx < 0) return;
    const key = `${malId}-${currentTab}-${targetEpisodeNumber}-${filter}-${fillerHidden}`;
    if (scrolledKeyRef.current === key) return;
    scrolledKeyRef.current = key;
    const t = setTimeout(() => {
      try {
        listRef.current?.scrollToIndex({ index: idx, animated: false, viewPosition: 0.15 });
      } catch {
        /* handled by onScrollToIndexFailed */
      }
    }, 120);
    return () => clearTimeout(t);
  }, [loading, visibleEpisodes, targetEpisodeNumber, malId, currentTab, filter, fillerHidden]);

  const markUpTo = (n: number) => {
    for (let i = 1; i <= n; i++) {
      if (!watchedSet.has(i)) dispatch(markEpisodeWatched({ malId, episodeNumber: i }));
    }
  };

  const markUnwatched = (n: number) => {
    // watchHistorySlice has no per-episode removal; rebuild the set without n.
    const keep = Array.from(watchedSet).filter((x) => x !== n);
    dispatch(clearHistoryForAnime(malId));
    keep.forEach((x) => dispatch(markEpisodeWatched({ malId, episodeNumber: x })));
  };

  const renderEpisodeRow = ({ item: episode }: { item: Episode }) => {
    const num = episode.attributes?.number ?? 0;
    const isAired = isEpisodeReleased(
      selectedAnime as ReleaseAnimeInfo | null,
      num,
      episode.attributes?.airdate
    );
    const isWatched = watchedSet.has(num);
    const isExpanded = expandedId === episode.id;
    const isCurrent = variant === 'watch' && selectedEpisode?.id === episode.id;
    const isUpNext =
      variant === 'details' && targetEpisodeNumber === num && (resume != null || watchedSet.size > 0);

    // No per-episode art: the row renders a numbered tile instead of repeating the series cover.
    const thumbUri = episode.attributes?.thumbnail?.original || '';

    return (
      <ConnectedEpisodeRow
        malId={malId}
        episode={episode}
        thumbUri={thumbUri}
        isWatched={isWatched}
        isAired={isAired}
        isExpanded={isExpanded}
        isCurrent={isCurrent}
        isUpNext={isUpNext}
        kind={kindAt(fillerKinds, num)}
        onPress={() => handlePlay(episode)}
        onExpandToggle={() => setExpandedId(isExpanded ? null : episode.id)}
        onPlayPress={() => handlePlay(episode)}
        onMenuPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          setMenuEpisode(episode);
        }}
      />
    );
  };

  const menuNum = menuEpisode?.attributes?.number ?? 0;
  const menuWatched = watchedSet.has(menuNum);
  const menuDownload = useSelector((state: RootState) => selectDownload(state, malId, menuNum));
  const downloadsOn = isDownloadsSupported();
  useEffect(() => {
    if (downloadsOn) initDownloads();
  }, [downloadsOn]);

  const startDownload = (ep: Episode) => {
    const res = enqueueDownload({
      anime: selectedAnime as Parameters<typeof enqueueDownload>[0]['anime'],
      episodeNumber: ep.attributes?.number ?? 0,
      episodeTitle: ep.attributes?.canonicalTitle,
    });
    if (!res.ok) Alert.alert("Can't download", res.message);
  };

  const menuAired =
    !!menuEpisode &&
    isEpisodeReleased(selectedAnime as ReleaseAnimeInfo | null, menuNum, menuEpisode.attributes?.airdate);
  const downloadMenuItems: { label: string; onPress: () => void }[] =
    !menuEpisode || !downloadsOn
      ? []
      : !menuDownload
        ? menuAired
          ? [{ label: 'Download episode', onPress: () => startDownload(menuEpisode) }]
          : []
        : menuDownload.status === 'completed'
          ? [{ label: 'Delete download', onPress: () => deleteDownload(menuDownload.id) }]
          : menuDownload.status === 'failed'
            ? [
                { label: 'Retry download', onPress: () => resumeDownload(menuDownload.id) },
                { label: 'Cancel download', onPress: () => deleteDownload(menuDownload.id) },
              ]
            : [{ label: 'Cancel download', onPress: () => deleteDownload(menuDownload.id) }];
  const autoDownload = useSelector(selectAutoDownloadPrefs);
  const autoShowOn = autoDownload.shows[String(malId)] === true;
  const autoDownloadMenuItems: { label: string; onPress: () => void }[] =
    menuEpisode && downloadsOn && autoDownload.enabled && autoDownload.scope === 'selected' && malId
      ? [
          {
            label: autoShowOn ? 'Stop auto-downloading this show' : 'Auto-download next episodes of this show',
            onPress: () => dispatch(setAutoDownloadShow({ malId, enabled: !autoShowOn })),
          },
        ]
      : [];
  const menuItems: { label: string; onPress: () => void }[] = menuEpisode
    ? [
        ...(menuWatched
          ? [{ label: 'Mark as unwatched', onPress: () => markUnwatched(menuNum) }]
          : [{ label: 'Mark as watched', onPress: () => dispatch(markEpisodeWatched({ malId, episodeNumber: menuNum })) }]),
        ...(menuNum > 1
          ? [{ label: `Mark Ep 1–${menuNum} as watched`, onPress: () => markUpTo(menuNum) }]
          : []),
        ...(menuEpisode.attributes?.synopsis
          ? [
              {
                label: expandedId === menuEpisode.id ? 'Hide summary' : 'Show summary',
                onPress: () =>
                  setExpandedId(expandedId === menuEpisode.id ? null : menuEpisode.id),
              },
            ]
          : []),
        ...downloadMenuItems,
        ...autoDownloadMenuItems,
      ]
    : [];

  const filterChips: { key: EpisodeFilter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'unwatched', label: 'Unwatched' },
  ];

  // Under the details collapsing header the range nav + chips scroll with the list (they live in
  // ListHeaderComponent) and the list pads its top by `inset`; other states just reserve the space.
  const inset = scrollProps?.contentInsetTop ?? 0;
  const headerInList = inset > 0 && !loading && episodes.length > 0;
  // A fresh/remounted list starts at 0 without emitting a scroll event: re-expand the hero when the
  // list swaps (loading skeleton <-> list, range page change, filter change).
  useEffect(() => {
    if (inset > 0) reportListAtTop(scrollProps?.onScroll);
  }, [inset, headerInList, loading, currentTab, filter, scrollProps?.onScroll]);

  const listHeaderBlock = (
    <>
      {totalEpisodesCount > 0 && paginationTabs.length > 0 && !loading && (
        <EpisodeRangeNav
          totalCount={totalEpisodesCount}
          tabs={paginationTabs}
          activeIndex={currentTab}
          onTabPress={setCurrentTab}
        />
      )}

      {!loading && episodes.length > 0 && (
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: SPACING.sm }}>
          {filterChips.map((c) => {
            const active = filter === c.key;
            return (
              <TouchableOpacity
                key={c.key}
                onPress={() => setFilter(c.key)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: RADIUS.button,
                  backgroundColor: active ? ACCENT.primary : hex.elevated,
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`Show ${c.label.toLowerCase()} episodes`}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '600',
                    color: active ? '#fff' : hex.textSecondary,
                  }}
                >
                  {c.label}
                </Text>
              </TouchableOpacity>
            );
          })}
          {hasFiller ? (
            <TouchableOpacity
              onPress={() => setHideFiller((v) => !v)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: RADIUS.button,
                backgroundColor: fillerHidden ? ACCENT.primary : hex.elevated,
              }}
              accessibilityRole="switch"
              accessibilityState={{ checked: fillerHidden }}
              accessibilityLabel="Hide filler episodes"
            >
              <Text style={{ fontSize: 12, fontWeight: '600', color: fillerHidden ? '#fff' : hex.textSecondary }}>
                {(() => {
                  const first = (currentTab - 1) * episodesPerTab + 1;
                  const n = countFiller(fillerKinds, first, first + episodesPerTab - 1);
                  return n > 0 ? `Hide filler (${n})` : 'Hide filler';
                })()}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      )}

    </>
  );

  return (
    <View
      style={{
        flex: 1,
        paddingHorizontal: SPACING.base,
        paddingTop: SPACING.sm,
        paddingBottom: SPACING.xl,
      }}
    >
      {inset > 0 && !headerInList ? <View style={{ height: inset }} /> : null}
      {!headerInList ? listHeaderBlock : null}

      {loading ? (
        <View style={{ flex: 1, paddingTop: SPACING.sm }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <EpisodeListSkeleton key={i} />
          ))}
        </View>
      ) : episodes.length === 0 ? (
        <View
          style={{
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            paddingVertical: 40,
          }}
        >
          <Text
            style={{
              fontSize: TYPOGRAPHY.body.fontSize,
              color: hex.textSecondary,
              textAlign: 'center',
              lineHeight: 22,
            }}
          >
            {loadMessage ?? 'Episodes are not available for this series yet.'}
          </Text>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={visibleEpisodes}
          keyExtractor={(item) => item.id}
          renderItem={renderEpisodeRow}
          extraData={{ watchedSet, expandedId, selectedEpisode, targetEpisodeNumber, fillerKinds }}
          contentContainerStyle={{ paddingBottom: SPACING.xl, paddingTop: inset }}
          ListHeaderComponent={headerInList ? listHeaderBlock : undefined}
          showsVerticalScrollIndicator
          initialNumToRender={16}
          maxToRenderPerBatch={12}
          windowSize={8}
          onScrollToIndexFailed={(info) => {
            listRef.current?.scrollToOffset({
              offset: info.index * (EPISODE_ROW_HEIGHT + SPACING.sm),
              animated: false,
            });
          }}
          ListEmptyComponent={
            <Text
              style={{
                textAlign: 'center',
                color: hex.textSecondary,
                paddingVertical: 32,
                fontSize: TYPOGRAPHY.body.fontSize,
              }}
            >
              {fillerHidden && filter === 'all'
                ? 'Every episode in this range is filler.'
                : 'You are all caught up on this page.'}
            </Text>
          }
          onScroll={scrollProps?.onScroll as never}
          {...heroDragProps(scrollProps)}
          scrollEventThrottle={scrollProps?.scrollEventThrottle ?? 16}
        />
      )}

      <Modal
        visible={menuEpisode != null}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuEpisode(null)}
      >
        <Pressable
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }}
          onPress={() => setMenuEpisode(null)}
        >
          <Pressable
            style={{
              backgroundColor: hex.surface,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              paddingTop: 8,
              paddingBottom: 24,
            }}
            onPress={() => {}}
          >
            <Text
              style={{
                color: hex.textSecondary,
                fontSize: 13,
                paddingHorizontal: 20,
                paddingVertical: 10,
              }}
              numberOfLines={1}
            >
              {`Ep ${menuNum}${menuEpisode?.attributes?.canonicalTitle ? ` · ${menuEpisode.attributes.canonicalTitle}` : ''}`}
            </Text>
            {menuItems.map((item) => (
              <TouchableOpacity
                key={item.label}
                onPress={() => {
                  item.onPress();
                  setMenuEpisode(null);
                }}
                style={{ paddingHorizontal: 20, paddingVertical: 14 }}
                accessibilityRole="button"
              >
                <Text style={{ color: hex.text, fontSize: 16 }}>{item.label}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              onPress={() => setMenuEpisode(null)}
              style={{ paddingHorizontal: 20, paddingVertical: 14 }}
              accessibilityRole="button"
            >
              <Text style={{ color: hex.textTertiary, fontSize: 16 }}>Cancel</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
};

export default EpisodeList;
