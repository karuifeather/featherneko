import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { Anime, Episode } from '@/types';
import { useSelectedAnime } from '@/context/anime-provider';
import { useEpisodeContext } from '@/context/episode-provider';
import { useRouter } from 'expo-router';
import {
  buildWatchHref,
  isSameEpisode,
  newLaunchId,
  type PlayingIdentity,
  type WatchTarget,
} from '@/components/player/watchNavigation';

/** What the player is playing, frozen so browsing elsewhere can't swap the stream. */
export interface PlayerSession {
  anime: Partial<Anime>;
  episode: Episode;
  malId: number;
}

/** A started launch (explicit tap, Continue Watching, details "Watch" button). */
export interface PlayerLaunch {
  malId: number;
  episodeNumber: number;
  /** Explicit resume position; null = use the stored progress. */
  resumeSeconds: number | null;
  /** Changes on every launch so repeat launches of the same params still re-run. */
  token: number;
}

interface PlayerSessionContextType {
  /** True while the full watch UI is showing; false = mini player (or nothing). */
  expanded: boolean;
  session: PlayerSession | null;
  launch: PlayerLaunch | null;
  setSession: (s: PlayerSession | null) => void;
  /**
   * Start playing `target` and show the watch UI. If it is already the episode playing, it is
   * only brought back (never restarted).
   */
  startPlayback: (target: WatchTarget) => void;
  /** Show the watch UI for whatever is current (no context change). */
  expand: () => void;
  /** Show the watch UI for what is playing: puts the playing series back in context. */
  restore: () => void;
  /** Snapshot for the watch route's focus decision (see decideWatchFocus). */
  getFocusState: () => { playing: PlayingIdentity | null; activeLaunchId: string | null };
  /** Called by the watch route when it loses focus (back, or another screen pushed over it). */
  minimize: () => void;
  /** Stop playback and dismiss the mini player. */
  close: () => void;
  /** Mini player tap: put the playing series back in context so the watch UI shows it. */
  restoreContext: () => void;
}

const PlayerSessionContext = createContext<PlayerSessionContextType | undefined>(undefined);

export const usePlayerSession = () => {
  const ctx = useContext(PlayerSessionContext);
  if (!ctx) throw new Error('usePlayerSession must be used within a PlayerSessionProvider');
  return ctx;
};

const playingIdentity = (s: PlayerSession | null): PlayingIdentity | null => {
  const episodeNumber = s?.episode.attributes?.number;
  return s && episodeNumber != null ? { malId: s.malId, episodeNumber } : null;
};

export const PlayerSessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [expanded, setExpanded] = useState(false);
  const [session, setSessionState] = useState<PlayerSession | null>(null);
  const [launch, setLaunch] = useState<PlayerLaunch | null>(null);
  const { setSelectedAnime } = useSelectedAnime();
  const { setSelectedEpisode } = useEpisodeContext();
  const sessionRef = useRef<PlayerSession | null>(null);
  sessionRef.current = session;
  const tokenRef = useRef(0);

  const setSession = useCallback((s: PlayerSession | null) => setSessionState(s), []);

  const restoreContext = useCallback(() => {
    const s = sessionRef.current;
    if (!s) return;
    setSelectedAnime(s.anime);
    setSelectedEpisode(s.episode, s.malId);
  }, [setSelectedAnime, setSelectedEpisode]);

  const activeLaunchIdRef = useRef<string | null>(null);

  const restore = useCallback(() => {
    restoreContext();
    setLaunch(null);
    setExpanded(true);
  }, [restoreContext]);

  const expand = useCallback(() => setExpanded(true), []);

  const startPlayback = useCallback(
    (target: WatchTarget) => {
      activeLaunchIdRef.current = target.launchId;
      if (isSameEpisode(playingIdentity(sessionRef.current), target)) {
        // Same episode that is already playing (minimized): just bring it back.
        restore();
        return;
      }
      setLaunch({
        malId: target.malId,
        episodeNumber: target.episodeNumber,
        resumeSeconds: target.resumeSeconds,
        token: ++tokenRef.current,
      });
      setExpanded(true);
    },
    [restore]
  );

  const getFocusState = useCallback(
    () => ({ playing: playingIdentity(sessionRef.current), activeLaunchId: activeLaunchIdRef.current }),
    []
  );

  const minimize = useCallback(() => setExpanded(false), []);
  const close = useCallback(() => {
    setExpanded(false);
    setSessionState(null);
    setLaunch(null);
    // Keep the last launch id: older watch URLs (web history) must stay recognisable as stale.
  }, []);

  const value = useMemo(
    () => ({
      expanded,
      session,
      launch,
      setSession,
      startPlayback,
      expand,
      restore,
      getFocusState,
      minimize,
      close,
      restoreContext,
    }),
    [expanded, session, launch, setSession, startPlayback, expand, restore, getFocusState, minimize, close, restoreContext]
  );
  return <PlayerSessionContext.Provider value={value}>{children}</PlayerSessionContext.Provider>;
};

/**
 * Explicit "play this episode" (episode tap, Watch button, Continue Watching): starts playback and
 * expands the watch UI right away (no waiting for the route to focus or providers to resolve),
 * then brings the single watch route to the top.
 */
export function useStartWatching() {
  const router = useRouter();
  const { startPlayback } = usePlayerSession();
  return useCallback(
    (t: { malId: number; episodeNumber: number; resumeSeconds?: number | null }) => {
      const target: WatchTarget = {
        malId: t.malId,
        episodeNumber: t.episodeNumber,
        resumeSeconds: t.resumeSeconds != null && t.resumeSeconds > 0 ? t.resumeSeconds : null,
        launchId: newLaunchId(),
      };
      startPlayback(target);
      router.push(buildWatchHref(target));
    },
    [router, startPlayback]
  );
}
