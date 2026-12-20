import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "react-native";
import type { DirectSubtitle } from "@/utils/direct/types";
import {
  buildCastMediaInfo,
  castTrackIdForSubtitle,
  isCastableUrl,
  type CastUrlResult,
} from "@/utils/cast/castMedia";
import {
  endCastSession,
  showCastDialog,
  useCastState,
} from "@/utils/cast/googleCast";

const PROGRESS_INTERVAL_MS = 5000;

export interface CastPlaybackOptions {
  url: string | null | undefined;
  headers: Record<string, string | undefined> | null;
  isM3U8?: boolean;
  streamType?: "hls" | "dash" | "mp4" | "embed";
  animeTitle?: string | null;
  episodeTitle?: string | null;
  episodeNumber?: number | null;
  posterUri?: string | null;
  subtitles?: DirectSubtitle[];
  activeSubId: string;
  playbackRate: number;
  /** Live local position / duration (read when the session starts, written from the remote). */
  currentTimeRef: { current: number };
  durationRef: { current: number };
  /** Owned by the player so its native listeners can keep local playback paused while casting. */
  castingRef: { current: boolean };
  /** Resume position used when casting starts before local playback reached it. */
  initialSeekToSeconds?: number;
  onPauseLocal: () => void;
  onResumeLocal: (positionSeconds: number) => void;
  onRemotePosition: (positionSeconds: number, durationSeconds: number) => void;
  onProgress: (positionSeconds: number, durationSeconds: number) => void;
  onRemoteEnded: () => void;
}

export interface CastPlayback {
  /** Show the Cast button: native module present and a receiver (or session) exists. */
  buttonVisible: boolean;
  castable: CastUrlResult;
  /** A Cast session is connected (even if this source could not be loaded on it). */
  connected: boolean;
  /** This player's media is (being) played on the receiver; local playback stays paused. */
  casting: boolean;
  castingRef: { current: boolean };
  deviceName: string | null;
  remotePlaying: boolean;
  remoteBuffering: boolean;
  remotePosition: number;
  remoteDuration: number;
  onCastPress: () => void;
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  stop: () => void;
}

/**
 * Hands the current stream to a Chromecast session and mirrors the remote state back. Mounting
 * while a session is already connected (e.g. after autoplay-next) loads the new episode too.
 */
