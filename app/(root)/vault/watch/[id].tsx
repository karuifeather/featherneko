import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, StatusBar, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useDispatch, useSelector } from 'react-redux';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ExpandableDescription } from '@/components/expandable-description';
import VideoPlayerControls from '@/components/video-player-controls';
import { ACCENT } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import { useThemeColors } from '@/hooks/useThemeColors';
import type { RootState } from '@/state/store';
import {
  recordVaultProgress,
  selectVaultPlaybackPrefs,
  vaultProgressKey,
} from '@/state/vaultSlice';
import { VAULT_LABEL } from '@/vault/label';
import { fetchVaultMediaInfo, type VaultMediaInfo } from '@/vault/playback/media';
import { VAULT_PLAYER_UI as UI } from '@/vault/playback/strings';
import { useVaultPlayback } from '@/vault/playback/useVaultPlayback';
import { vaultLock } from '@/vault/vaultLock';

const SAVE_EVERY_MS = 10_000;
const TOUCH_EVERY_MS = 5_000;
const EP_PAGE = 48;

/**
 * Vault player route: /vault/watch/[id]?episode=N. Reuses the main VideoPlayerControls; progress is
 * saved only to vaultSlice. Sits under VaultGate (vault/_layout), which also blocks screen capture.
 */
export default function VaultWatchScreen() {
  const params = useLocalSearchParams<{ id?: string; episode?: string; title?: string }>();
  const anilistId = Number(params.id);
  const initialEpisode = Math.max(1, Math.floor(Number(params.episode)) || 1);
  const [episode, setEpisode] = useState(initialEpisode);
  const [media, setMedia] = useState<VaultMediaInfo | null>(null);
  const [infoFailed, setInfoFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [epLimit, setEpLimit] = useState(EP_PAGE);
  const { hex } = useThemeColors();
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();
  const prefs = useSelector((s: RootState) => selectVaultPlaybackPrefs(s as any));
  const progressMap = useSelector((s: RootState) => (s as any).vault?.progress as Record<string, number> | undefined);
  const durationMap = useSelector((s: RootState) => (s as any).vault?.durations as Record<string, number> | undefined);
  const storedPosition = useSelector(
    (s: RootState) => (s as any).vault?.progress?.[vaultProgressKey(anilistId, episode)] as number | undefined
  );
  // Resume point is read once per episode; later progress writes must not re-seek the player.
  const resumeRef = useRef<{ key: string; seconds: number } | null>(null);
  const epKey = `${anilistId}-${episode}`;
  if (resumeRef.current?.key !== epKey) resumeRef.current = { key: epKey, seconds: storedPosition ?? 0 };

  useEffect(() => {
    if (!Number.isFinite(anilistId) || anilistId <= 0) return;
    let alive = true;
    fetchVaultMediaInfo(anilistId, params.title)
      .then((m) => {
        if (!alive) return;
        if (m) setMedia(m);
        else setInfoFailed(true);
      })
      .catch(() => alive && setInfoFailed(true));
    return () => {
      alive = false;
    };
  }, [anilistId, params.title]);

  const pb = useVaultPlayback(media, episode);

  // ---- progress (vault only) + keep the idle lock from firing mid-episode ----
  const lastSave = useRef(0);
  const lastTouch = useRef(0);
  const latest = useRef({ pos: 0, dur: 0 });
  const save = useCallback(
    (pos: number, dur: number) => {
      if (!media || pos <= 0) return;
      dispatch(
        recordVaultProgress({
          anilistId: media.anilistId,
          title: media.display,
          cover: media.cover,
          episodeNumber: episode,
          position: Math.floor(pos),
          duration: dur > 0 ? Math.floor(dur) : undefined,
        })
      );
    },
    [dispatch, media, episode]
  );
  const onProgress = useCallback(
    (pos: number, dur: number) => {
      latest.current = { pos, dur };
      const t = Date.now();
      if (t - lastTouch.current > TOUCH_EVERY_MS) {
        lastTouch.current = t;
        vaultLock.touch();
      }
      if (t - lastSave.current > SAVE_EVERY_MS) {
        lastSave.current = t;
        save(pos, dur);
      }
    },
    [save]
  );
  // Flush on episode change / leaving (cleanup closes over the old episode's `save`).
  useEffect(
    () => () => {
      save(latest.current.pos, latest.current.dur);
      latest.current = { pos: 0, dur: 0 };
      lastSave.current = 0;
    },
    [save]
  );

  // ---- fullscreen / orientation (same behaviour as the main player host) ----
  const fsTouched = useRef(false);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (!fsTouched.current) {
      if (!fullscreen) return;
      fsTouched.current = true;
    }
    ScreenOrientation.lockAsync(
      fullscreen ? ScreenOrientation.OrientationLock.LANDSCAPE : ScreenOrientation.OrientationLock.PORTRAIT_UP
    ).catch(() => {});
    StatusBar.setHidden(fullscreen, 'fade');
  }, [fullscreen]);
  useEffect(
    () => () => {
      if (Platform.OS === 'web') return;
      StatusBar.setHidden(false, 'fade');
      if (fsTouched.current) ScreenOrientation.unlockAsync().catch(() => {});
    },
    []
  );
  useEffect(() => {
    if (!fullscreen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setFullscreen(false);
      return true;
    });
    return () => sub.remove();
  }, [fullscreen]);

  const onPlaybackError = useCallback(() => {
    // Keep the position when failing over mid-episode.
    if (resumeRef.current && latest.current.pos > 0) resumeRef.current.seconds = latest.current.pos;
    pb.onPlaybackFailed();
  }, [pb]);

  const hasNext = media?.episodes == null || episode < media.episodes;
  const goTo = useCallback(
    (n: number) => {
      if (n < 1 || n === episode) return;
      setEpisode(n);
      try {
        router.setParams({ episode: String(n) });
      } catch {
        // local state is the source of truth
      }
    },
    [episode]
  );
  const goNext = useCallback(() => goTo(episode + 1), [goTo, episode]);
  const goPrev = useCallback(() => goTo(episode - 1), [goTo, episode]);

  const sources = useMemo(
    () =>
      pb.active
        ? [{ url: pb.active.url, quality: pb.active.label, isM3U8: pb.active.type === 'hls', streamType: pb.active.type }]
        : [],
    [pb.active]
  );
  const streamOptions = useMemo(
    () => (pb.result?.sources ?? []).map((s) => ({ quality: s.label, isM3U8: s.type === 'hls' })),
    [pb.result]
  );

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12 }}>
      <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel={UI.back}>
        <Text style={{ color: hex.text, fontSize: 16 }}>{UI.back}</Text>
      </Pressable>
      <Text style={{ color: hex.textSecondary, marginLeft: 12 }}>{`${VAULT_LABEL} · Ep ${episode}`}</Text>
    </View>
  );

  const picker = (
    <View style={{ paddingHorizontal: 16, gap: 8 }}>
      <Text style={{ color: hex.text, fontWeight: '600' }}>{UI.sources}</Text>
      <Pressable
        onPress={() => {
          setPickerOpen(false);
          pb.pickProvider(null);
        }}
        style={{ paddingVertical: 10 }}
      >
        <Text style={{ color: hex.text }}>{`${pb.manual ? '' : '• '}${UI.auto}`}</Text>
      </Pressable>
      {pb.providerStates.map((p) => (
        <Pressable
          key={p.id}
          disabled={p.disabled}
          onPress={() => {
            setPickerOpen(false);
            pb.pickProvider(p.id);
          }}
          style={{ paddingVertical: 10, opacity: p.disabled ? 0.4 : 1 }}
        >
          <Text style={{ color: hex.text }}>
            {`${pb.manual === p.id ? '• ' : ''}${p.name}${p.cooling ? ` (${UI.coolingDown})` : ''}`}
          </Text>
        </Pressable>
      ))}
    </View>
  );

  if (!Number.isFinite(anilistId) || anilistId <= 0 || infoFailed) {
    return (
      <View style={{ flex: 1, backgroundColor: hex.bg, paddingTop: insets.top }}>
        {header}
        <Text style={{ color: hex.text, padding: 16 }}>{UI.infoFailed}</Text>
      </View>
    );
  }

  const showPlayer = pb.phase === 'ready' && !!pb.active;
  const epTotal = media?.episodes ?? episode + 1;
  // Always reveal the current episode, even when opened deep into a long series.
  const epShown = Math.max(epLimit, Math.ceil(episode / EP_PAGE) * EP_PAGE);
  const metaLine = [
    `Ep ${episode}${media?.episodes ? ` / ${media.episodes}` : ''}`,
    media?.format?.replace('_', ' '),
    media?.seasonYear,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={{ flex: 1, backgroundColor: fullscreen ? '#000' : hex.bg, paddingTop: fullscreen ? 0 : insets.top }}>
      {showPlayer ? (
        <View
          style={
            fullscreen
              ? { flex: 1, backgroundColor: '#000' }
              : { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' }
          }
        >
          {renderPlayer()}
        </View>
      ) : (
        header
      )}
      {pb.phase === 'loading' || !media ? (
        <View style={{ alignItems: 'center', padding: 24, gap: 8 }}>
          <ActivityIndicator />
          <Text style={{ color: hex.text }}>
            {pb.switching ? UI.switching : pb.progress ? UI.trying(pb.progress.done, pb.progress.total) : UI.loading}
          </Text>
        </View>
      ) : null}
      {pb.phase === 'none' && media ? (
        <View style={{ padding: 16, gap: 12 }}>
          <Text style={{ color: hex.text, fontSize: 18, fontWeight: '600' }}>{UI.noSource}</Text>
          <Text style={{ color: hex.text }}>{UI.noSourceBody}</Text>
          <Pressable onPress={pb.retry} accessibilityRole="button">
            <Text style={{ color: hex.text, fontWeight: '600' }}>{UI.retry}</Text>
          </Pressable>
          {picker}
        </View>
      ) : null}
      {showPlayer && !fullscreen ? (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32, gap: 20 }}
          showsVerticalScrollIndicator={false}
        >
          <View style={{ gap: 4 }}>
            <Text style={{ color: hex.text, fontSize: 20, fontWeight: '700' }} numberOfLines={3}>
              {media?.display ?? VAULT_LABEL}
            </Text>
            <Text style={{ color: hex.textSecondary, fontSize: 13 }}>{metaLine}</Text>
          </View>

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <NavButton label={UI.previous} disabled={episode <= 1} onPress={() => goTo(episode - 1)} />
            <NavButton label={UI.next} disabled={!hasNext} onPress={goNext} primary />
          </View>

          <View style={{ gap: 10 }}>
            <Text style={{ color: hex.text, fontSize: 16, fontWeight: '600' }}>{UI.episodes}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {Array.from({ length: Math.min(epTotal, epShown) }, (_, i) => i + 1).map((n) => {
                const key = vaultProgressKey(anilistId, n);
                const dur = durationMap?.[key];
                const pos = progressMap?.[key];
                const r = dur && pos != null ? Math.min(1, pos / dur) : 0;
                const current = n === episode;
                return (
                  <Pressable
                    key={n}
                    onPress={() => goTo(n)}
                    accessibilityRole="button"
                    accessibilityLabel={`Episode ${n}`}
                    accessibilityState={{ selected: current }}
                    style={{
                      width: 56,
                      height: 44,
                      borderRadius: RADIUS.sm,
                      overflow: 'hidden',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: current ? ACCENT.primary : hex.elevated,
                      borderWidth: 1,
                      borderColor: current ? ACCENT.primary : hex.border,
                    }}
                  >
                    <Text
                      style={{
                        color: current ? '#fff' : r >= 0.9 ? hex.textSecondary : hex.text,
                        fontWeight: '600',
                      }}
                    >
                      {n}
                    </Text>
                    {r > 0 && !current ? (
                      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, backgroundColor: hex.border }}>
                        <View style={{ height: 3, width: `${Math.round(r * 100)}%`, backgroundColor: ACCENT.primary }} />
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
            {epTotal > epShown ? (
              <Pressable onPress={() => setEpLimit(epShown + EP_PAGE)} accessibilityRole="button" style={{ paddingVertical: 8 }}>
                <Text style={{ color: ACCENT.primary, fontWeight: '700' }}>{UI.showMore}</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={{ gap: 8 }}>
            <Pressable
              onPress={() => setPickerOpen((v) => !v)}
              accessibilityRole="button"
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: 14,
                borderRadius: RADIUS.sm,
                backgroundColor: hex.surface,
                borderWidth: 1,
                borderColor: hex.border,
              }}
            >
              <Text style={{ color: hex.text, fontWeight: '600' }}>{UI.chooseSource}</Text>
              <Text style={{ color: hex.textSecondary }}>{pb.result?.providerName ?? ''}</Text>
            </Pressable>
            {pickerOpen ? picker : null}
          </View>

          {media?.description ? (
            <View style={{ gap: 8 }}>
              <Text style={{ color: hex.text, fontSize: 16, fontWeight: '600' }}>{UI.synopsis}</Text>
              <ExpandableDescription
                text={media.description}
                maxLines={5}
                textClassName="text-gray-400"
                linkClassName="text-[#4a7c7c] font-semibold"
              />
            </View>
          ) : null}
        </ScrollView>
      ) : null}
    </View>
  );

  function renderPlayer() {
    return (
      <VideoPlayerControls
        key={`${pb.result?.providerId}:${pb.sourceIndex}:${pb.active?.url}`}
        sources={sources}
        headers={pb.active?.headers ?? null}
        subtitles={pb.result?.subtitles}
        posterUri={null}
        autoPlay
        initialSeekToSeconds={resumeRef.current?.seconds}
        onProgress={onProgress}
        onPlayStarted={pb.onPlaybackStarted}
        onPlaybackError={onPlaybackError}
        isFullscreen={fullscreen}
        onFullscreenChange={setFullscreen}
        controlsVisible
        onBack={() => router.back()}
        animeTitle={VAULT_LABEL}
        episodeTitle={null}
        episodeNumber={episode}
        onNextEpisode={hasNext ? goNext : undefined}
        onPreviousEpisode={episode > 1 ? goPrev : undefined}
        previousEpisodeAccessibilityLabel={episode > 1 ? UI.previousEpisodeA11y(episode - 1) : undefined}
        nextEpisodeAccessibilityLabel={hasNext ? UI.nextEpisodeA11y(episode + 1) : undefined}
        nextEpisodeLabel={hasNext ? UI.nextLabel(episode + 1) : undefined}
        autoplayNext={prefs.autoNext}
        onEnded={() => save(latest.current.dur, latest.current.dur)}
        streamOptions={streamOptions}
        activeStreamIndex={pb.sourceIndex}
        onSelectStream={pb.setSourceIndex}
      />
    );
  }
}

function NavButton({
  label,
  onPress,
  disabled,
  primary,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  const { hex } = useThemeColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={{
        flex: 1,
        height: 46,
        borderRadius: RADIUS.button,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.4 : 1,
        backgroundColor: primary ? ACCENT.primary : hex.elevated,
        borderWidth: 1,
        borderColor: primary ? ACCENT.primary : hex.border,
      }}
    >
      <Text style={{ color: primary ? '#fff' : hex.text, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}
