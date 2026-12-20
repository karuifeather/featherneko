import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import {
  View,
  Text,
  Platform,
  StyleSheet,
  Animated,
  Alert,
} from 'react-native';
import { Image } from 'expo-image';
import * as Brightness from 'expo-brightness';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVideoPlayer, VideoView, isPictureInPictureSupported } from 'expo-video';
import type { SubtitleTrack, VideoSource } from 'expo-video';
import * as Haptics from 'expo-haptics';
import { WebHLSPlayer, type WebHLSPlayerRef } from '@/components/web-hls-player';
import { DARK_HEX } from '@/constants/designTokens';
import type { DirectSubtitle } from '@/utils/direct/types';
import { useDispatch, useSelector } from 'react-redux';
import { setPlaybackPref } from '@/state/settingsSlice';
import type { RootState } from '@/state/store';
import { mergePlaybackPrefs } from '@/utils/playbackPrefs';
import { pickSubtitleForPref, subtitlePrefFromOption, type ShowSubtitlePref } from '@/utils/showPlaybackPrefs';
import { directFetchText } from '@/utils/direct/http';
import { findActiveSubtitleText, parseSubtitleText, type SubtitleCue } from '@/utils/subtitles';
import { formatVideoPlaybackError } from '@/utils/playbackError';
import type { NextEpisodeTrigger } from '@/components/player/episodeSession';
import { CastOverlay } from '@/components/player/CastOverlay';
import { useCastPlayback } from '@/components/player/useCastPlayback';
import {
  PlayerTopBar,
  PlayerCenterControls,
  PlayerBottomControls,
  PlayerStateOverlay,
  DoubleTapZone,
  PlayerOverlayGradients,
  PlayerGestureLayer,
  SeekRipple,
  SkipPill,
  PlayerSettingsSheet,
  PlayerInsetsBoundary,
  INLINE_PLAYER_INSETS,
  shouldSkipResumeSeek,
  SEEK_STEP_SECONDS,
  AUTOPLAY_COUNTDOWN_SECONDS,
  clampSeek,
  findActiveSegment,
  segmentKey,
  segmentLabel,
  parseMasterPlaylist,
  AUTO_QUALITY_ID,
  type HlsVariant,
  shouldShowNextEpisode,
  countdownRemaining,
  scrubTarget,
  volumeFromDrag,
  brightnessFromDrag,
  formatTime,
  scrubberXToTime,
  shouldShowManualIntroSkip,
  playingStateFromNative,
  MANUAL_INTRO_SKIP_SECONDS,
  buildQualityOptions,
  pickHlsVariantId,
  parseQualityOptionId,
  parseQualityHeight,
  type SkipSegment,
  type TapZone,
} from '@/components/player';

interface Source {
  url: string;
  quality: string;
  isM3U8: boolean;
  streamType?: 'hls' | 'dash' | 'mp4' | 'embed';
}

export interface Headers {
  Referer?: string;
  'User-Agent'?: string;
  Origin?: string;
  Authorization?: string;
  [key: string]: string | undefined;
}

interface VideoPlayerControlsProps {
  sources: Source[];
  headers: Headers | null;
  subtitles?: DirectSubtitle[];
  posterUri?: string | null;
  autoPlay?: boolean;
  onPlayStarted?: () => void;
  onOpenSources?: () => void;
  /** Shown instead of the raw decoder error once automatic recovery is exhausted ("try another source"). */
  errorHint?: string | null;
  /** Retry while errorHint is showing: re-run the source search instead of replaying the dead stream. */
  onRetryHint?: () => void;
  initialSeekToSeconds?: number;
  /**
   * Periodic / final progress. `durationSeconds` is this player's own duration (0 if unknown),
   * so the receiver never has to judge completion against another episode's duration.
   */
  onProgress?: (currentTimeSeconds: number, durationSeconds: number) => void;
  /** Controlled fullscreen (owned by the screen so it survives episode switches). */
  isFullscreen?: boolean;
  /** Fired when the video's intrinsic width/height ratio becomes known */
  onAspectRatioChange?: (ratio: number) => void;
  onFullscreenChange?: (fullscreen: boolean) => void;
  /** When true, show custom controls overlay (for parent to control visibility) */
  controlsVisible?: boolean;
  /** Called when user single-taps overlay (to hide) */
  onOverlayTap?: () => void;
  /** Back navigation (rendered in top zone) */
  onBack?: () => void;
  /** Anime title for top bar */
  animeTitle?: string | null;
  /** Episode title for top bar */
  episodeTitle?: string | null;
  /** Episode number for top bar */
  episodeNumber?: number | null;
  /** Skip intro/recap/outro segments, in seconds */
  skipSegments?: SkipSegment[];
  /** Automatically skip segments as soon as they start */
  autoSkipSegments?: boolean;
  /** Fired once when the video reaches its end */
  onEnded?: () => void;
  /**
   * When provided, a "Next episode" pill is shown near the end / during outro. Called with how it
   * was triggered (autoplay-next vs a press) and the live position, so a manual skip isn't
   * mistaken for a finished episode.
   */
  onNextEpisode?: (trigger: NextEpisodeTrigger) => void;
  /** Short pill label, e.g. "Next: Ep 2" */
  nextEpisodeLabel?: string;
  /** Longer screen-reader label for the next-episode pill */
  nextEpisodeAccessibilityLabel?: string;
  /**
   * Previous episode. When this or onNextEpisode is provided, the center controls show
   * Previous / Next episode buttons (Next reuses onNextEpisode as a manual press).
   */
  onPreviousEpisode?: () => void;
  /** Screen-reader label for the previous-episode button, e.g. "Previous episode, Episode 3" */
  previousEpisodeAccessibilityLabel?: string;
  /** After the video ends, count down 5s then call onNextEpisode */
  autoplayNext?: boolean;
  onDuration?: (seconds: number) => void;
  defaultPlaybackRate?: number;
  /** Called with the raw error message on every playback error (native or HLS web) */
  onPlaybackError?: (message: string) => void;
  /** Picture-in-picture started / stopped (playback stays visible while the app is backgrounded). */
  onPictureInPictureChange?: (active: boolean) => void;
  /** Turn captions on automatically when a track exists (default true). */
  subtitlesDefault?: boolean;
  /** All direct/HLS streams the provider returned (listed under Quality in settings). */
  streamOptions?: { quality?: string | null; isM3U8?: boolean }[];
  activeStreamIndex?: number;
  onSelectStream?: (index: number) => void;
  /** Sub/Dub preference; selector shown only when onChangeAudio is provided. */
  audioPreference?: 'sub' | 'dub';
  onChangeAudio?: (audio: 'sub' | 'dub') => void;
  /** True once the AniSkip lookup finished (enables the manual +85s chip when there's no intro). */
  skipSegmentsResolved?: boolean;
  /** Mini-player mode: video surface only (no overlays, gestures or sheets). Tree stays identical so the surface never remounts. */
  miniMode?: boolean;
  /** Mirrors play/pause so a host (mini player) can render its own button. */
  onPlayingChange?: (playing: boolean) => void;
  /** Filled with an imperative play/pause toggle for hosts that render their own controls. */
  controllerRef?: { current: { toggle: () => void } | null };
  /** Preferred quality (max height, 0 = Auto) for this show; defaults to the global pref. */
  preferredQuality?: number;
  /** Subtitle language/label to select first (per-show pref), before the default/English rule. */
  preferredSubtitle?: { lang: string; label?: string } | null;
  /** User changes in the settings sheet (hosts remember them per show). */
  onUserChangeRate?: (rate: number) => void;
  onUserChangeSubtitle?: (pref: ShowSubtitlePref) => void;
  onUserChangeQuality?: (height: number) => void;
  /** Shows an auto-skip intro toggle in the settings sheet. */
  onChangeAutoSkip?: (enabled: boolean) => void;
  /** Shows "Reset playback preferences for this show" in the settings sheet. */
  onResetShowPrefs?: () => void;
}