export function useCastPlayback(opts: CastPlaybackOptions): CastPlayback {
  const cast = useCastState();
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const castable = useMemo(
    () => isCastableUrl(opts.url, opts.headers, opts.streamType),
    [opts.url, opts.headers, opts.streamType],
  );

  const [casting, setCasting] = useState(false);
  const castingRef = opts.castingRef;
  const loadedUrlRef = useRef<string | null>(null);
  const blockedWarnedRef = useRef(false);
  const lastRemotePosRef = useRef<number | null>(null);
  const remoteDurRef = useRef(0);
  const endedFiredRef = useRef(false);
  /** Receiver reported playing/paused/buffering since our load (ignores a stale "finished"). */
  const sawActiveRef = useRef(false);

  const setCastingBoth = useCallback((v: boolean) => {
    castingRef.current = v;
    setCasting(v);
  }, []);

  const client = cast.client;

  // Session connected (or this player mounted into one): load our media on the receiver.
  useEffect(() => {
    if (!client) return;
    // Source still resolving: wait for a URL instead of warning.
    if (!optsRef.current.url) return;
    if (!castable.ok) {
      if (castingRef.current) {
        // Switched to a source the receiver can't play: stop the TV (keep the session) and continue here.
        loadedUrlRef.current = null;
        void client.stop().catch(() => {});
        setCastingBoth(false);
        optsRef.current.onResumeLocal(
          lastRemotePosRef.current ?? optsRef.current.currentTimeRef.current,
        );
      }
      if (!blockedWarnedRef.current) {
        blockedWarnedRef.current = true;
        Alert.alert(
          "Can't cast this source",
          `${castable.reason}\n\nPlaying on this phone instead.`,
        );
      }
      return;
    }
    if (loadedUrlRef.current === castable.url) return;
    loadedUrlRef.current = castable.url;
    const o = optsRef.current;
    const local = o.currentTimeRef.current;
    const startTime =
      local > 0 ? local : Math.max(0, o.initialSeekToSeconds ?? 0);
    lastRemotePosRef.current = startTime;
    endedFiredRef.current = false;
    sawActiveRef.current = false;
    setCastingBoth(true);
    o.onPauseLocal();
    const trackId = castTrackIdForSubtitle(o.activeSubId, o.subtitles);
    client
      .loadMedia({
        mediaInfo: buildCastMediaInfo({
          url: castable.url,
          isM3U8: o.isM3U8,
          streamType: o.streamType,
          animeTitle: o.animeTitle,
          episodeTitle: o.episodeTitle,
          episodeNumber: o.episodeNumber,
          posterUri: o.posterUri,
          subtitles: o.subtitles,
          durationSeconds: o.durationRef.current,
        }),
        startTime,
        autoplay: true,
        ...(o.playbackRate && o.playbackRate !== 1
          ? { playbackRate: o.playbackRate }
          : {}),
      })
      .then(() => {
        if (trackId != null)
          return client.setActiveTrackIds([trackId]).catch(() => {});
      })
      .catch((e: unknown) => {
        setCastingBoth(false);
        Alert.alert(
          "Couldn't cast",
          `The Chromecast could not load this stream${e instanceof Error && e.message ? ` (${e.message})` : ""}. Playing on this phone instead.`,
        );
        optsRef.current.onResumeLocal(startTime);
      });
  }, [client, castable, setCastingBoth]);

  // Session ended (stop, disconnect, receiver closed): resume locally where the TV was.
  useEffect(() => {
    if (client) return;
    loadedUrlRef.current = null;
    blockedWarnedRef.current = false;
    if (!castingRef.current) return;
    setCastingBoth(false);
    const pos = lastRemotePosRef.current;
    optsRef.current.onResumeLocal(
      pos ?? optsRef.current.currentTimeRef.current,
    );
  }, [client, setCastingBoth]);

  const status = cast.mediaStatus;
  const remoteDuration =
    (status?.mediaInfo?.streamDuration && status.mediaInfo.streamDuration > 0
      ? status.mediaInfo.streamDuration
      : 0) || opts.durationRef.current;
  remoteDurRef.current = remoteDuration;

  // Mirror the remote position into the player (skip segments, unmount flush, resume).
  useEffect(() => {
    if (!casting || cast.streamPosition == null) return;
    lastRemotePosRef.current = cast.streamPosition;
    optsRef.current.onRemotePosition(cast.streamPosition, remoteDurRef.current);
  }, [casting, cast.streamPosition]);

  // Keep saving episode progress from the remote position (local player is paused).
  useEffect(() => {
    if (!casting) return;
    const id = setInterval(() => {
      const pos = lastRemotePosRef.current;
      if (pos != null && remoteDurRef.current > 0)
        optsRef.current.onProgress(pos, remoteDurRef.current);
    }, PROGRESS_INTERVAL_MS);
    return () => clearInterval(id);
  }, [casting]);

  // Remote finished (autoplay-next) or failed mid-way.
  const playerState = status?.playerState ?? null;
  const idleReason = status?.idleReason ?? null;
  useEffect(() => {
    if (!casting) return;
    if (playerState && playerState !== "idle") {
      sawActiveRef.current = true;
      return;
    }
    // Until the receiver picks up our media, an idle state belongs to the previous item.
    if (playerState !== "idle" || !sawActiveRef.current) return;
    if (idleReason === "finished" && !endedFiredRef.current) {
      endedFiredRef.current = true;
      optsRef.current.onRemoteEnded();
    } else if (idleReason === "error") {
      setCastingBoth(false);
      Alert.alert(
        "Couldn't cast",
        "The Chromecast stopped playing this stream. Playing on this phone instead.",
      );
      optsRef.current.onResumeLocal(lastRemotePosRef.current ?? 0);
    }
  }, [casting, playerState, idleReason, setCastingBoth]);

  const onCastPress = useCallback(() => {
    if (!castable.ok && !client) {
      Alert.alert("Can't cast this source", castable.reason);
      return;
    }
    void showCastDialog();
  }, [castable, client]);

  const play = useCallback(() => {
    if (playerState === "idle" && idleReason === "finished") {
      void client?.seek({ position: 0 }).catch(() => {});
      endedFiredRef.current = false;
    }
    void client?.play().catch(() => {});
  }, [client, playerState, idleReason]);
  const pause = useCallback(() => {
    void client?.pause().catch(() => {});
  }, [client]);
  const seekTo = useCallback(
    (seconds: number) => {
      const dur = remoteDurRef.current;
      const target = Math.max(
        0,
        dur > 0 ? Math.min(seconds, dur - 0.5) : seconds,
      );
      lastRemotePosRef.current = target;
      endedFiredRef.current = false;
      void client?.seek({ position: target }).catch(() => {});
    },
    [client],
  );
  const stop = useCallback(() => {
    void endCastSession();
  }, []);

  return {
    buttonVisible: cast.supported && (cast.devicesAvailable || !!client),
    castable,
    connected: !!client,
    casting,
    castingRef,
    deviceName: cast.device?.friendlyName ?? null,
    remotePlaying: playerState === "playing",
    remoteBuffering: playerState === "buffering" || playerState === "loading",
    remotePosition: lastRemotePosRef.current ?? cast.streamPosition ?? 0,
    remoteDuration,
    onCastPress,
    play,
    pause,
    seekTo,
    stop,
  };
}
