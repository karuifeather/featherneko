import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { AppState, Platform } from 'react-native';
import { useSelector } from 'react-redux';
import {
  DEV_STREAM_URL,
  DEV_STREAM_REFERER,
  DEV_STREAM_ORIGIN,
  DEV_STREAM_USER_AGENT,
} from '@env';
import type { Headers } from '@/components/video-player-controls';
import { RootState } from '@/state/store';
import { getDebridProviderMeta, type DebridProviderId } from '@/utils/debrid/types';
import { getDirectProviderMeta } from '@/utils/direct/providers';
import type { DirectProviderId, DirectSubtitle } from '@/utils/direct/types';
import {
  ensureLocalServerStarted,
  getLocalTorrentStatus,
  pauseLocalTorrent,
  type LocalTorrentStatus,
} from '@/utils/localServer';
import { formatRealDebridErrorForLog, isRealDebridInfringingError, RD_USER_MESSAGES } from '@/utils/realDebridClient';
import { mergeLocalEpisode } from '@/utils/localDb';
import { resolvePlaybackAnilistId } from '@/metadata/anilistIdResolver';
import {
  buildStreamCacheKey,
  deleteCachedStreamResult,
  getCachedStreamResult,
  setCachedStreamResult,
} from '@/utils/streamCache';
import { MAX_PLAYBACK_ATTEMPTS, recordProviderPlayback } from '@/utils/providerHealth';
import { forgetDirectShowMatch, triedProvidersOf } from '@/utils/direct/race';
import { describeTriedProviders } from '@/hooks/useSourceHealth';
import { planPlaybackFailure } from '@/utils/direct/playbackRecovery';
import {
  buildLastWorkingKey,
  clearLastWorking,
  getLastWorking,
  setLastWorking,
  withWorkingSourceFirst,
} from '@/utils/lastWorkingStream';
import {
  type StreamingAdapterKey,
  type StreamResult,
  type StreamSource,
} from '@/utils/streamingApi';
import { getDebridToken, getKuhiApiBaseUrl, maybeProxyStreamUrl } from '@/utils/streamingEnv';
import {
  adapterKeyForEngine,
  buildStreamingApi,
  resolveActiveEngine,
  type ActiveEngine,
} from '@/utils/streamingSetup';
import { DEFAULT_ENABLED_PROVIDERS } from '@/utils/torrent/providers';
import { mergePlaybackPrefs } from '@/utils/playbackPrefs';
import { effectivePreferSub } from '@/utils/showPlaybackPrefs';
import { orderSourcesByQuality } from '@/components/player/streamQuality';
import { describeAutoSwitch, shouldDeferPlaybackError } from '@/components/player/sourceFallback';
import { searchTorrentsForEpisode } from '@/utils/torrent/search';
import { selectDownload } from '@/state/downloadsSlice';
import { playableFromRecord, type PlayableDownload } from '@/downloads/storage';
import type { TorrentResult } from '@/utils/torrent/types';

export type { ActiveEngine };

export interface PlayerSource {
  url: string;
  quality: string;
  isM3U8: boolean;
  streamType?: 'hls' | 'dash' | 'mp4' | 'embed';
}

interface UseEpisodeStreamArgs {
  anime: Record<string, any> | null;
  episode: { id?: string; attributes?: { number?: number; canonicalTitle?: string } } | null;
  onEpisodePoster?: (imageUrl: string) => void;
}

const DEFAULT_TORRENT_PREFS = {
  preferSub: true,
  minSeeders: 1,
  qualityFilter: 'any' as const,
  excludeBatch: false,
  maxResults: 30,
  enabledProviders: DEFAULT_ENABLED_PROVIDERS,
  autoPickTorrent: false,
};

