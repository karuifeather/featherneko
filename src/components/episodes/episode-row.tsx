import React from 'react';
import { View, Text, Pressable, TouchableOpacity } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faEllipsisVertical, faCheck, faPlay, faCircleDown } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';

import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { Episode } from '@/types';
import { useThemeColors } from '@/hooks/useThemeColors';
import { RADIUS, SPACING, TYPOGRAPHY } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';
import { formatLocalDate } from '@/utils/dateTime';
import { formatRemaining, formatEpisodeLength, episodeLengthSeconds } from '@/utils/animeUi';
import type { DownloadStatus } from '@/downloads/types';
import type { EpisodeKind } from '@/utils/fillerList';

/** Tag shown for non-canon episodes (animefillerlist.com). Canon episodes get none. */
const KIND_TAG: Partial<Record<EpisodeKind, { label: string; color: string; bg: string }>> = {
  filler: { label: 'Filler', color: '#f59e0b', bg: 'rgba(245,158,11,0.16)' },
  mixed: { label: 'Mixed', color: '#a78bfa', bg: 'rgba(167,139,250,0.16)' },
};

export interface EpisodeRowProps {
  episode: Episode;
  thumbUri: string;
  isWatched: boolean;
  /** 0..1 fraction watched (partially watched shows a bar). */
  progressRatio: number;
  /** Real duration (seconds) recorded during playback; preferred over the Kitsu length. */
  durationSeconds?: number;
  isAired: boolean;
  isExpanded: boolean;
  /** Currently playing (watch screen). */
  isCurrent?: boolean;
  /** The episode the user should watch next / resume (details screen). */
  isUpNext?: boolean;
  onPress: () => void;
  onExpandToggle?: () => void;
  onPlayPress: () => void;
  /** Long press or overflow button. */
  onMenuPress?: () => void;
  /** Offline download state of this episode (null = not downloaded). */
  downloadStatus?: DownloadStatus | null;
  /** 0..1 while downloading. */
  downloadProgress?: number;
  /** Canon / filler kind when a filler guide exists for the series. */
  kind?: EpisodeKind | null;
}

function downloadLabel(status: DownloadStatus, progress: number): string {
  if (status === 'completed') return 'Downloaded';
  if (status === 'downloading') return progress > 0 ? `Downloading ${Math.round(progress * 100)}%` : 'Downloading';
  if (status === 'paused') return 'Download paused';
  if (status === 'failed') return 'Download failed';
  return 'Download queued';
}

const THUMB_W = 120;
const THUMB_H = 68;

export const EPISODE_ROW_HEIGHT = THUMB_H + 16;