/** Max time to hold the loading state while waiting to seek to the resume position. */
const RESUME_SEEK_HOLD_MS = 8000;

const CONTROLS_HIDE_MS = 3000;
const SKIP_PILL_VISIBLE_MS = 8000;

function buildExpoVideoSource(
  uri: string,
  headers: Headers | null,
  isM3U8: boolean,
  streamType?: 'hls' | 'dash' | 'mp4' | 'embed'
): VideoSource {
  if (!uri) return null;
  const base: {
    uri: string;
    headers?: Record<string, string>;
    contentType?: 'hls' | 'dash';
  } = {
    uri,
  };
  if (headers && Object.keys(headers).length > 0) {
    const rec: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      if (v != null && typeof v === 'string') rec[k] = v;
    }
    if (Object.keys(rec).length > 0) {
      base.headers = rec;
    }
  }
  if (streamType === 'dash' || /\.mpd(\?|$)/i.test(uri)) {
    base.contentType = 'dash';
  } else if (isM3U8 || streamType === 'hls') {
    base.contentType = 'hls';
  }
  return base;
}

interface UnifiedSubtitleOption {
  id: string;
  kind: 'external' | 'embedded';
  label: string;
  srclang: string;
  external?: DirectSubtitle;
  embedded?: SubtitleTrack;
}

function isEnglishLang(val?: string | null): boolean {
  if (!val) return false;
  return /^(en|eng|en-us|en-gb|english)/i.test(val.trim());
}

const DEFAULT_ASPECT = 16 / 9;

/** Local proxy & torrent servers support HTTP 206 byte-range seeking. */
const SEEK_ENABLED = true;

