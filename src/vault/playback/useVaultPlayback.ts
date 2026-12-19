/**
 * Playback session for one vault episode: resolves sources through the provider-agnostic resolver
 * and fails over (next source, then next provider) when playback cannot start.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import { selectVaultPlaybackPrefs } from '@/state/vaultSlice';
import { vaultBreaker } from './breaker';
import type { VaultMediaInfo } from './media';
import { getVaultProviders } from './registry';
import { resolveVaultEpisode } from './resolver';
import type { VaultResolveResult } from './types';

export type VaultPlaybackPhase = 'loading' | 'ready' | 'none';

export function useVaultPlayback(media: VaultMediaInfo | null, episode: number) {
  const prefs = useSelector((s: RootState) => selectVaultPlaybackPrefs(s as any));
  const providers = getVaultProviders();
  const [phase, setPhase] = useState<VaultPlaybackPhase>('loading');
  const [result, setResult] = useState<VaultResolveResult | null>(null);
  const [sourceIndex, setSourceIndex] = useState(0);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [switching, setSwitching] = useState(false);
  const [manual, setManual] = useState<string | null>(null);
  const excluded = useRef<string[]>([]);
  const runId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const run = useCallback(
    async (opts: { force?: boolean; preferred?: string | null; auto?: boolean } = {}) => {
      if (!media) return;
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      const id = ++runId.current;
      setPhase('loading');
      setSwitching(!!opts.auto);
      setProgress(null);
      try {
        const r = await resolveVaultEpisode(
          {
            anilistId: media.anilistId,
            titles: media.titles,
            malId: media.malId,
            episode,
            audio: 'sub',
            episodes: media.episodes,
            seasonYear: media.seasonYear,
            format: media.format,
          },
          {
            providers,
            order: prefsRef.current.providerOrder,
            disabled: prefsRef.current.disabledProviders,
            preferred: opts.preferred ?? null,
            exclude: excluded.current,
            force: opts.force,
            signal: ac.signal,
            onProgress: (p) => id === runId.current && setProgress(p),
          }
        );
        if (id !== runId.current) return;
        setResult(r);
        setSourceIndex(0);
        setPhase('ready');
      } catch {
        if (id !== runId.current) return;
        setResult(null);
        setPhase('none');
      } finally {
        if (id === runId.current) setSwitching(false);
      }
    },
    [media, episode, providers]
  );

  // New episode / media: reset failover memory and resolve.
  useEffect(() => {
    excluded.current = [];
    setManual(null);
    setResult(null);
    run();
    return () => {
      runId.current += 1;
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media?.anilistId, episode]);

  const retry = useCallback(() => {
    excluded.current = [];
    run({ force: true, preferred: manual });
  }, [run, manual]);

  const pickProvider = useCallback(
    (id: string | null) => {
      excluded.current = [];
      setManual(id);
      run({ preferred: id, force: !!id });
    },
    [run]
  );

  /** Playback of the current source failed to start / errored. */
  const lastFail = useRef({ key: '', at: 0 });
  const onPlaybackFailed = useCallback(() => {
    if (!result) return;
    // The player can report several errors for one source; count it once.
    const key = `${result.providerId}:${sourceIndex}`;
    const now = Date.now();
    if (lastFail.current.key === key && now - lastFail.current.at < 3000) return;
    lastFail.current = { key, at: now };
    if (sourceIndex + 1 < result.sources.length) {
      setSourceIndex(sourceIndex + 1);
      return;
    }
    vaultBreaker.recordFailure(result.providerId);
    excluded.current = [...excluded.current, result.providerId];
    run({ auto: true, preferred: null });
  }, [result, sourceIndex, run]);

  const onPlaybackStarted = useCallback(() => {
    if (result) vaultBreaker.recordSuccess(result.providerId);
  }, [result]);

  const active = result?.sources[sourceIndex] ?? null;
  const providerStates = useMemo(
    () =>
      providers.map((p) => ({
        id: p.id,
        name: p.name,
        cooling: vaultBreaker.isOpen(p.id),
        disabled: prefs.disabledProviders.includes(p.id),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [providers, prefs.disabledProviders, phase]
  );

  return {
    phase,
    result,
    active,
    sourceIndex,
    setSourceIndex,
    progress,
    switching,
    manual,
    providerStates,
    retry,
    pickProvider,
    onPlaybackFailed,
    onPlaybackStarted,
  };
}
