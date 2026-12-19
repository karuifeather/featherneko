import React from 'react';
import { View, Text, ScrollView, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { useStartWatching } from '@/context/player-session';
import { useSelector } from 'react-redux';
import * as Haptics from 'expo-haptics';
import { RootState } from '@/state/store';
import type { ContinueWatchingEntry } from '@/state/continueWatchingSlice';
import { COMPLETED_THRESHOLD, isSampledContinueEntry } from '@/state/episodeProgressSlice';
import { useEpisodeProgressInfo } from '@/hooks/useResumeInfo';
import { useShelfCardWidth, SHELF_GAP, SHELF_PAD } from '@/hooks/useShelfCardWidth';
import { formatRemaining, computeContinueCard, sanitizeContinueEntries } from '@/utils/animeUi';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faPlay } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { LinkButton } from '@/components/ui/link-button';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';

function ContinueCard({ entry }: { entry: ContinueWatchingEntry }) {
  const startWatching = useStartWatching();
  const { text, textSecondary, hex } = useThemeColors();
  const { width, height } = useShelfCardWidth();
  const dt = useDisplayTitle();
  const info = useEpisodeProgressInfo(entry.malId, entry.episodeNumber);

  const { fraction, finished, targetEp, resumeAt, subtitle } = computeContinueCard(
    entry,
    info,
    COMPLETED_THRESHOLD
  );

  return (
    <TouchableOpacity
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        startWatching({ malId: entry.malId, episodeNumber: targetEp, resumeSeconds: resumeAt });
      }}
      activeOpacity={0.9}
      style={{ width }}
      accessibilityLabel={`Continue ${dt(entry)}, ${subtitle}`}
      accessibilityRole="button"
    >
      <View style={{ width, height, borderRadius: RADIUS.poster, overflow: 'hidden' }}>
        <ImageWithFallback
          source={{ uri: entry.coverImage }}
          style={{ width, height, borderRadius: RADIUS.poster }}
          resizeMode="cover"
        />
        {/* Play overlay */}
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(0,0,0,0.18)',
          }}
          pointerEvents="none"
        >
          <View
            style={{
              width: 38,
              height: 38,
              borderRadius: 19,
              backgroundColor: 'rgba(0,0,0,0.6)',
              borderWidth: 1.5,
              borderColor: '#fff',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <FontAwesomeIcon icon={faPlay} size={14} color="#fff" style={{ marginLeft: 2 }} />
          </View>
        </View>
        {/* Progress bar */}
        {!finished && fraction > 0 && (
          <View
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              height: 5,
              backgroundColor: 'rgba(0,0,0,0.6)',
            }}
          >
            <View
              style={{
                width: `${Math.max(4, fraction * 100)}%`,
                height: '100%',
                backgroundColor: ACCENT.primary,
              }}
            />
          </View>
        )}
      </View>
      <Text
        className={text}
        style={{
          fontSize: TYPOGRAPHY.cardTitle.fontSize - 1,
          fontWeight: TYPOGRAPHY.cardTitle.fontWeight,
          marginTop: 6,
          lineHeight: 18,
        }}
        numberOfLines={2}
        ellipsizeMode="tail"
      >
        {dt(entry)}
      </Text>
      <Text
        className={textSecondary}
        style={{ fontSize: TYPOGRAPHY.caption.fontSize, marginTop: 2, color: hex.textSecondary }}
        numberOfLines={1}
      >
        {subtitle}
      </Text>
    </TouchableOpacity>
  );
}

export default function ContinueWatchingRow({ topInset = 0 }: { topInset?: number }) {
  const router = useRouter();
  const { text } = useThemeColors();
  const rawEntries = useSelector(
    (state: RootState) => state.continueWatching?.entries
  );
  // Filter valid entries; persist can yield corrupted/partial data in production
  const watchlistItems = useSelector((state: RootState) => state.watchlist?.items);
  const durationByKey = useSelector((state: RootState) => state.episodeProgress?.durationByKey);
  const entries = React.useMemo(() => {
    const hidden = new Set((watchlistItems ?? []).filter((i) => i.hidden).map((i) => i.malId));
    return sanitizeContinueEntries<ContinueWatchingEntry>(rawEntries).filter(
      (e) => !hidden.has(e.malId) && !isSampledContinueEntry(e, durationByKey)
    );
  }, [rawEntries, watchlistItems, durationByKey]);

  if (entries.length === 0) return null;

  return (
    <View style={{ marginBottom: 28, paddingTop: topInset }}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingHorizontal: 16,
          marginBottom: 12,
        }}
      >
        <Text
          className={text}
          style={{
            fontSize: TYPOGRAPHY.sectionTitle.fontSize,
            fontWeight: TYPOGRAPHY.sectionTitle.fontWeight,
            lineHeight: TYPOGRAPHY.sectionTitle.lineHeight,
          }}
        >
          Continue watching
        </Text>
        <LinkButton
          label="See all"
          onPress={() => router.push('/(root)/watch-history')}
          ariaLabel="See all continue watching"
        />
      </View>
      <ScrollView
        horizontal
        contentContainerStyle={{ gap: SHELF_GAP, paddingHorizontal: SHELF_PAD }}
        showsHorizontalScrollIndicator={false}
      >
        {entries.map((entry) => (
          <ContinueCard key={`cw-${entry.malId}-${entry.episodeNumber}`} entry={entry} />
        ))}
      </ScrollView>
    </View>
  );
}