function EpisodeRowImpl({
  episode,
  thumbUri,
  isWatched,
  progressRatio,
  durationSeconds,
  isAired,
  isExpanded,
  isCurrent,
  isUpNext,
  onPress,
  onMenuPress,
  downloadStatus,
  downloadProgress = 0,
  kind,
}: EpisodeRowProps) {
  const kindTag = kind ? KIND_TAG[kind] : undefined;
  const { hex } = useThemeColors();

  const num = episode.attributes?.number ?? 0;
  const title = episode.attributes?.canonicalTitle || `Episode ${num}`;
  const lengthSec = episodeLengthSeconds(episode.attributes?.length, durationSeconds);
  const showProgress = !isWatched && progressRatio > 0 && progressRatio < 0.9;

  const metaParts: string[] = [`Ep ${num}`];
  if (!isAired) {
    if (episode.attributes?.airdate) metaParts.push(`Airs ${formatLocalDate(episode.attributes.airdate)}`);
    else metaParts.push('Not aired yet');
  } else if (showProgress && lengthSec) {
    const left = formatRemaining(lengthSec * (1 - progressRatio));
    if (left) metaParts.push(left);
  } else {
    const len = formatEpisodeLength(lengthSec != null ? lengthSec / 60 : null);
    if (len) metaParts.push(len);
  }
  if (downloadStatus) metaParts.push(downloadLabel(downloadStatus, downloadProgress));
  const highlighted = isCurrent || isUpNext;

  return (
    <View
      style={{
        marginBottom: SPACING.sm,
        backgroundColor: highlighted ? hex.elevated : hex.surface,
        borderRadius: RADIUS.sm,
        overflow: 'hidden',
        borderWidth: 1,
        borderLeftWidth: highlighted ? 3 : 1,
        borderColor: highlighted ? ACCENT.primary : hex.border,
        opacity: isAired ? 1 : 0.6,
      }}
    >
      <Pressable
        onPress={onPress}
        onLongPress={onMenuPress}
        delayLongPress={350}
        style={{ padding: 6 }}
        accessibilityLabel={`Episode ${num}: ${title}. ${isAired ? 'Double tap to play' : 'Not yet aired'}${kindTag ? `. ${kindTag.label} episode` : ''}${isWatched ? '. Watched' : ''}${downloadStatus === 'completed' ? '. Downloaded' : ''}`}
        accessibilityRole="button"
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ width: THUMB_W, height: THUMB_H, borderRadius: 6, overflow: 'hidden' }}>
          {thumbUri ? (
            <ImageWithFallback
              source={{ uri: thumbUri }}
              style={{ width: THUMB_W, height: THUMB_H }}
              resizeMode="cover"
              fadeInDuration={200}
            />
          ) : (
            <View
              style={{
                width: THUMB_W,
                height: THUMB_H,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: hex.elevated,
              }}
            >
              <Text style={{ color: hex.textTertiary, fontSize: 26, fontWeight: '800' }}>{num}</Text>
            </View>
          )}
          {isWatched && !isCurrent && (
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)' }} />
          )}
          {(isCurrent || isUpNext) && (
            <View
              style={{
                position: 'absolute',
                left: 4,
                bottom: showProgress ? 7 : 4,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 4,
                backgroundColor: ACCENT.primary,
              }}
            >
              <FontAwesomeIcon icon={faPlay} size={8} color="#fff" />
              <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>
                {isCurrent ? 'Playing' : showProgress ? 'Resume' : 'Up next'}
              </Text>
            </View>
          )}
          {showProgress && (
            <View
              style={{
                position: 'absolute',
                bottom: 0,
                left: 0,
                right: 0,
                height: 3,
                backgroundColor: 'rgba(0,0,0,0.55)',
              }}
            >
              <View
                style={{
                  width: `${Math.min(1, progressRatio) * 100}%`,
                  height: '100%',
                  backgroundColor: ACCENT.primary,
                }}
              />
            </View>
          )}
        </View>

        <View style={{ flex: 1, minWidth: 0, marginLeft: 10, marginRight: 4 }}>
          <Text
            style={{
              fontSize: TYPOGRAPHY.cardTitle.fontSize - 1,
              fontWeight: TYPOGRAPHY.cardTitle.fontWeight,
              color: hex.text,
              lineHeight: 19,
            }}
            numberOfLines={2}
            ellipsizeMode="tail"
          >
            {title}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3, minWidth: 0 }}>
            {kindTag ? (
              <View
                style={{
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 4,
                  backgroundColor: kindTag.bg,
                  marginRight: 6,
                }}
              >
                <Text style={{ fontSize: 10, fontWeight: '700', color: kindTag.color }}>{kindTag.label}</Text>
              </View>
            ) : null}
            <Text
              style={{ flexShrink: 1, fontSize: TYPOGRAPHY.caption.fontSize, color: hex.textTertiary }}
              numberOfLines={1}
            >
              {metaParts.join(' · ')}
            </Text>
          </View>
        </View>

        {downloadStatus === 'completed' && (
          <View style={{ marginRight: 6 }} accessibilityLabel="Downloaded">
            <FontAwesomeIcon icon={faCircleDown} size={18} color={ACCENT.primary} />
          </View>
        )}
        {isWatched && (
          <View
            style={{
              width: 20,
              height: 20,
              borderRadius: 10,
              backgroundColor: ACCENT.primary,
              alignItems: 'center',
              justifyContent: 'center',
              marginRight: 2,
            }}
            accessibilityLabel="Watched"
          >
            <FontAwesomeIcon icon={faCheck} size={11} color="#fff" />
          </View>
        )}
        {onMenuPress && (
          <TouchableOpacity
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onMenuPress();
            }}
            hitSlop={8}
            style={{ paddingHorizontal: 8, paddingVertical: 10 }}
            accessibilityLabel="Episode options"
            accessibilityRole="button"
          >
            <FontAwesomeIcon icon={faEllipsisVertical} size={16} color={hex.textTertiary} />
          </TouchableOpacity>
        )}
        </View>
      </Pressable>

      {isExpanded && episode.attributes?.synopsis ? (
        <View
          style={{
            paddingHorizontal: SPACING.base,
            paddingBottom: SPACING.xs + 2,
            paddingTop: 6,
            borderTopWidth: 1,
            borderTopColor: hex.border,
          }}
        >
          <Text style={{ fontSize: TYPOGRAPHY.caption.fontSize, color: hex.textSecondary, lineHeight: 18 }}>
            {episode.attributes.synopsis}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export const EpisodeRow = React.memo(EpisodeRowImpl);