const VideoPlayerControls = ({
  sources,
  headers,
  subtitles = [],
  posterUri,
  autoPlay = false,
  onPlayStarted,
  onOpenSources,
  errorHint,
  onRetryHint,
  initialSeekToSeconds,
  onProgress,
  isFullscreen: isFullscreenProp,
  onAspectRatioChange,
  onFullscreenChange,
  onOverlayTap,
  onBack,
  animeTitle,
  episodeTitle,
  episodeNumber,
  skipSegments,
  autoSkipSegments = false,
  onEnded,
  onNextEpisode,
  nextEpisodeLabel,
  nextEpisodeAccessibilityLabel,
  onPreviousEpisode,
  previousEpisodeAccessibilityLabel,
  autoplayNext = false,
  onDuration,
  defaultPlaybackRate = 1,
  onPlaybackError,
  onPictureInPictureChange,
  subtitlesDefault = true,
  streamOptions,
  activeStreamIndex = 0,
  onSelectStream,
  audioPreference,
  onChangeAudio,
  skipSegmentsResolved = false,
  miniMode = false,
  onPlayingChange,
  controllerRef,
  preferredQuality: preferredQualityProp,
  preferredSubtitle = null,
  onUserChangeRate,
  onUserChangeSubtitle,
  onUserChangeQuality,
  onChangeAutoSkip,
  onResetShowPrefs,
}: VideoPlayerControlsProps) => {
  const [hasStartedPlaying, setHasStartedPlaying] = useState(autoPlay);
  const [videoAspectRatio, setVideoAspectRatio] = useState<number | null>(null);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState<number | undefined>(undefined);
  const [scrubberWidth, setScrubberWidth] = useState(0);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [embeddedSubTracks, setEmbeddedSubTracks] = useState<SubtitleTrack[]>([]);
  const [activeSubId, setActiveSubId] = useState<string | 'off'>('off');
  const [externalCues, setExternalCues] = useState<SubtitleCue[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fullscreenInternal, setFullscreenInternal] = useState(false);
  const isFullscreen = isFullscreenProp ?? fullscreenInternal;
  useEffect(() => {
    if (videoAspectRatio && Number.isFinite(videoAspectRatio)) onAspectRatioChange?.(videoAspectRatio);
  }, [videoAspectRatio, onAspectRatioChange]);
  const [inPip, setInPip] = useState(false);
  const [controlsShown, setControlsShown] = useState(true);
  const [controlsTick, setControlsTick] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(defaultPlaybackRate);
  const [hlsVariants, setHlsVariants] = useState<HlsVariant[]>([]);
  const [qualityId, setQualityId] = useState<string>(AUTO_QUALITY_ID);
  const dispatch = useDispatch();
  const globalPreferredQuality = useSelector(
    (state: RootState) => mergePlaybackPrefs(state.settings?.playback).preferredQuality
  );
  const preferredQuality = preferredQualityProp ?? globalPreferredQuality;
  const preferredQualityRef = useRef(preferredQuality);
  preferredQualityRef.current = preferredQuality;
  const [longSpeed, setLongSpeed] = useState(false);
  const [seekFeedback, setSeekFeedback] = useState<{
    side: 'left' | 'right';
    seconds: number;
    tick: number;
  } | null>(null);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [volumeLevel, setVolumeLevel] = useState<number | null>(null);
  const [pillHiddenKey, setPillHiddenKey] = useState<string | null>(null);
  const [countdownStart, setCountdownStart] = useState<number | null>(null);
  const [countdownValue, setCountdownValue] = useState(AUTOPLAY_COUNTDOWN_SECONDS);
  const [manualSkipDismissed, setManualSkipDismissed] = useState(false);
  // Hold the loading state until the resume seek lands, so we never flash "0:00 / 0:00".
  const resumeSeekWanted =
    !(Platform.OS === 'web' && (sources[0]?.isM3U8 ?? false)) &&
    SEEK_ENABLED &&
    initialSeekToSeconds != null &&
    initialSeekToSeconds > 0;
  const resumeSeekWantedRef = useRef(resumeSeekWanted);
  resumeSeekWantedRef.current = resumeSeekWanted;
  const [seekPending, setSeekPending] = useState(resumeSeekWanted);

  const hasAutoSelectedSubRef = useRef(false);
  const appliedQualityRef = useRef<string>(AUTO_QUALITY_ID);
  const bufferingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const optimisticPlayPauseAtRef = useRef<number>(0);
  const webHlsRef = useRef<WebHLSPlayerRef>(null);
  const videoViewRef = useRef<InstanceType<typeof VideoView> | null>(null);
  const hasAppliedInitialSeekRef = useRef(false);
  const currentTimeRef = useRef(0);
  const durationRef = useRef(0);
  const endedFiredRef = useRef(false);
  const playStartedFiredRef = useRef(false);
  const autoSkippedRef = useRef<Set<string>>(new Set());
  const scrubStartRef = useRef(0);
  const scrubTimeRef = useRef<number | null>(null);
  const volumeStartRef = useRef(1);
  const [brightnessLevel, setBrightnessLevel] = useState<number | null>(null);
  const brightnessStartRef = useRef(0.5);
  const brightnessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const brightnessTouchedRef = useRef(false);
  const brightnessLevelRef = useRef<number | null>(null);
  const seekFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isScrubbingRef = useRef(false);
  /** True while a Cast session plays this episode: every local play() is undone. */
  const castingRef = useRef(false);
  const initialSeekRef = useRef(initialSeekToSeconds);
  initialSeekRef.current = initialSeekToSeconds;
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const onNextEpisodeRef = useRef(onNextEpisode);
  onNextEpisodeRef.current = onNextEpisode;
  const onDurationRef = useRef(onDuration);
  onDurationRef.current = onDuration;
  const onPlaybackErrorRef = useRef(onPlaybackError);
  onPlaybackErrorRef.current = onPlaybackError;
  const onPlayStartedRef = useRef(onPlayStarted);
  onPlayStartedRef.current = onPlayStarted;
  // Read through a ref so the unmount flush never depends on effect re-subscription order.
  // The screen keys this component per episode, so the latest callback is always this episode's.
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const onFullscreenChangeRef = useRef(onFullscreenChange);
  onFullscreenChangeRef.current = onFullscreenChange;

  const firstSource = sources[0];
  const safe = useSafeAreaInsets();

  const useWebHLS = Platform.OS === 'web' && (firstSource?.isM3U8 ?? false);

  const expoVideoSource = useMemo(
    () =>
      buildExpoVideoSource(
        firstSource?.url ?? '',
        headers,
        firstSource?.isM3U8 ?? false,
        firstSource?.streamType
      ),
    [firstSource?.url, firstSource?.isM3U8, firstSource?.streamType, headers]
  );

  const player = useVideoPlayer(
    useWebHLS ? null : expoVideoSource,
    (p) => {
      p.loop = false;
      p.timeUpdateEventInterval = 0.5;
      p.keepScreenOnWhilePlaying = true;
      p.preservesPitch = true;
      if (defaultPlaybackRate && defaultPlaybackRate !== 1) p.playbackRate = defaultPlaybackRate;
      if (autoPlay) {
        p.play();
      }
    }
  );

  const bumpControls = useCallback(() => setControlsTick((n) => n + 1), []);

  const setBuffering = useCallback((value: boolean) => {
    if (value) {
      setIsBuffering(true);
      if (bufferingTimeoutRef.current) clearTimeout(bufferingTimeoutRef.current);
      bufferingTimeoutRef.current = setTimeout(() => {
        bufferingTimeoutRef.current = null;
        setIsBuffering(false);
      }, 15000);
    } else {
      if (bufferingTimeoutRef.current) {
        clearTimeout(bufferingTimeoutRef.current);
        bufferingTimeoutRef.current = null;
      }
      setIsBuffering(false);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (bufferingTimeoutRef.current) clearTimeout(bufferingTimeoutRef.current);
      if (seekFeedbackTimerRef.current) clearTimeout(seekFeedbackTimerRef.current);
      if (volumeTimerRef.current) clearTimeout(volumeTimerRef.current);
      if (brightnessTimerRef.current) clearTimeout(brightnessTimerRef.current);
      if (brightnessTouchedRef.current) {
        brightnessTouchedRef.current = false;
        Brightness.restoreSystemBrightnessAsync().catch(() => {});
      }
    };
  }, []);

  const sourceIdentityKey = `${firstSource?.url ?? ''}|${firstSource?.streamType ?? ''}`;

  useEffect(() => {
    setStreamError(null);
    setBufferedEnd(undefined);
    setHasStartedPlaying(autoPlay);
    setIsPlaying(false);
    setCurrentTime(0);
    currentTimeRef.current = 0;
    setDuration(0);
    durationRef.current = 0;
    setEmbeddedSubTracks([]);
    setExternalCues([]);
    setSettingsOpen(false);
    setControlsShown(true);
    setPillHiddenKey(null);
    setCountdownStart(null);
    setManualSkipDismissed(false);
    setSeekPending(resumeSeekWantedRef.current);
    hasAutoSelectedSubRef.current = false;
    hasAppliedInitialSeekRef.current = false;
    endedFiredRef.current = false;
    playStartedFiredRef.current = false;
    autoSkippedRef.current = new Set();
  }, [firstSource?.url, autoPlay]);

  const subtitleOptions: UnifiedSubtitleOption[] = useMemo(() => {
    const ext = (subtitles ?? []).map((sub, i) => ({
      id: `ext:${i}`,
      kind: 'external' as const,
      label: sub.label || sub.srclang || `Subtitle ${i + 1}`,
      srclang: sub.srclang || '',
      external: sub,
    }));
    const emb = embeddedSubTracks.map((track, i) => ({
      id: `emb:${i}`,
      kind: 'embedded' as const,
      label: track.label || track.language || `Track ${i + 1}`,
      srclang: track.language || '',
      embedded: track,
    }));
    return [...ext, ...emb];
  }, [subtitles, embeddedSubTracks]);

  // Auto-select default / English subtitle track when options become available
  useEffect(() => {
    if (hasAutoSelectedSubRef.current) return;
    if (subtitleOptions.length === 0) {
      setActiveSubId('off');
      return;
    }
    if (!subtitlesDefault) {
      hasAutoSelectedSubRef.current = true;
      setActiveSubId('off');
      return;
    }
    const savedId = pickSubtitleForPref(subtitleOptions, preferredSubtitle);
    const preferred =
      (savedId ? subtitleOptions.find((o) => o.id === savedId) : undefined) ??
      subtitleOptions.find((o) => o.external?.default) ??
      subtitleOptions.find((o) => isEnglishLang(o.srclang) || isEnglishLang(o.label)) ??
      subtitleOptions[0];
    if (preferred) {
      hasAutoSelectedSubRef.current = true;
      setActiveSubId(preferred.id);
    }
    // preferredSubtitle is read once per episode (the player remounts per episode).
  }, [subtitleOptions, subtitlesDefault]);

  // Sync embedded subtitle selection to native player & fetch external subtitle text
  useEffect(() => {
    const selected = subtitleOptions.find((o) => o.id === activeSubId) ?? null;
    if (player) {
      player.subtitleTrack = selected?.kind === 'embedded' ? (selected.embedded ?? null) : null;
    }
    if (selected?.kind !== 'external' || !selected.external?.url) {
      setExternalCues([]);
      return;
    }
    let cancelled = false;
    directFetchText(selected.external.url, selected.external.headers, undefined, { source: null })
      .then((text) => {
        if (cancelled) return;
        setExternalCues(parseSubtitleText(text, selected.external?.format));
      })
      .catch(() => {
        if (!cancelled) setExternalCues([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSubId, subtitleOptions, player]);

  const fireStarted = useCallback(() => {
    if (playStartedFiredRef.current) return;
    playStartedFiredRef.current = true;
    onPlayStartedRef.current?.();
  }, []);

  const applyInitialSeek = useCallback(
    (force: boolean, knownDuration?: number) => {
      if (!player || hasAppliedInitialSeekRef.current || !SEEK_ENABLED) return;
      const t = initialSeekRef.current;
      if (t == null || !(t > 0)) return;
      if (!force && player.status !== 'readyToPlay') return;
      const dur = Math.max(knownDuration ?? 0, player.duration || 0, durationRef.current);
      // Duration unknown: can't tell whether t is past the end. Defer; sourceLoad / readyToPlay /
      // playingChange retry once the real duration is known.
      if (!(dur > 0)) return;
      hasAppliedInitialSeekRef.current = true;
      setSeekPending(false);
      // Never resume at / past the end (e.g. a stale position from another episode):
      // that would fire "ended" instantly and cascade through autoplay-next.
      if (shouldSkipResumeSeek(t, dur)) return;
      const target = clampSeek(t, dur);
      player.currentTime = target;
      currentTimeRef.current = target;
      setCurrentTime(target);
    },
    [player]
  );

  const handleEnded = useCallback(() => {
    if (endedFiredRef.current) return;
    endedFiredRef.current = true;
    setIsPlaying(false);
    setControlsShown(true);
    if (durationRef.current > 0) {
      currentTimeRef.current = durationRef.current;
      setCurrentTime(durationRef.current);
    }
    onEndedRef.current?.();
    if (autoplayNext && onNextEpisodeRef.current) {
      setCountdownValue(AUTOPLAY_COUNTDOWN_SECONDS);
      setCountdownStart(Date.now());
    }
  }, [autoplayNext]);

  useEffect(() => {
    if (useWebHLS || !player) return;
    // Status as of the latest native event (events arrive in native order, so this is the status
    // at the time of each playingChange; ExoPlayer sends the state change before isPlaying).
    let lastStatus: string = player.status;
    const unsubStatus = player.addListener('statusChange', (e) => {
      lastStatus = e.status;
      if (e.status === 'loading') setBuffering(true);
      else if (e.status === 'readyToPlay' || e.status === 'idle') {
        setBuffering(false);
        if (e.status === 'readyToPlay') {
          applyInitialSeek(true);
          if (player.duration > 0) {
            setDuration(player.duration);
            durationRef.current = player.duration;
          }
        }
      } else if (e.status === 'error' && e.error) {
        setSeekPending(false);
        setStreamError(formatVideoPlaybackError(e.error.message));
        onPlaybackErrorRef.current?.(e.error.message);
        setBuffering(false);
        if (__DEV__) console.error('[Video]', e.error.message);
      }
    });
    const unsubPlaying = player.addListener('playingChange', (e) => {
      const now = Date.now();
      if (now - optimisticPlayPauseAtRef.current >= 200) {
        // Rebuffering (isPlaying false while loading) keeps the "playing" state, so the centre
        // button still shows Pause and a tap pauses instead of calling play() again.
        const next = playingStateFromNative(e.isPlaying, lastStatus);
        if (next != null) setIsPlaying(next);
      }
      if (e.isPlaying && castingRef.current) {
        // Autoplay / source swaps call play(); the TV owns playback while casting.
        player.pause();
        setIsPlaying(false);
        return;
      }
      if (e.isPlaying) {
        fireStarted();
        // Playing again after the end (replay) re-arms the end event.
        if (endedFiredRef.current && currentTimeRef.current < durationRef.current - 1) {
          endedFiredRef.current = false;
          setCountdownStart(null);
        }
      }
    });
    const unsubTime = player.addListener('timeUpdate', (e) => {
      currentTimeRef.current = e.currentTime;
      if (!isScrubbingRef.current) setCurrentTime(e.currentTime);
      if (e.bufferedPosition >= 0) setBufferedEnd(e.bufferedPosition);
    });
    const unsubEnd = player.addListener('playToEnd', handleEnded);
    const unsubLoad = player.addListener('sourceLoad', (e) => {
      if (e.duration > 0) {
        setDuration(e.duration);
        durationRef.current = e.duration;
      }
      if (e.availableVideoTracks?.length) {
        const track = e.availableVideoTracks[0];
        if (track?.size?.width && track?.size?.height) {
          setVideoAspectRatio(track.size.width / track.size.height);
        }
      }
      if (e.availableSubtitleTracks) {
        setEmbeddedSubTracks(e.availableSubtitleTracks);
      }
      // Seek as early as possible so the first rendered frame is at the resume point.
      applyInitialSeek(true, e.duration);
    });
    const unsubSubTracks = player.addListener('availableSubtitleTracksChange', (e) => {
      setEmbeddedSubTracks(e.availableSubtitleTracks ?? []);
    });
    return () => {
      unsubStatus?.remove();
      unsubPlaying?.remove();
      unsubTime?.remove();
      unsubEnd?.remove();
      unsubLoad?.remove();
      unsubSubTracks?.remove();
    };
  }, [useWebHLS, player, setBuffering, applyInitialSeek, fireStarted, handleEnded]);

  const lastReplacedKeyRef = useRef<string | null>(sourceIdentityKey || null);
  useEffect(() => {
    if (useWebHLS || !player || !expoVideoSource) return;
    if (!firstSource?.url) return;
    if (lastReplacedKeyRef.current === sourceIdentityKey) return;
    lastReplacedKeyRef.current = sourceIdentityKey;
    player
      .replaceAsync(expoVideoSource)
      .then(() => {
        if (autoPlay) player.play();
      })
      .catch(() => {});
  }, [useWebHLS, player, expoVideoSource, firstSource?.url, sourceIdentityKey, autoPlay]);

  // Quality picker: expo-video cannot select a track, so parse the HLS master
  // playlist and swap the source to a variant playlist (keeping position).
  const isHlsSource = !!firstSource && (firstSource.isM3U8 || firstSource.streamType === 'hls');
  useEffect(() => {
    setHlsVariants([]);
    setQualityId(AUTO_QUALITY_ID);
    appliedQualityRef.current = AUTO_QUALITY_ID;
    if (useWebHLS || !isHlsSource || !firstSource?.url) return;
    let cancelled = false;
    const hdrs: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers ?? {})) if (typeof v === 'string') hdrs[k] = v;
    directFetchText(firstSource.url, hdrs, 8000, { source: null })
      .then((text) => {
        if (cancelled) return;
        const vs = parseMasterPlaylist(text, firstSource.url);
        setHlsVariants(vs);
        // Apply the saved explicit quality preference (Auto stays adaptive).
        const pick = pickHlsVariantId(vs, preferredQualityRef.current);
        if (pick !== 'auto') setQualityId(pick);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useWebHLS, isHlsSource, firstSource?.url]);

  useEffect(() => {
    if (useWebHLS || !player || !firstSource?.url) return;
    if (appliedQualityRef.current === qualityId) return;
    appliedQualityRef.current = qualityId;
    const variant = hlsVariants.find((v) => v.id === qualityId);
    const url = variant ? variant.url : firstSource.url;
    const resumeAt = currentTimeRef.current;
    const wasPlaying = player.playing;
    const src = buildExpoVideoSource(url, headers, true, 'hls');
    player
      .replaceAsync(src)
      .then(() => {
        if (resumeAt > 0) {
          player.currentTime = resumeAt;
        }
        if (wasPlaying || autoPlay) player.play();
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qualityId]);

  const onFirstFrameRender = useCallback(() => {
    if (player?.status === 'readyToPlay' && player.duration > 0) {
      setDuration(player.duration);
      durationRef.current = player.duration;
      const track = player.videoTrack;
      if (track?.size?.width && track?.size?.height) {
        setVideoAspectRatio(track.size.width / track.size.height);
      }
    }
  }, [player]);

  // Report duration upward.
  useEffect(() => {
    if (duration > 0) {
      durationRef.current = duration;
      onDurationRef.current?.(duration);
    }
  }, [duration]);

  // Playback speed (long-press = 2x while held)
  const effectiveRate = longSpeed ? 2 : playbackRate;
  useEffect(() => {
    if (useWebHLS) webHlsRef.current?.setPlaybackRate?.(effectiveRate);
    else if (player) player.playbackRate = effectiveRate;
  }, [useWebHLS, player, effectiveRate]);

  const resumeLocalRef = useRef<(positionSeconds: number) => void>(() => {});
  const cast = useCastPlayback({
    url: firstSource?.url,
    headers,
    isM3U8: firstSource?.isM3U8,
    streamType: firstSource?.streamType,
    animeTitle,
    episodeTitle,
    episodeNumber,
    posterUri,
    subtitles,
    activeSubId,
    playbackRate,
    currentTimeRef,
    durationRef,
    castingRef,
    initialSeekToSeconds,
    onPauseLocal: () => {
      if (useWebHLS) webHlsRef.current?.pause();
      else player?.pause();
      setIsPlaying(false);
      setBuffering(false);
      setSeekPending(false);
    },
    onResumeLocal: (t) => resumeLocalRef.current(t),
    onRemotePosition: (t, d) => {
      currentTimeRef.current = t;
      if (!isScrubbingRef.current) setCurrentTime(t);
      if (d > 0 && !(durationRef.current > 0)) {
        durationRef.current = d;
        setDuration(d);
      }
    },
    onProgress: (t, d) => onProgressRef.current?.(t, d),
    onRemoteEnded: () => handleEnded(),
  });

  const doSeekTo = useCallback(
    (seconds: number) => {
      const target = clampSeek(seconds, durationRef.current);
      if (castingRef.current) {
        cast.seekTo(target);
      } else if (useWebHLS && webHlsRef.current) {
        webHlsRef.current.seekTo(target);
      } else if (player) {
        player.currentTime = target;
      }
      currentTimeRef.current = target;
      setCurrentTime(target);
      setCountdownStart(null);
      if (durationRef.current > 0 && target < durationRef.current - 1) {
        endedFiredRef.current = false;
      }
    },
    [useWebHLS, player, cast.seekTo]
  );

  // Session ended: continue on the phone from where the TV was.
  resumeLocalRef.current = (t: number) => {
    setHasStartedPlaying(true);
    hasAppliedInitialSeekRef.current = true;
    if (t > 0) doSeekTo(t);
    if (useWebHLS) webHlsRef.current?.play();
    else player?.play();
  };

  const seekRelative = useCallback(
    (delta: number) => {
      const base =
        !useWebHLS && player && !castingRef.current ? player.currentTime : currentTimeRef.current;
      doSeekTo(base + delta);
    },
    [useWebHLS, player, doSeekTo]
  );

  const onPlayPress = () => {
    setHasStartedPlaying(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (streamError) return;
    fireStarted();
    if (
      durationRef.current > 0 &&
      currentTimeRef.current >= durationRef.current - 0.5
    ) {
      doSeekTo(0);
    }
    if (useWebHLS) {
      webHlsRef.current?.play();
    } else {
      player?.play();
    }
  };

  const onPausePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (useWebHLS) {
      webHlsRef.current?.pause();
    } else {
      player?.pause();
    }
  };

  const onPlayPause = () => {
    if (useWebHLS) {
      if (isPlaying) {
        webHlsRef.current?.pause();
        setIsPlaying(false);
      } else {
        webHlsRef.current?.play();
        setIsPlaying(true);
      }
    } else if (isPlaying) {
      optimisticPlayPauseAtRef.current = Date.now();
      setIsPlaying(false);
      onPausePress();
    } else {
      optimisticPlayPauseAtRef.current = Date.now();
      setIsPlaying(true);
      onPlayPress();
    }
  };

  if (controllerRef) controllerRef.current = { toggle: onPlayPause };
  useEffect(() => {
    onPlayingChange?.(isPlaying);
  }, [isPlaying, onPlayingChange]);

  const onSeek = useCallback(
    (x: number) => {
      if (scrubberWidth <= 0 || duration <= 0) return;
      const ratio = Math.max(0, Math.min(1, x / scrubberWidth));
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      doSeekTo(ratio * duration);
    },
    [scrubberWidth, duration, doSeekTo]
  );

  // Dragging the scrubber thumb: preview the time (and pause time updates), seek on release.
  const onScrubPreview = useCallback(
    (x: number | null) => {
      if (x == null) {
        isScrubbingRef.current = false;
        scrubTimeRef.current = null;
        setScrubTime(null);
        return;
      }
      const t = scrubberXToTime(x, scrubberWidth, durationRef.current);
      isScrubbingRef.current = true;
      scrubTimeRef.current = t;
      setScrubTime(t);
    },
    [scrubberWidth]
  );

  const onSkipBack = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    seekRelative(-SEEK_STEP_SECONDS);
  };

  const onSkipForward = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    seekRelative(SEEK_STEP_SECONDS);
  };

  const onWebHlsError = useCallback((msg: string) => {
    setStreamError(formatVideoPlaybackError(msg));
    onPlaybackErrorRef.current?.(msg);
    if (__DEV__) console.error('[Video]', msg);
  }, []);

  const setFullscreen = useCallback((next: boolean) => {
    if (onFullscreenChangeRef.current) onFullscreenChangeRef.current(next);
    else setFullscreenInternal(next);
  }, []);

  const onFullscreen = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (useWebHLS && webHlsRef.current?.enterFullscreen) {
      await webHlsRef.current.enterFullscreen();
    } else {
      setFullscreen(!isFullscreen);
      setControlsShown(true);
    }
  }, [useWebHLS, isFullscreen, setFullscreen]);

  const pipSupported = useMemo(() => {
    if (Platform.OS === 'web' || useWebHLS) return false;
    try {
      return isPictureInPictureSupported();
    } catch {
      return false;
    }
  }, [useWebHLS]);

  const onPip = useCallback(() => {
    const view = videoViewRef.current;
    if (!view) {
      Alert.alert('Picture in picture', 'The video is not ready yet.');
      return;
    }
    view.startPictureInPicture().catch((e: unknown) => {
      console.warn('[player] PiP failed', e);
      Alert.alert('Picture in picture unavailable', String((e as Error)?.message ?? e));
    });
  }, []);

  // Progress reporting (every 5s while playing, flushed on unmount / pause).
  useEffect(() => {
    if (useWebHLS) return;
    const interval = setInterval(() => {
      if (isPlaying && durationRef.current > 0) {
        onProgressRef.current?.(currentTimeRef.current, durationRef.current);
      }
    }, 5000);
    return () => {
      clearInterval(interval);
      if (durationRef.current > 0) onProgressRef.current?.(currentTimeRef.current, durationRef.current);
    };
  }, [useWebHLS, isPlaying]);

  // Autoplay: start as soon as the stream is available, no extra tap.
  useEffect(() => {
    if (!useWebHLS && player && autoPlay && hasStartedPlaying) {
      player.play();
    }
  }, [useWebHLS, hasStartedPlaying, autoPlay, player]);

  // Resume seek: late-arriving initialSeekToSeconds, and fallback once playing.
  useEffect(() => {
    if (useWebHLS || !player) return;
    if (initialSeekToSeconds == null || !(initialSeekToSeconds > 0)) return;
    if (player.status === 'readyToPlay' || player.playing) applyInitialSeek(true);
  }, [useWebHLS, player, player?.playing, initialSeekToSeconds, applyInitialSeek]);

  // Never hold the resume spinner forever (e.g. duration never becomes known).
  useEffect(() => {
    if (!seekPending || !hasStartedPlaying) return;
    const t = setTimeout(() => setSeekPending(false), RESUME_SEEK_HOLD_MS);
    return () => clearTimeout(t);
  }, [seekPending, hasStartedPlaying]);

  // Auto-hide controls 3s after last interaction while playing.
  useEffect(() => {
    if (!controlsShown || !isPlaying || settingsOpen || scrubTime != null) return;
    const t = setTimeout(() => setControlsShown(false), CONTROLS_HIDE_MS);
    return () => clearTimeout(t);
  }, [controlsShown, isPlaying, settingsOpen, scrubTime, controlsTick]);

  // Skip segments
  const activeSegment = useMemo(
    () => findActiveSegment(skipSegments, currentTime),
    [skipSegments, currentTime]
  );
  const activeKey = activeSegment ? segmentKey(activeSegment) : null;

  useEffect(() => {
    if (!activeSegment || !activeKey) return;
    if (autoSkipSegments && !autoSkippedRef.current.has(activeKey)) {
      autoSkippedRef.current.add(activeKey);
      doSeekTo(activeSegment.end);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, autoSkipSegments]);

  useEffect(() => {
    if (!activeKey) return;
    const t = setTimeout(() => setPillHiddenKey(activeKey), SKIP_PILL_VISIBLE_MS);
    return () => clearTimeout(t);
  }, [activeKey]);

  const skipPillVisible =
    !!activeSegment && !autoSkipSegments && pillHiddenKey !== activeKey && !isFullscreenInPip();
  function isFullscreenInPip() {
    return inPip;
  }

  // AniSkip has no intro for this episode: offer a manual "+85s" skip near the start.
  const manualSkipVisible =
    controlsShown &&
    !autoSkipSegments &&
    !inPip &&
    shouldShowManualIntroSkip({
      segments: skipSegments,
      segmentsResolved: skipSegmentsResolved,
      currentTime,
      duration,
      dismissed: manualSkipDismissed,
    });

  const nextVisible =
    !!onNextEpisode &&
    (countdownStart != null ||
      shouldShowNextEpisode(true, activeSegment, currentTime, duration));

  // Autoplay-next countdown
  useEffect(() => {
    if (countdownStart == null) return;
    const id = setInterval(() => {
      const r = countdownRemaining(countdownStart, Date.now());
      setCountdownValue(r);
      if (r <= 0) {
        clearInterval(id);
        setCountdownStart(null);
        onNextEpisodeRef.current?.({
          auto: true,
          positionSeconds: currentTimeRef.current,
          durationSeconds: durationRef.current,
        });
      }
    }, 250);
    return () => clearInterval(id);
  }, [countdownStart]);

  // Gestures
  const showSeekFeedback = useCallback((side: 'left' | 'right') => {
    setSeekFeedback((prev) => ({
      side,
      seconds: prev && prev.side === side ? prev.seconds + SEEK_STEP_SECONDS : SEEK_STEP_SECONDS,
      tick: (prev?.tick ?? 0) + 1,
    }));
    if (seekFeedbackTimerRef.current) clearTimeout(seekFeedbackTimerRef.current);
    seekFeedbackTimerRef.current = setTimeout(() => setSeekFeedback(null), 900);
  }, []);

  const gestureHandlers = useMemo(
    () => ({
      onSingleTap: () => {
        setControlsShown((v) => !v);
        bumpControls();
        onOverlayTap?.();
      },
      onDoubleTap: (zone: TapZone) => {
        if (zone === 'center') {
          onPlayPause();
          return;
        }
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        seekRelative(zone === 'left' ? -SEEK_STEP_SECONDS : SEEK_STEP_SECONDS);
        showSeekFeedback(zone);
      },
      onLongPressStart: () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        setLongSpeed(true);
      },
      onLongPressEnd: () => setLongSpeed(false),
      onScrubStart: () => {
        if (durationRef.current <= 0) return;
        isScrubbingRef.current = true;
        scrubStartRef.current = currentTimeRef.current;
        scrubTimeRef.current = currentTimeRef.current;
        setScrubTime(currentTimeRef.current);
      },
      onScrubMove: (dx: number, width: number) => {
        if (!isScrubbingRef.current) return;
        const t = scrubTarget(scrubStartRef.current, dx, width, durationRef.current);
        scrubTimeRef.current = t;
        setScrubTime(t);
      },
      onScrubEnd: () => {
        if (!isScrubbingRef.current) return;
        isScrubbingRef.current = false;
        const t = scrubTimeRef.current;
        scrubTimeRef.current = null;
        setScrubTime(null);
        if (t != null) doSeekTo(t);
      },
      onVolumeStart: () => {
        volumeStartRef.current = !useWebHLS && player ? player.volume : 1;
        setVolumeLevel(volumeStartRef.current);
      },
      onVolumeMove: (dy: number, height: number) => {
        const v = volumeFromDrag(volumeStartRef.current, dy, height);
        if (!useWebHLS && player) {
          player.volume = v;
          if (v > 0) player.muted = false;
        }
        setVolumeLevel(v);
      },
      onVolumeEnd: () => {
        if (volumeTimerRef.current) clearTimeout(volumeTimerRef.current);
        volumeTimerRef.current = setTimeout(() => setVolumeLevel(null), 700);
      },
      onBrightnessStart: () => {
        if (brightnessLevelRef.current != null) {
          brightnessStartRef.current = brightnessLevelRef.current;
          setBrightnessLevel(brightnessLevelRef.current);
          return;
        }
        Brightness.getBrightnessAsync()
          .then((b) => {
            if (brightnessLevelRef.current == null) brightnessStartRef.current = b;
            setBrightnessLevel(b);
          })
          .catch(() => {});
      },
      onBrightnessMove: (dy: number, height: number) => {
        const b = brightnessFromDrag(brightnessStartRef.current, dy, height);
        brightnessTouchedRef.current = true;
        brightnessLevelRef.current = b;
        Brightness.setBrightnessAsync(b).catch(() => {});
        setBrightnessLevel(b);
      },
      onBrightnessEnd: () => {
        if (brightnessTimerRef.current) clearTimeout(brightnessTimerRef.current);
        brightnessTimerRef.current = setTimeout(() => setBrightnessLevel(null), 700);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [player, useWebHLS, seekRelative, doSeekTo, showSeekFeedback, onOverlayTap, isPlaying, streamError]
  );

  const showPoster = !hasStartedPlaying && (posterUri || !autoPlay);
  const showControls = hasStartedPlaying && controlsShown && !showPoster;
  const showError = !!streamError && hasStartedPlaying;
  const shouldRenderOverlay = hasStartedPlaying && !showPoster && !showError && !inPip;
  const activeExternalSubtitle = useMemo(() => {
    if (!hasStartedPlaying || showError) return null;
    return findActiveSubtitleText(externalCues, currentTime);
  }, [hasStartedPlaying, showError, externalCues, currentTime]);

  const overlayOpacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!shouldRenderOverlay) return;
    Animated.timing(overlayOpacity, {
      toValue: controlsShown ? 1 : 0,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }, [controlsShown, shouldRenderOverlay, overlayOpacity]);

  // Quality: every direct/HLS stream from the provider, plus Auto + renditions of an HLS master.
  const qualityMenu = useMemo(
    () =>
      buildQualityOptions({
        streams: onSelectStream ? (streamOptions ?? []) : [],
        activeStreamIndex,
        hlsVariants,
        activeHlsId: qualityId,
      }),
    [onSelectStream, streamOptions, activeStreamIndex, hlsVariants, qualityId]
  );
  const onChangeQualityOption = useCallback(
    (id: string) => {
      const parsed = parseQualityOptionId(id);
      if (!parsed) return;
      if (parsed.kind === 'hls') {
        setQualityId(parsed.variantId === 'auto' ? AUTO_QUALITY_ID : parsed.variantId);
        const h = hlsVariants.find((v) => v.id === parsed.variantId)?.height ?? 0;
        dispatch(setPlaybackPref({ key: 'preferredQuality', value: h }));
        onUserChangeQuality?.(h);
      } else if (parsed.index !== activeStreamIndex && onSelectStream) {
        const h = parseQualityHeight(streamOptions?.[parsed.index]?.quality);
        dispatch(setPlaybackPref({ key: 'preferredQuality', value: h }));
        onUserChangeQuality?.(h);
        // Flush the live position so the new stream resumes here, not at the last 5s save.
        if (durationRef.current > 0) onProgressRef.current?.(currentTimeRef.current, durationRef.current);
        onSelectStream(parsed.index);
      }
    },
    [activeStreamIndex, onSelectStream, hlsVariants, streamOptions, dispatch, onUserChangeQuality]
  );

  const handleBack = useCallback(() => {
    if (isFullscreen) setFullscreen(false);
    else onBack?.();
  }, [isFullscreen, onBack, setFullscreen]);
  const backHandler = onBack || isFullscreen ? handleBack : undefined;

  const openSettings = useCallback(() => {
    setSettingsOpen(true);
    bumpControls();
  }, [bumpControls]);

  const topBarProps = (fs: boolean) => ({
    animeTitle,
    episodeTitle,
    episodeNumber,
    onFullscreen,
    isFullscreen: fs,
    onSettings: openSettings,
    onPip: pipSupported ? onPip : undefined,
    hasSubtitles: subtitleOptions.length > 0,
    subtitlesActive: activeSubId !== 'off',
    onSubtitlesPress: openSettings,
    onCast: cast.buttonVisible ? cast.onCastPress : undefined,
    castActive: cast.casting,
    // Connected to a TV this source can't use: keep the native button so the user can disconnect.
    castDisabled: !cast.castable.ok && !cast.connected,
  });

  const nextLabel = nextEpisodeLabel || 'Next episode';
  // Center-row episode buttons: a manual switch, so cancel any autoplay countdown first.
  const onNextEpisodePress = () => {
    setCountdownStart(null);
    onNextEpisodeRef.current?.({
      auto: false,
      positionSeconds: currentTimeRef.current,
      durationSeconds: durationRef.current,
    });
  };
  const onPreviousEpisodePress = () => {
    setCountdownStart(null);
    onPreviousEpisode?.();
  };
  const shownTime = scrubTime ?? currentTime;

  // Layout bands (dp from the bottom), inline 16:9 at 360dp wide (~203dp tall):
  //   top bar 64dp (139..203), bottom bar 0..56, compact -10s/Play/+10s row ~77..126.
  //   Controls shown: the 45..77 band holds EITHER the pills (compact, 32dp) OR a 1-line
  //   subtitle (~28dp -> 45..73), never both: subtitles are hidden while pills + controls show.
  //   Controls hidden (auto-hide after 3s): pills 12..44, subtitles (<= 2 lines) step up to 50.
  // Fullscreen: pills 84..124 with controls; subtitles at 96 only when no pill is shown.
  const pillsShown =
    shouldRenderOverlay && !seekPending && (skipPillVisible || nextVisible || manualSkipVisible);
  const pillBottom = (fs: boolean) => (showControls ? (fs ? 84 : 45) : fs ? 28 : 12);
  const subtitleBottom = (fs: boolean): number | null => {
    if (showControls && pillsShown) return null;
    if (fs) return showControls ? 96 : pillsShown ? 84 : 28;
    if (showControls) return 45;
    return pillsShown ? 50 : 10;
  };
  const subtitleLines = (fs: boolean) => (fs ? 3 : showControls ? 1 : 2);

  const renderPosterOverlay = (fs: boolean) => (
    <View style={[StyleSheet.absoluteFill, styles.overlayRoot]}>
      {posterUri ? (
        <Image cachePolicy="memory-disk" source={{ uri: posterUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : null}
      <View style={styles.posterScrim} />
      {backHandler && <PlayerTopBar onBack={backHandler} {...topBarProps(fs)} />}
      <PlayerStateOverlay variant="pre-play" onTapToPlay={onPlayPress} />
    </View>
  );

  const renderControlsOverlay = (fs: boolean) => (
    <View
      style={[StyleSheet.absoluteFill, styles.overlayRoot]}
      pointerEvents="box-none"
      onTouchStart={bumpControls}
    >
      <PlayerOverlayGradients />
      <View style={styles.overlayContent} pointerEvents="box-none">
        {backHandler ? (
          <PlayerTopBar onBack={backHandler} {...topBarProps(fs)} />
        ) : (
          <View />
        )}
        <View style={styles.centerRow} pointerEvents="box-none">
          <View style={styles.centerPane} pointerEvents="box-none">
            {seekPending ? null : <PlayerCenterControls
              compact={!fs}
              isPlaying={isPlaying}
              onPlayPause={onPlayPause}
              onSkipBack={SEEK_ENABLED ? onSkipBack : undefined}
              onSkipForward={SEEK_ENABLED ? onSkipForward : undefined}
              onPreviousEpisode={onPreviousEpisode ? onPreviousEpisodePress : undefined}
              onNextEpisode={onNextEpisode ? onNextEpisodePress : undefined}
              previousEpisodeAccessibilityLabel={previousEpisodeAccessibilityLabel}
              nextEpisodeAccessibilityLabel={nextEpisodeAccessibilityLabel ?? nextLabel}
            />}
          </View>
        </View>
        {seekPending ? (
          <View />
        ) : (
          <PlayerBottomControls
            currentTime={shownTime}
            duration={duration}
            bufferedEnd={bufferedEnd}
            scrubberWidth={scrubberWidth}
            onScrubberLayout={setScrubberWidth}
            onSeek={SEEK_ENABLED ? onSeek : undefined}
            onScrubPreview={SEEK_ENABLED ? onScrubPreview : undefined}
          />
        )}
      </View>
    </View>
  );

  const renderErrorOverlay = (fs: boolean) => (
    <View style={[StyleSheet.absoluteFill, styles.overlayRoot]}>
      <View style={styles.posterScrim} />
      {backHandler && (
        <PlayerTopBar
          onBack={backHandler}
          animeTitle={animeTitle}
          episodeTitle={episodeTitle}
          episodeNumber={episodeNumber}
          onFullscreen={onFullscreen}
          isFullscreen={fs}
        />
      )}
      <PlayerStateOverlay
        variant="error"
        errorMessage={errorHint ?? streamError}
        onRetry={() => {
          setStreamError(null);
          if (errorHint && onRetryHint) {
            onRetryHint();
            return;
          }
          if (useWebHLS && webHlsRef.current) {
            webHlsRef.current.play();
          } else if (player && expoVideoSource) {
            player
              .replaceAsync(expoVideoSource)
              .then(() => player.play())
              .catch(() => {});
          } else {
            player?.play();
          }
        }}
        onOpenSources={onOpenSources}
      />
    </View>
  );

  const renderNativeVideo = (fs: boolean) =>
    player ? (
      <VideoView
        ref={videoViewRef}
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        nativeControls={false}
        allowsPictureInPicture={pipSupported}
        startsPictureInPictureAutomatically={pipSupported && isPlaying && !cast.casting}
        onPictureInPictureStart={() => {
          setInPip(true);
          onPictureInPictureChange?.(true);
        }}
        onPictureInPictureStop={() => {
          setInPip(false);
          onPictureInPictureChange?.(false);
        }}
        onFirstFrameRender={onFirstFrameRender}
      />
    ) : null;

  const settingsSheet = (fs: boolean) => (
    <PlayerSettingsSheet
      visible={settingsOpen}
      fullscreen={fs}
      onClose={() => setSettingsOpen(false)}
      playbackRate={playbackRate}
      onChangeRate={(rate) => {
        setPlaybackRate(rate);
        onUserChangeRate?.(rate);
      }}
      subtitleOptions={subtitleOptions.map((o) => ({ id: o.id, label: o.label }))}
      activeSubtitleId={activeSubId}
      onChangeSubtitle={(id) => {
        setActiveSubId(id);
        onUserChangeSubtitle?.(subtitlePrefFromOption(subtitleOptions.find((o) => o.id === id) ?? null));
      }}
      qualityOptions={qualityMenu.options}
      activeQualityId={qualityMenu.activeId}
      onChangeQuality={onChangeQualityOption}
      audioPreference={audioPreference}
      onChangeAudio={onChangeAudio}
      autoSkipIntro={autoSkipSegments}
      onChangeAutoSkip={onChangeAutoSkip}
      onResetShowPrefs={onResetShowPrefs}
      onOpenSources={onOpenSources}
    />
  );

  const renderPlayerContent = (fs: boolean) => (
    <>
      {useWebHLS ? (
        <WebHLSPlayer
          ref={webHlsRef}
          src={firstSource?.url ?? ''}
          headers={headers}
          onError={onWebHlsError}
          style={{ aspectRatio: DEFAULT_ASPECT }}
          className="w-full bg-black"
          contentFit="contain"
          autoPlay={autoPlay}
          onEnded={handleEnded}
          onVideoSize={(w, h) => setVideoAspectRatio(w / h)}
          onBufferingChange={setBuffering}
          initialSeekToSeconds={SEEK_ENABLED ? initialSeekToSeconds : undefined}
          onProgress={(t) => {
            currentTimeRef.current = t;
            setCurrentTime(t);
            onProgressRef.current?.(t, durationRef.current);
          }}
          onPlayingChange={(p) => {
            setIsPlaying(p);
            if (p) fireStarted();
          }}
          onDuration={setDuration}
          onBufferedChange={setBufferedEnd}
        />
      ) : (
        renderNativeVideo(fs)
      )}
      {miniMode ? null : (
        <>
      {activeExternalSubtitle && !cast.casting && subtitleBottom(fs) != null ? (
        <View
          style={[
            styles.subtitleBannerWrap,
            { bottom: subtitleBottom(fs) ?? 0 },
          ]}
          pointerEvents="none"
        >
          <View style={styles.subtitleBannerPill}>
            <Text
              style={[styles.subtitleBannerText, fs && styles.subtitleBannerTextFs]}
              numberOfLines={subtitleLines(fs)}
            >
              {activeExternalSubtitle}
            </Text>
          </View>
        </View>
      ) : null}
      {showPoster && renderPosterOverlay(fs)}
      {hasStartedPlaying && !showPoster && !showError && !inPip && (
        <View style={[StyleSheet.absoluteFill, { zIndex: 5 }]}>
          <PlayerGestureLayer handlers={gestureHandlers} />
        </View>
      )}
      {seekFeedback ? (
        <View style={[StyleSheet.absoluteFill, { zIndex: 6 }]} pointerEvents="none">
          <SeekRipple
            side={seekFeedback.side}
            seconds={seekFeedback.seconds}
            tick={seekFeedback.tick}
          />
        </View>
      ) : null}
      {longSpeed ? (
        <View style={styles.hudTop} pointerEvents="none">
          <Text style={styles.hudText}>{'▶▶'} 2x speed</Text>
        </View>
      ) : null}
      {scrubTime != null ? (
        <View style={styles.hudCenter} pointerEvents="none">
          <Text style={styles.hudBig}>{formatTime(scrubTime)}</Text>
          <Text style={styles.hudSmall}>
            {scrubTime - currentTime >= 0 ? '+' : '-'}
            {formatTime(Math.abs(scrubTime - currentTime))} / {formatTime(duration)}
          </Text>
        </View>
      ) : null}
      {volumeLevel != null ? (
        <View style={styles.volumeHud} pointerEvents="none">
          <Text style={styles.hudSmall}>{Math.round(volumeLevel * 100)}%</Text>
          <View style={styles.volumeTrack}>
            <View style={[styles.volumeFill, { height: `${volumeLevel * 100}%` }]} />
          </View>
          <Text style={styles.hudSmall}>Vol</Text>
        </View>
      ) : null}
      {brightnessLevel != null ? (
        <View style={[styles.volumeHud, styles.brightnessHud]} pointerEvents="none">
          <Text style={styles.hudSmall}>{Math.round(brightnessLevel * 100)}%</Text>
          <View style={styles.volumeTrack}>
            <View style={[styles.volumeFill, { height: `${brightnessLevel * 100}%` }]} />
          </View>
          <Text style={styles.hudSmall}>Bright</Text>
        </View>
      ) : null}
      {shouldRenderOverlay && (
        <Animated.View
          style={[StyleSheet.absoluteFill, { opacity: overlayOpacity, zIndex: 10 }]}
          pointerEvents={controlsShown ? 'box-none' : 'none'}
        >
          {renderControlsOverlay(fs)}
        </Animated.View>
      )}
      {pillsShown ? (
        <View
          style={[
            styles.pillColumn,
            {
              bottom: pillBottom(fs),
              right: fs ? 20 + safe.right : 12,
              left: fs ? 20 + safe.left : 12,
            },
          ]}
          pointerEvents="box-none"
        >
          {skipPillVisible && activeSegment ? (
            <SkipPill
              compact={!fs}
              label={segmentLabel(activeSegment.type)}
              onPress={() => doSeekTo(activeSegment.end)}
            />
          ) : manualSkipVisible ? (
            <SkipPill
              compact={!fs}
              label={`+${MANUAL_INTRO_SKIP_SECONDS}s Skip OP`}
              accessibilityLabel={`Skip ahead ${MANUAL_INTRO_SKIP_SECONDS} seconds past the opening`}
              onPress={() => {
                setManualSkipDismissed(true);
                seekRelative(MANUAL_INTRO_SKIP_SECONDS);
              }}
            />
          ) : null}
          {nextVisible && onNextEpisode ? (
            <SkipPill
              compact={!fs}
              label={nextLabel}
              accessibilityLabel={nextEpisodeAccessibilityLabel ?? nextLabel}
              countdown={countdownStart != null ? countdownValue : null}
              onCancelCountdown={() => setCountdownStart(null)}
              onPress={() => {
                setCountdownStart(null);
                onNextEpisode({
                  auto: false,
                  positionSeconds: currentTimeRef.current,
                  durationSeconds: durationRef.current,
                });
              }}
            />
          ) : null}
        </View>
      ) : null}
      {!showPoster && !showError && (isBuffering || seekPending) && (
        <PlayerStateOverlay variant="buffering" />
      )}
      {showError && renderErrorOverlay(fs)}
      {cast.casting ? (
        <CastOverlay
          deviceName={cast.deviceName}
          posterUri={posterUri}
          isPlaying={cast.remotePlaying}
          isBuffering={cast.remoteBuffering}
          position={scrubTime ?? cast.remotePosition}
          duration={cast.remoteDuration || duration}
          compact={!fs}
          topBar={backHandler ? <PlayerTopBar onBack={backHandler} {...topBarProps(fs)} onSettings={undefined} onPip={undefined} /> : null}
          onPlay={cast.play}
          onPause={cast.pause}
          onSeekTo={doSeekTo}
          onStop={cast.stop}
        />
      ) : null}
      {settingsSheet(fs)}
        </>
      )}
    </>
  );

  // Real fullscreen: the screen locks landscape + hides system bars and gives this view the
  // whole window. Same element tree inline vs fullscreen, so the VideoView is never remounted.
  const fsInsets = {
    top: 8,
    bottom: 8,
    left: Math.max(safe.left, 12),
    right: Math.max(safe.right, 12),
    fullscreen: true,
  };

  return (
    <View
      style={
        isFullscreen
          ? styles.fsRoot
          : {
              // Fill the screen's reserved 16:9 box; the video letterboxes inside (contentFit
              // "contain"). Sizing to the video's own ratio (4:3 etc.) overflowed the box and
              // pushed the scrubber/time under the title strip and tabs.
              flex: 1,
              width: '100%',
              backgroundColor: DARK_HEX.bg,
              borderRadius: 12,
              overflow: 'hidden',
            }
      }
    >
      <View style={isFullscreen ? styles.fsInner : styles.playerInner}>
        <PlayerInsetsBoundary value={isFullscreen ? fsInsets : INLINE_PLAYER_INSETS}>
          {renderPlayerContent(isFullscreen)}
        </PlayerInsetsBoundary>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  playerInner: {
    flex: 1,
    overflow: 'hidden',
    borderRadius: 12,
  },
  posterScrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  overlayRoot: {
    flex: 1,
  },
  overlayContent: {
    flex: 1,
    justifyContent: 'space-between',
  },
  centerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
  },
  centerPane: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doubleTapPane: {
    flex: 1,
    alignSelf: 'stretch',
  },
  subtitleBannerWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 6,
  },
  subtitleBannerPill: {
    backgroundColor: 'rgba(0,0,0,0.74)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  subtitleBannerText: {
    color: '#ffffff',
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    fontWeight: '500',
  },
  subtitleBannerTextFs: {
    fontSize: 18,
    lineHeight: 25,
  },
  fsRoot: { flex: 1, width: '100%', backgroundColor: '#000' },
  fsInner: { flex: 1, overflow: 'hidden', justifyContent: 'center' },
  hudTop: {
    position: 'absolute',
    top: 16,
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    zIndex: 12,
  },
  hudText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  hudCenter: {
    position: 'absolute',
    alignSelf: 'center',
    top: '35%',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    zIndex: 12,
  },
  hudBig: { color: '#fff', fontSize: 26, fontWeight: '800' },
  hudSmall: { color: 'rgba(255,255,255,0.85)', fontSize: 12, fontWeight: '600' },
  volumeHud: {
    position: 'absolute',
    right: 24,
    top: '22%',
    height: '50%',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    zIndex: 12,
  },
  brightnessHud: { right: undefined, left: 24 },
  volumeTrack: {
    flex: 1,
    width: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.25)',
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  volumeFill: { width: '100%', backgroundColor: '#6ea8a8' },
  pillColumn: {
    // left + right both set so the pill row's maxWidth: '62%' resolves against the player width.
    position: 'absolute',
    alignItems: 'flex-end',
    gap: 8,
    zIndex: 12,
  },
});

export default VideoPlayerControls;