export function useEpisodeStream({ anime, episode, onEpisodePoster }: UseEpisodeStreamArgs) {
  const settings = useSelector((state: RootState) => state.settings);
  const streamingMode = settings?.streamingMode ?? 'auto';
  const debridProvider: DebridProviderId = settings?.debridProvider ?? 'realdebrid';
  const debridTokens = settings?.debridTokens;
  const legacyRdToken = settings?.realDebridApiToken ?? '';
  const baseTorrentPrefs = settings?.torrentPrefs ?? DEFAULT_TORRENT_PREFS;
  // Per-show overrides: audio (sub/dub) and quality remembered for this anime win over the globals.
  const showOverride = settings?.showPlayback?.[String(anime?.idMal ?? 0)];
  const preferSub = effectivePreferSub(baseTorrentPrefs.preferSub, showOverride);
  const torrentPrefs = useMemo(
    () => (preferSub === baseTorrentPrefs.preferSub ? baseTorrentPrefs : { ...baseTorrentPrefs, preferSub }),
    [baseTorrentPrefs, preferSub]
  );
  const directPrefs = settings?.directPrefs;
  const globalPlayback = mergePlaybackPrefs(settings?.playback);
  const dataSaver = globalPlayback.dataSaver;
  const preferredQuality =
    typeof showOverride?.quality === 'number' ? showOverride.quality : globalPlayback.preferredQuality;
  const dataSaverRef = useRef(dataSaver);
  dataSaverRef.current = dataSaver;
  const preferredQualityRef = useRef(preferredQuality);
  preferredQualityRef.current = preferredQuality;
  const kuhiApiUrl = getKuhiApiBaseUrl(settings?.kuhiApiUrl);
  const hasUserKuhiUrl = Boolean(settings?.kuhiApiUrl?.trim());
  const effectiveDebridToken = getDebridToken(debridProvider, debridTokens, legacyRdToken);

  // A finished download of this episode plays from disk (read at resolve time via ref, so a
  // download completing mid-playback doesn't swap the stream).
  const downloadRecord = useSelector((state: RootState) =>
    Platform.OS === 'web'
      ? null
      : selectDownload(state, Number(anime?.idMal ?? 0), episode?.attributes?.number ?? 0)
  );
  const downloadRecordRef = useRef(downloadRecord);
  downloadRecordRef.current = downloadRecord;
  /** The current sources are a local download (no fallback / last-working bookkeeping). */
  const playingLocalRef = useRef(false);

  const [engineOverride, setEngineOverride] = useState<ActiveEngine | null>(null);
  const [directProviderOverride, setDirectProviderOverride] = useState<DirectProviderId | 'auto' | null>(null);

  const activeEngine: ActiveEngine = useMemo(
    () => resolveActiveEngine({ streamingMode, effectiveDebridToken, hasUserKuhiUrl }, engineOverride),
    [engineOverride, streamingMode, effectiveDebridToken, hasUserKuhiUrl]
  );

  const activeAdapterKey: StreamingAdapterKey = useMemo(
    () => adapterKeyForEngine(activeEngine, debridProvider),
    [activeEngine, debridProvider]
  );

  const streamingApi = useMemo(
    () =>
      buildStreamingApi({
        engine: activeEngine,
        debridProvider,
        debridToken: effectiveDebridToken,
        torrentPrefs,
        enabledDirectProviders: directPrefs?.enabledProviders,
        preferredDirectProvider: directProviderOverride ?? directPrefs?.preferredProvider ?? 'auto',
        kuhiApiUrl,
      }),
    [
      activeEngine,
      effectiveDebridToken,
      kuhiApiUrl,
      debridProvider,
      torrentPrefs,
      directPrefs?.enabledProviders,
      directPrefs?.preferredProvider,
      directProviderOverride,
    ]
  );

  const [loading, setLoading] = useState(false);
  const [resolvingProvider, setResolvingProvider] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [sources, setSources] = useState<PlayerSource[]>([]);
  const [subtitles, setSubtitles] = useState<DirectSubtitle[]>([]);
  const [availableStreams, setAvailableStreams] = useState<StreamSource[]>([]);
  const [selectedStreamIndex, setSelectedStreamIndex] = useState(0);
  const [headers, setHeaders] = useState<Headers | null>(null);
  const [episodeImage, setEpisodeImage] = useState<string | null>(null);
  const [activeSourceLabel, setActiveSourceLabel] = useState<string | null>(null);

  const [selectedTorrent, setSelectedTorrent] = useState<TorrentResult | null>(null);
  const [torrentResults, setTorrentResults] = useState<TorrentResult[]>([]);
  const [sourceDrawerVisible, setSourceDrawerVisible] = useState(false);
  const [torrentSearchLoading, setTorrentSearchLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState<string | null>(null);
  const [activeTorrentInfoHash, setActiveTorrentInfoHash] = useState<string | null>(null);
  const [torrentStatus, setTorrentStatus] = useState<LocalTorrentStatus | null>(null);

  const [fallbackNote, setFallbackNote] = useState<string | null>(null);
  /** Bumped to remount the player on the same stream (retry after a background error). */
  const [reloadNonce, setReloadNonce] = useState(0);

  const requestIdRef = useRef(0);
  /** Automatic-fallback bookkeeping (reset on every user-driven fetch / episode change). */
  const attemptsRef = useRef(0);
  const triedProvidersRef = useRef<Set<DirectProviderId>>(new Set());
  /** Providers that already got their one re-resolve retry after a playback failure. */
  const reresolvedRef = useRef<Set<string>>(new Set());
  /** Clear "try another source" message when automatic recovery is exhausted. */
  const [playbackHint, setPlaybackHint] = useState<string | null>(null);
  const currentProviderIdRef = useRef<DirectProviderId | null>(null);
  const currentCacheKeyRef = useRef<string | null>(null);
  /** AniList id the last direct/Kuhi fetch used (mapped from the MAL id for fallback records). */
  const resolvedAnilistIdRef = useRef<number | null>(null);
  const lastHandledErrorUrlRef = useRef<string | null>(null);
  const fallbackFetchRef = useRef(false);
  const fallbackNoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A playback error reported while the app was in the background (retried on return). */
  const deferredErrorRef = useRef(false);
  /** Label of the source that failed when an automatic fallback started (cleared once it plays). */
  const autoSwitchFromRef = useRef<string | null>(null);
  const activeSourceLabelRef = useRef<string | null>(null);
  /** Identity of the request the current sources were resolved for. */
  const loadedIdentityRef = useRef<string | null>(null);
  const sourcesCountRef = useRef(0);
  /** Picture-in-picture is showing the video while the app is backgrounded. */
  const pipActiveRef = useRef(false);
  /** Fallback notice produced while not in the foreground: shown on return so it isn't missed. */
  const pendingNoteRef = useRef<string | null>(null);
  sourcesCountRef.current = sources.length;
  activeSourceLabelRef.current = activeSourceLabel;
  const streamIdentity = `${anime?.idMal ?? anime?.id ?? ''}|${episode?.id ?? ''}|${activeEngine}|${debridProvider}|${directProviderOverride ?? ''}`;
  const streamIdentityRef = useRef(streamIdentity);
  streamIdentityRef.current = streamIdentity;
  const resultHeadersRef = useRef<Headers | null>(null);
  const activeTorrentInfoHashRef = useRef<string | null>(null);
  /** Raw result currently playing + the persisted last-working key it belongs to. */
  const lastResultRef = useRef<StreamResult | null>(null);
  const lastWorkingKeyRef = useRef<string | null>(null);
  const savedSignatureRef = useRef<string | null>(null);

  const devStreamUrl = typeof DEV_STREAM_URL === 'string' ? String(DEV_STREAM_URL).trim() : '';

  const pauseActiveP2PTorrent = useCallback(() => {
    const hash = activeTorrentInfoHashRef.current;
    if (hash) {
      activeTorrentInfoHashRef.current = null;
      setActiveTorrentInfoHash(null);
      setTorrentStatus(null);
      pauseLocalTorrent(hash).catch(() => {});
    }
  }, []);

  useEffect(() => {
    return () => {
      pauseActiveP2PTorrent();
    };
  }, [pauseActiveP2PTorrent]);

  useEffect(() => {
    if (!activeTorrentInfoHash) {
      setTorrentStatus(null);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      const st = await getLocalTorrentStatus(activeTorrentInfoHash);
      if (!cancelled && st) setTorrentStatus(st);
    };
    poll();
    const timer = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeTorrentInfoHash]);

  const showFallbackNote = useCallback((note: string | null, durationMs = 8000) => {
    if (fallbackNoteTimerRef.current) clearTimeout(fallbackNoteTimerRef.current);
    setFallbackNote(note);
    if (note) {
      fallbackNoteTimerRef.current = setTimeout(() => setFallbackNote(null), durationMs);
    }
  }, []);

  const resetFallback = useCallback(() => {
    attemptsRef.current = 0;
    triedProvidersRef.current = new Set();
    reresolvedRef.current = new Set();
    setPlaybackHint(null);
    lastHandledErrorUrlRef.current = null;
    fallbackFetchRef.current = false;
    autoSwitchFromRef.current = null;
    deferredErrorRef.current = false;
    showFallbackNote(null);
  }, [showFallbackNote]);

  const applyStreamResult = useCallback(
    async (result: StreamResult, fallbackLabel?: string, opts?: { preserveOrder?: boolean; local?: boolean }) => {
      lastResultRef.current = result;
      playingLocalRef.current = Boolean(opts?.local);
      if (!result.sources.length) {
        resultHeadersRef.current = null;
        setSources([]);
        setSubtitles([]);
        setAvailableStreams([]);
        setHeaders(null);
        setEpisodeImage(null);
        setStreamError('Stream server returned no playable sources.');
        return;
      }

      if (Platform.OS === 'android') {
        await ensureLocalServerStarted();
      }

      if (result.torrentInfoHash) {
        activeTorrentInfoHashRef.current = result.torrentInfoHash;
        setActiveTorrentInfoHash(result.torrentInfoHash);
      } else {
        pauseActiveP2PTorrent();
      }

      resultHeadersRef.current = (result.headers ?? null) as Headers | null;
      // Highest resolution first (lowest with Data saver); fallback walks the rest in order.
      const ordered = opts?.preserveOrder ? result.sources : orderSourcesByQuality(result.sources, dataSaverRef.current, preferredQualityRef.current);
      setAvailableStreams(ordered);
      setSubtitles(result.subtitles ?? []);
      setSelectedStreamIndex(0);
      const first = ordered[0];
      const effectiveHeaders = (first.headers ?? resultHeadersRef.current ?? null) as Headers | null;
      const { url: finalUrl, clearHeaders } = maybeProxyStreamUrl(
        first.url,
        effectiveHeaders,
        first.isM3U8,
        { streamType: first.streamType }
      );
      setSources([
        {
          url: finalUrl,
          quality: first.quality,
          isM3U8: first.isM3U8,
          streamType: first.streamType,
        },
      ]);
      setHeaders(clearHeaders ? null : effectiveHeaders);
      setEpisodeImage(result.episodeImage ?? null);
      setActiveSourceLabel(result.providerName ?? fallbackLabel ?? null);
      activeSourceLabelRef.current = result.providerName ?? fallbackLabel ?? null;
      loadedIdentityRef.current = streamIdentityRef.current;
      currentProviderIdRef.current = (result.providerId as DirectProviderId | undefined) ?? null;
      lastHandledErrorUrlRef.current = null;
      if (fallbackFetchRef.current) {
        fallbackFetchRef.current = false;
        showFallbackNote(`Trying ${result.providerName ?? 'next source'}…`);
      }

      const malId = anime?.idMal as number | undefined;
      const epNum = episode?.attributes?.number;
      if (malId != null && epNum != null && result.episodeImage) {
        await mergeLocalEpisode(malId, epNum, { image: result.episodeImage }).catch(() => {});
        onEpisodePoster?.(result.episodeImage);
      }
    },
    [anime?.idMal, episode?.attributes?.number, onEpisodePoster, pauseActiveP2PTorrent, showFallbackNote]
  );

  const selectDirectSourceIndex = useCallback(
    (idx: number) => {
      const picked = availableStreams[idx];
      if (!picked) return;
      setSelectedStreamIndex(idx);
      const effectiveHeaders = (picked.headers ?? resultHeadersRef.current ?? null) as Headers | null;
      const { url: finalUrl, clearHeaders } = maybeProxyStreamUrl(
        picked.url,
        effectiveHeaders,
        picked.isM3U8,
        { streamType: picked.streamType }
      );
      setSources([
        {
          url: finalUrl,
          quality: picked.quality,
          isM3U8: picked.isM3U8,
          streamType: picked.streamType,
        },
      ]);
      setHeaders(clearHeaders ? null : effectiveHeaders);
      setStreamError(null);
    },
    [availableStreams]
  );

  const handleStreamError = useCallback(
    (error: unknown) => {
      // A remembered debrid/torrent source that no longer resolves must not be reused again.
      if ((activeEngine === 'debrid' || activeEngine === 'torrent') && lastWorkingKeyRef.current) {
        clearLastWorking(lastWorkingKeyRef.current).catch(() => {});
        savedSignatureRef.current = null;
      }
      setSources([]);
      setSubtitles([]);
      setHeaders(null);
      setEpisodeImage(null);
      const status = (error as { response?: { status?: number } })?.response?.status;
      const message = error instanceof Error ? error.message : 'Could not load stream.';
      if (__DEV__) {
        console.warn('[Stream] fetchStream failed:', {
          engine: activeEngine,
          status,
          message,
          error: formatRealDebridErrorForLog(error),
        });
      }

      if (activeEngine === 'debrid' && (!streamingApi || message.includes('not configured'))) {
        const meta = getDebridProviderMeta(debridProvider);
        setStreamError(
          `Add your ${meta.name} API key in Settings, or switch to Torrent (P2P) / Direct.`
        );
        return;
      }

      if (status === 429) {
        setStreamError('Too many requests. Wait a moment and try again.');
      } else if (status && status >= 500) {
        setStreamError('Streaming service is temporarily unavailable. Try again later.');
      } else if (
        isRealDebridInfringingError(error) ||
        message === RD_USER_MESSAGES.infringingFileExhausted
      ) {
        setStreamError(message);
        if (torrentResults.length > 0) setSourceDrawerVisible(true);
      } else {
        // Direct: name the providers this attempt went through and which are down right now.
        const tried =
          activeEngine === 'direct' ? [...new Set([...triedProvidersRef.current, ...triedProvidersOf(error)])] : [];
        const detail = tried.length ? describeTriedProviders(tried) : null;
        setStreamError(detail ? `${message} ${detail}` : message);
      }
    },
    [activeEngine, streamingApi, debridProvider, torrentResults.length]
  );

  const fetchDirectOrKuhi = useCallback(
    async (bypassCache = false, isFallback = false) => {
      if (!anime || !episode) return;
      if (!streamingApi) {
        setStreamError(
          activeEngine === 'kuhi'
            ? 'Set your Kuhi / anime-api Server URL in Settings.'
            : 'No direct streaming providers enabled in Settings.'
        );
        return;
      }

      if (Platform.OS === 'android') {
        await ensureLocalServerStarted();
      }

      const epNum = episode.attributes?.number ?? 1;
      // Fallback (Jikan / Kitsu) records carry only a MAL id: map it to the AniList id direct
      // providers need. Kuhi can still go by title when no source knows the id.
      const anilistId = await resolvePlaybackAnilistId(anime);
      resolvedAnilistIdRef.current = anilistId;
      const animeKey = anilistId ? String(anilistId) : `mal:${anime.idMal ?? ''}`;
      const audio: 'sub' | 'dub' = torrentPrefs.preferSub ? 'sub' : 'dub';
      const chosenDirect = directProviderOverride ?? directPrefs?.preferredProvider ?? 'auto';
      const cacheKey = buildStreamCacheKey({
        mode: activeAdapterKey,
        animeKey,
        episode: epNum,
        audio,
        extra: chosenDirect,
      });

      currentCacheKeyRef.current = cacheKey;
      const lwsKey = buildLastWorkingKey({
        kind: 'direct',
        animeKey,
        episode: epNum,
        audio,
      });
      lastWorkingKeyRef.current = lwsKey;
      const reqId = ++requestIdRef.current;
      if (!bypassCache) {
        const cached = getCachedStreamResult(cacheKey);
        if (cached) {
          setStreamError(null);
          await applyStreamResult(cached);
          return;
        }
        // The stream that last played for this episode goes first; only hunt again if it fails.
        const saved = await getLastWorking(lwsKey);
        if (reqId !== requestIdRef.current) return;
        if (saved?.kind === 'direct') {
          setStreamError(null);
          await applyStreamResult(saved.result, undefined, { preserveOrder: true });
          return;
        }
      }

      fallbackFetchRef.current = isFallback;
      // Do not show the previous provider's name while the new one is being fetched.
      setActiveSourceLabel(null);
      currentProviderIdRef.current = null;
      setResolvingProvider(true);
      setLoading(true);
      setStreamError(null);
      setSources([]);
      setSubtitles([]);
      setAvailableStreams([]);
      const providerLabel =
        activeEngine === 'kuhi'
          ? 'Kuhi API'
          : chosenDirect !== 'auto'
            ? getDirectProviderMeta(chosenDirect)?.name ?? chosenDirect
            : 'direct providers';
      setLoadingMessage(
        isFallback
          ? 'Trying next source…'
          : chosenDirect !== 'auto' || activeEngine === 'kuhi'
            ? `Fetching stream from ${providerLabel}…`
            : 'Finding stream…'
      );
      const onProgress = ({ done, total }: { done: number; total: number }) => {
        if (reqId !== requestIdRef.current || chosenDirect !== 'auto') return;
        setLoadingMessage(
          `${isFallback ? 'Trying next source' : 'Finding stream'}… ${done}/${total} sources`
        );
      };

      try {
        const result = await streamingApi.fetchStream(String(anilistId || anime.idMal || ''), epNum, {
          anilistId: anilistId ?? undefined,
          malId: anime.idMal ?? undefined,
          titleRomaji: anime.title?.romaji ?? undefined,
          titleEnglish: anime.title?.english ?? undefined,
          dub: !torrentPrefs.preferSub,
          format: anime.format ?? undefined,
          status: anime.status ?? undefined,
          episodes: anime.episodes ?? undefined,
          seasonYear: anime.seasonYear ?? undefined,
          directProvider: chosenDirect,
          excludeProviders: isFallback ? [...triedProvidersRef.current] : undefined,
          onProgress,
        });
        if (reqId !== requestIdRef.current) return;
        setCachedStreamResult(cacheKey, result, false);
        await applyStreamResult(result);
      } catch (err) {
        if (reqId !== requestIdRef.current) return;
        handleStreamError(err);
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setResolvingProvider(false);
          setLoadingMessage(null);
        }
      }
    },
    [
      anime,
      episode,
      streamingApi,
      activeEngine,
      activeAdapterKey,
      torrentPrefs.preferSub,
      directPrefs?.preferredProvider,
      directProviderOverride,
      applyStreamResult,
      handleStreamError,
    ]
  );

  const fetchTorrentOrDebrid = useCallback(
    async (torrent: TorrentResult, bypassCache = false) => {
      if (!anime || !episode) return;
      if (__DEV__ && devStreamUrl) {
        setStreamError(null);
        setEpisodeImage(null);
        const devHeaders =
          DEV_STREAM_REFERER || DEV_STREAM_ORIGIN
            ? {
                Referer: typeof DEV_STREAM_REFERER === 'string' ? DEV_STREAM_REFERER : 'https://lightningspark77.pro/',
                Origin: typeof DEV_STREAM_ORIGIN === 'string' ? DEV_STREAM_ORIGIN : 'https://lightningspark77.pro',
                'User-Agent':
                  typeof DEV_STREAM_USER_AGENT === 'string' && DEV_STREAM_USER_AGENT.trim()
                    ? DEV_STREAM_USER_AGENT.trim()
                    : 'Mozilla/5.0 (Windows NT 10.0; rv:109.0) Gecko/20100101 Firefox/115.0',
              }
            : null;
        const isM3U8 = devStreamUrl.includes('.m3u8');
        const { url, clearHeaders } = maybeProxyStreamUrl(devStreamUrl, devHeaders, isM3U8);
        setSources([{ url, quality: 'dev', isM3U8 }]);
        setHeaders(clearHeaders ? null : devHeaders);
        return;
      }

      const isP2P = activeEngine === 'torrent';
      const meta = getDebridProviderMeta(debridProvider);
      if (!streamingApi) {
        setStreamError(
          isP2P
            ? 'In-phone torrent server is unavailable on this platform.'
            : `Add your ${meta.name} API key in Settings, or switch to Torrent (P2P) / Direct.`
        );
        return;
      }

      if (Platform.OS === 'android') {
        await ensureLocalServerStarted();
      }

      const epNum = episode.attributes?.number ?? 1;
      const cacheKey = buildStreamCacheKey({
        mode: isP2P ? 'torrent' : debridProvider,
        animeKey: String(anime.idMal ?? anime.id ?? ''),
        episode: epNum,
        audio: torrentPrefs.preferSub ? 'sub' : 'dub',
        extra: torrent.hash,
      });

      lastWorkingKeyRef.current = buildLastWorkingKey({
        kind: 'torrent',
        animeKey: `${anime.idMal ?? anime.id ?? ''}|${isP2P ? 'p2p' : debridProvider}`,
        episode: epNum,
        audio: torrentPrefs.preferSub ? 'sub' : 'dub',
      });
      if (!isP2P && !bypassCache) {
        const cached = getCachedStreamResult(cacheKey);
        if (cached) {
          setStreamError(null);
          await applyStreamResult(cached, `${meta.name} · ${torrent.provider}`);
          return;
        }
      }

      const reqId = ++requestIdRef.current;
      setLoading(true);
      setStreamError(null);
      setLoadingMessage(isP2P ? 'Connecting to torrent peers…' : `Adding to ${meta.name}…`);
      const cacheTimer = setTimeout(() => {
        if (reqId === requestIdRef.current) {
          setLoadingMessage(isP2P ? 'Fetching torrent metadata…' : 'Waiting for debrid cache…');
        }
      }, 6000);

      try {
        const result = await streamingApi.fetchStream(torrent.hash, epNum, {
          magnet: torrent.magnet,
          torrentHash: torrent.hash,
          titleRomaji: anime.title?.romaji ?? undefined,
          titleEnglish: anime.title?.english ?? undefined,
          dub: !torrentPrefs.preferSub,
        });
        clearTimeout(cacheTimer);
        if (reqId !== requestIdRef.current) return;
        if (!isP2P) {
          setCachedStreamResult(cacheKey, result, true);
        }
        await applyStreamResult(
          result,
          isP2P ? `P2P · ${torrent.provider}` : `${meta.name} · ${torrent.provider}`
        );
      } catch (err) {
        clearTimeout(cacheTimer);
        if (reqId !== requestIdRef.current) return;
        handleStreamError(err);
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setLoadingMessage(null);
        }
      }
    },
    [
      anime,
      episode,
      devStreamUrl,
      activeEngine,
      debridProvider,
      streamingApi,
      torrentPrefs.preferSub,
      applyStreamResult,
      handleStreamError,
    ]
  );

  const applyLocalDownload = useCallback(
    (local: PlayableDownload) => {
      ++requestIdRef.current; // drop any in-flight network resolve
      playingLocalRef.current = true;
      lastWorkingKeyRef.current = null;
      currentCacheKeyRef.current = null;
      savedSignatureRef.current = null;
      resetFallback();
      pauseActiveP2PTorrent();
      setSelectedTorrent(null);
      setTorrentResults([]);
      setSourceDrawerVisible(false);
      setTorrentSearchLoading(false);
      setLoading(false);
      setResolvingProvider(false);
      setLoadingMessage(null);
      setStreamError(null);
      void applyStreamResult(
        {
          sources: [
            {
              url: local.uri,
              quality: local.quality,
              isM3U8: local.isM3U8,
              streamType: local.isM3U8 ? 'hls' : 'mp4',
            },
          ],
          subtitles: local.subtitles,
          headers: null,
          providerName: 'Downloaded',
        },
        'Downloaded',
        { preserveOrder: true, local: true }
      );
    },
    [applyStreamResult, pauseActiveP2PTorrent, resetFallback]
  );

  // Main trigger whenever episode, anime, or active engine changes.
  useEffect(() => {
    if (!anime || !episode) {
      setResolvingProvider(false);
      return;
    }
    // Never re-resolve (and possibly land on another provider) behind the user's back: while the
    // app is in the background, keep the stream that is already loaded for this same request.
    if (
      AppState.currentState !== 'active' &&
      sourcesCountRef.current > 0 &&
      loadedIdentityRef.current === streamIdentityRef.current
    ) {
      return;
    }

    // Downloaded: play from disk, before any engine work (no torrent search / picker offline).
    // An explicit engine / provider pick in the Sources drawer streams online instead.
    const local = !engineOverride && !directProviderOverride ? playableFromRecord(downloadRecordRef.current) : null;
    if (local) {
      applyLocalDownload(local);
      return;
    }
    playingLocalRef.current = false;

    if (__DEV__ && devStreamUrl) {
      fetchTorrentOrDebrid({
        title: 'Dev Stream',
        magnet: '',
        hash: 'dev',
        seeders: 1,
        leechers: 0,
        size: '',
        date: '',
        provider: 'nyaa',
      });
      return;
    }

    resetFallback();
    if (activeEngine === 'direct' || activeEngine === 'kuhi') {
      pauseActiveP2PTorrent();
      setSelectedTorrent(null);
      setTorrentResults([]);
      setSourceDrawerVisible(false);
      fetchDirectOrKuhi(false);
      return;
    }

    // Debrid or P2P Torrent mode: search torrents first
    if (!streamingApi) {
      setResolvingProvider(false);
      const meta = getDebridProviderMeta(debridProvider);
      setStreamError(
        activeEngine === 'torrent'
          ? 'In-phone torrent server is unavailable on this platform.'
          : `Add your ${meta.name} API key in Settings, or switch to Torrent (P2P) / Direct.`
      );
      return;
    }

    let cancelled = false;
    setSelectedTorrent(null);
    setTorrentResults([]);
    setSources([]);
    setSourceDrawerVisible(false);
    setStreamError(null);
    setResolvingProvider(true);
    setTorrentSearchLoading(true);
    setLoadingMessage('Searching torrents…');

    // Reuse the torrent that last played for this episode (no picker, no waiting on the search).
    const torrentKey = buildLastWorkingKey({
      kind: 'torrent',
      animeKey: `${anime.idMal ?? anime.id ?? ''}|${activeEngine === 'torrent' ? 'p2p' : debridProvider}`,
      episode: episode.attributes?.number ?? 1,
      audio: torrentPrefs.preferSub ? 'sub' : 'dub',
    });
    let reusingSaved = false;

    getLastWorking(torrentKey)
      .then((saved) => {
        if (cancelled) return null;
        if (saved?.kind === 'torrent') {
          reusingSaved = true;
          setSelectedTorrent(saved.torrent);
        }
        return searchTorrentsForEpisode(
          {
            titleRomaji: anime.title?.romaji,
            titleEnglish: anime.title?.english,
            episodeNum: episode.attributes?.number ?? 1,
            dub: !torrentPrefs.preferSub,
          },
          {
            ...torrentPrefs,
            penalizeRdBlocked: activeEngine === 'debrid' && debridProvider === 'realdebrid',
          }
        );
      })
      .then((ranked) => {
        if (cancelled || !ranked) return;
        setTorrentResults(ranked);
        if (reusingSaved) return; // the saved torrent is already loading; picker stays available via Sources
        if (ranked.length > 0) {
          if (torrentPrefs.autoPickTorrent) {
            setSelectedTorrent(ranked[0]);
          } else {
            setSourceDrawerVisible(true);
          }
        } else {
          setStreamError('No torrents found for this episode. Try Direct streaming or adjust Settings.');
        }
      })
      .catch(() => {
        if (cancelled || reusingSaved) return;
        setStreamError('Could not search torrents. Try Direct streaming or check your connection.');
      })
      .finally(() => {
        if (!cancelled) {
          setTorrentSearchLoading(false);
          setResolvingProvider(false);
          if (!reusingSaved) setLoadingMessage(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    anime?.id,
    anime?.idMal,
    anime?.title?.romaji,
    anime?.title?.english,
    episode?.id,
    activeEngine,
    debridProvider,
    streamingApi,
    directProviderOverride,
    devStreamUrl,
  ]);

  useEffect(() => {
    if ((activeEngine !== 'debrid' && activeEngine !== 'torrent') || !anime || !episode || !selectedTorrent) {
      return;
    }
    if (playingLocalRef.current) return;
    fetchTorrentOrDebrid(selectedTorrent, false);
  }, [activeEngine, selectedTorrent?.hash, anime?.idMal, episode?.id, streamingApi]);

  const retryCurrent = useCallback(() => {
    if (activeEngine === 'debrid' || activeEngine === 'torrent') {
      if (selectedTorrent) {
        fetchTorrentOrDebrid(selectedTorrent, true);
      } else if (torrentResults.length > 0) {
        setSourceDrawerVisible(true);
      }
      return;
    }
    resetFallback();
    fetchDirectOrKuhi(true);
  }, [activeEngine, selectedTorrent, torrentResults.length, fetchTorrentOrDebrid, fetchDirectOrKuhi, resetFallback]);

  const switchEngine = useCallback(
    (next: ActiveEngine) => {
      if (next !== 'torrent') {
        pauseActiveP2PTorrent();
      }
      setEngineOverride(next);
      setStreamError(null);
    },
    [pauseActiveP2PTorrent]
  );

  const pickDirectProvider = useCallback(
    (prov: DirectProviderId | 'auto') => {
      pauseActiveP2PTorrent();
      resetFallback();
      setDirectProviderOverride(prov);
      setEngineOverride('direct');
      setSourceDrawerVisible(false);
    },
    [pauseActiveP2PTorrent, resetFallback]
  );

  /**
   * Call when the player fails to play the current stream. Returns true if an automatic
   * fallback (next stream, then next provider) was started, false if the error should be shown.
   */
  const reportPlaybackError = useCallback(
    (_message?: string): boolean => {
      // Errors while backgrounded are usually the OS tearing down the decoder / connection, not a
      // dead source: don't burn the source or switch providers; reload the same stream on return.
      if (shouldDeferPlaybackError(AppState.currentState, pipActiveRef.current)) {
        deferredErrorRef.current = true;
        return true;
      }
      // A downloaded file that won't play: show the error, don't touch provider bookkeeping.
      if (playingLocalRef.current) return false;
      if (activeEngine !== 'direct' && activeEngine !== 'kuhi') {
        // Debrid / torrent: the remembered torrent just failed, don't offer it again.
        if (lastWorkingKeyRef.current) clearLastWorking(lastWorkingKeyRef.current).catch(() => {});
        savedSignatureRef.current = null;
        return false;
      }
      const url = sources[0]?.url ?? null;
      if (url && lastHandledErrorUrlRef.current === url) return true;
      lastHandledErrorUrlRef.current = url;

      const pid = currentProviderIdRef.current;
      const chosen = directProviderOverride ?? directPrefs?.preferredProvider ?? 'auto';
      const action = planPlaybackFailure({
        chosenProvider: chosen,
        failedProvider: pid,
        failedProviderName: activeSourceLabelRef.current ?? (pid ? getDirectProviderMeta(pid)?.name ?? pid : null),
        selectedStreamIndex,
        streamCount: availableStreams.length,
        attempts: attemptsRef.current,
        maxAttempts: MAX_PLAYBACK_ATTEMPTS,
        reresolveUsed: pid ? reresolvedRef.current.has(pid) : false,
        isDirect: activeEngine === 'direct',
      });
      const deadEnd = (message: string) => {
        autoSwitchFromRef.current = null;
        showFallbackNote(null);
        const tried = activeEngine === 'direct' ? [...new Set([...triedProvidersRef.current, ...(pid ? [pid] : [])])] : [];
        const detail = tried.length ? describeTriedProviders(tried) : null;
        setPlaybackHint(detail ? `${message} ${detail}` : message);
        return false;
      };
      if (action.kind === 'dead-end' && attemptsRef.current >= MAX_PLAYBACK_ATTEMPTS) return deadEnd(action.message);
      attemptsRef.current += 1;

      if (autoSwitchFromRef.current == null) autoSwitchFromRef.current = activeSourceLabelRef.current ?? '';
      if (action.kind === 'next-stream') {
        showFallbackNote('Trying another stream…');
        selectDirectSourceIndex(action.index);
        return true;
      }

      // Every stream of this provider failed: it is not a working source for this episode.
      let forgotten: Promise<boolean> = Promise.resolve(false);
      if (pid) {
        recordProviderPlayback(pid, false).catch(() => {});
        // A stale show match is a common cause: re-resolve it on next use instead of replaying it.
        const anilistId = Number(anime?.id ?? 0) || resolvedAnilistIdRef.current || 0;
        if (activeEngine === 'direct' && anilistId > 0) {
          forgotten = forgetDirectShowMatch(pid, anilistId).catch(() => false);
        }
      }
      if (currentCacheKeyRef.current) deleteCachedStreamResult(currentCacheKeyRef.current);
      if (lastWorkingKeyRef.current) clearLastWorking(lastWorkingKeyRef.current).catch(() => {});
      savedSignatureRef.current = null;

      if (action.kind === 'dead-end') return deadEnd(action.message);
      if (action.kind === 'reresolve-same' && pid) {
        reresolvedRef.current.add(pid);
        // The re-resolved stream may come back with the same URL: let its failure be handled too.
        lastHandledErrorUrlRef.current = null;
        showFallbackNote('Refreshing source…');
        // Only after the persisted match is gone, or the retry would just reuse the stale slug.
        void forgotten.then(() => fetchDirectOrKuhi(true, false));
        return true;
      }
      if (pid) triedProvidersRef.current.add(pid);
      showFallbackNote('Trying next source…');
      fetchDirectOrKuhi(true, true);
      return true;
    },
    [
      activeEngine,
      sources,
      selectedStreamIndex,
      availableStreams.length,
      selectDirectSourceIndex,
      directProviderOverride,
      directPrefs?.preferredProvider,
      fetchDirectOrKuhi,
      showFallbackNote,
      anime?.id,
    ]
  );

  /** Call when playback actually starts: records the provider as healthy and clears the fallback note. */
  const reportPlaybackStarted = useCallback(() => {
    const pid = currentProviderIdRef.current;
    if (pid && activeEngine === 'direct') recordProviderPlayback(pid, true).catch(() => {});
    // An automatic fallback just succeeded: say so briefly instead of switching silently.
    const switchNote =
      autoSwitchFromRef.current != null
        ? describeAutoSwitch(autoSwitchFromRef.current, activeSourceLabelRef.current)
        : null;
    autoSwitchFromRef.current = null;
    if (switchNote && AppState.currentState !== 'active') {
      pendingNoteRef.current = switchNote;
      showFallbackNote(null);
    } else {
      showFallbackNote(switchNote, 5000);
    }

    // Remember what actually played so the next visit starts it immediately (never a local file).
    const key = lastWorkingKeyRef.current;
    if (!key || playingLocalRef.current) return;
    if (activeEngine === 'direct' || activeEngine === 'kuhi') {
      const result = lastResultRef.current;
      const playing = availableStreams[selectedStreamIndex];
      if (!result || !playing) return;
      const sig = `${key}|${playing.url}`;
      if (savedSignatureRef.current === sig) return;
      savedSignatureRef.current = sig;
      const workingIndex = result.sources.findIndex((src) => src.url === playing.url);
      setLastWorking(key, {
        kind: 'direct',
        result: withWorkingSourceFirst(result, workingIndex < 0 ? 0 : workingIndex),
        savedAt: Date.now(),
      }).catch(() => {});
    } else if (selectedTorrent) {
      const sig = `${key}|${selectedTorrent.hash}`;
      if (savedSignatureRef.current === sig) return;
      savedSignatureRef.current = sig;
      setLastWorking(key, { kind: 'torrent', torrent: selectedTorrent, savedAt: Date.now() }).catch(() => {});
    }
  }, [activeEngine, showFallbackNote, availableStreams, selectedStreamIndex, selectedTorrent]);

  // Back in the foreground after a background error: reload the same stream (no provider switch).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      if (pendingNoteRef.current) {
        showFallbackNote(pendingNoteRef.current, 5000);
        pendingNoteRef.current = null;
      }
      if (!deferredErrorRef.current) return;
      deferredErrorRef.current = false;
      lastHandledErrorUrlRef.current = null;
      setStreamError(null);
      setReloadNonce((n) => n + 1);
    });
    return () => sub.remove();
  }, [showFallbackNote]);

  const setPictureInPictureActive = useCallback((active: boolean) => {
    pipActiveRef.current = active;
  }, []);

  useEffect(
    () => () => {
      if (fallbackNoteTimerRef.current) clearTimeout(fallbackNoteTimerRef.current);
    },
    []
  );

  return {
    activeEngine,
    debridProvider,
    effectiveDebridToken,
    kuhiApiUrl,
    torrentPrefs,
    directPrefs,
    directProviderOverride: directProviderOverride ?? directPrefs?.preferredProvider ?? 'auto',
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
    selectedTorrent,
    setSelectedTorrent,
    torrentResults,
    sourceDrawerVisible,
    setSourceDrawerVisible,
    torrentSearchLoading,
    retryCurrent,
    switchEngine,
    pickDirectProvider,
    selectDirectSourceIndex,
  };
}
