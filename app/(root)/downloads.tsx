import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import {
  faChevronLeft,
  faCircleDown,
  faPause,
  faPlay,
  faRotateRight,
  faTrash,
} from '@fortawesome/free-solid-svg-icons';
import { useStartWatching } from '@/context/player-session';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { TYPOGRAPHY, RADIUS, SPACING } from '@/constants/designTokens';
import { ACCENT, SEMANTIC } from '@/constants/colors';
import { selectDownloadItems } from '@/state/downloadsSlice';
import type { RootState } from '@/state/store';
import type { DownloadRecord } from '@/downloads/types';
import { formatBytes } from '@/downloads/paths';
import {
  deleteDownload,
  initDownloads,
  isDownloadsSupported,
  pauseDownload,
  resumeDownload,
} from '@/downloads/downloadManager';
import { availableSpace } from '@/downloads/storage';
import { P2P_KEEP_OPEN_NOTE } from '@/downloads/torrentDownload';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';

function statusText(r: DownloadRecord): string {
  switch (r.status) {
    case 'completed':
      return `Downloaded · ${formatBytes(r.totalBytes || r.bytesWritten)}`;
    case 'downloading': {
      const pct = `${Math.round(r.progress * 100)}%`;
      if (r.totalBytes > 0) return `${pct} · ${formatBytes(r.bytesWritten)} of ${formatBytes(r.totalBytes)}`;
      return r.bytesWritten > 0 ? `${pct} · ${formatBytes(r.bytesWritten)}` : pct;
    }
    case 'resolving':
      return 'Finding stream…';
    case 'queued':
      return 'Waiting…';
    case 'paused':
      return r.progress > 0 ? `Paused · ${Math.round(r.progress * 100)}%` : 'Paused';
    case 'failed':
      return r.error || 'Download failed';
    default:
      return '';
  }
}

function IconButton({
  icon,
  color,
  label,
  onPress,
}: {
  icon: typeof faPlay;
  color: string;
  label: string;
  onPress: () => void;
}) {
  const { hex } = useThemeColors();
  return (
    <TouchableOpacity
      onPress={onPress}
      hitSlop={6}
      style={{
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: hex.elevated,
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: 8,
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <FontAwesomeIcon icon={icon} size={14} color={color} />
    </TouchableOpacity>
  );
}

export default function DownloadsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const startWatching = useStartWatching();
  const { hex } = useThemeColors();
  const displayTitle = useDisplayTitle();
  const dt = (r: DownloadRecord) =>
    displayTitle({ title: r.animeTitle, titleEnglish: r.animeTitleEnglish, titleRomaji: r.animeTitleRomaji });
  const supported = isDownloadsSupported();
  const items = useSelector((state: RootState) => selectDownloadItems(state));
  const records = useMemo(
    () => Object.values(items).sort((a, b) => b.createdAt - a.createdAt),
    [items]
  );
  const usedBytes = useMemo(
    () => records.reduce((sum, r) => sum + (r.status === 'completed' ? r.totalBytes || r.bytesWritten : r.bytesWritten), 0),
    [records]
  );
  const p2pActive = records.some(
    (r) =>
      r.resolve?.engine === 'torrent' && (r.status === 'downloading' || r.status === 'resolving' || r.status === 'queued')
  );
  const [freeBytes, setFreeBytes] = useState<number>(NaN);

  useEffect(() => {
    if (!supported) return;
    initDownloads();
    setFreeBytes(availableSpace());
  }, [supported, records.length]);

  const confirmDelete = (r: DownloadRecord) => {
    const finished = r.status === 'completed';
    Alert.alert(
      finished ? 'Delete download?' : 'Cancel download?',
      `${dt(r)} · Episode ${r.episodeNumber}`,
      [
        { text: 'Keep', style: 'cancel' },
        { text: finished ? 'Delete' : 'Cancel download', style: 'destructive', onPress: () => deleteDownload(r.id) },
      ]
    );
  };

  const renderItem = ({ item: r }: { item: DownloadRecord }) => {
    const active = r.status === 'downloading' || r.status === 'resolving' || r.status === 'queued';
    const showBar = r.status !== 'completed' && r.status !== 'failed';
    return (
      <TouchableOpacity
        activeOpacity={r.status === 'completed' ? 0.7 : 1}
        disabled={r.status !== 'completed'}
        onPress={() => startWatching({ malId: r.malId, episodeNumber: r.episodeNumber })}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          padding: SPACING.sm,
          marginBottom: SPACING.sm,
          backgroundColor: hex.surface,
          borderRadius: RADIUS.card,
          borderWidth: 1,
          borderColor: hex.border,
        }}
        accessibilityRole={r.status === 'completed' ? 'button' : undefined}
        accessibilityLabel={`${dt(r)}, episode ${r.episodeNumber}. ${statusText(r)}`}
      >
        <View style={{ width: 48, height: 68, borderRadius: 6, overflow: 'hidden', backgroundColor: hex.elevated }}>
          {r.coverImage ? (
            <ImageWithFallback source={{ uri: r.coverImage }} style={{ width: 48, height: 68 }} resizeMode="cover" />
          ) : null}
        </View>
        <View style={{ flex: 1, minWidth: 0, marginLeft: 12 }}>
          <Text style={{ color: hex.text, fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600' }} numberOfLines={1}>
            {dt(r)}
          </Text>
          <Text style={{ color: hex.textSecondary, fontSize: TYPOGRAPHY.caption.fontSize, marginTop: 2 }} numberOfLines={1}>
            Episode {r.episodeNumber}
            {r.episodeTitle ? ` · ${r.episodeTitle}` : ''}
          </Text>
          <Text
            style={{
              color: r.status === 'failed' ? SEMANTIC.destructive : hex.textTertiary,
              fontSize: TYPOGRAPHY.caption.fontSize,
              marginTop: 4,
            }}
            numberOfLines={2}
          >
            {statusText(r)}
          </Text>
          {showBar && (
            <View style={{ height: 3, backgroundColor: hex.elevated, borderRadius: 2, marginTop: 6, overflow: 'hidden' }}>
              <View
                style={{
                  width: `${Math.min(1, Math.max(0, r.progress)) * 100}%`,
                  height: '100%',
                  backgroundColor: r.status === 'paused' ? hex.textTertiary : ACCENT.primary,
                }}
              />
            </View>
          )}
        </View>
        {r.status === 'completed' && (
          <IconButton
            icon={faPlay}
            color={ACCENT.primary}
            label="Play"
            onPress={() => startWatching({ malId: r.malId, episodeNumber: r.episodeNumber })}
          />
        )}
        {active && <IconButton icon={faPause} color={hex.text} label="Pause download" onPress={() => pauseDownload(r.id)} />}
        {(r.status === 'paused' || r.status === 'failed') && (
          <IconButton
            icon={r.status === 'failed' ? faRotateRight : faCircleDown}
            color={ACCENT.primary}
            label={r.status === 'failed' ? 'Retry download' : 'Resume download'}
            onPress={() => resumeDownload(r.id)}
          />
        )}
        <IconButton
          icon={faTrash}
          color={SEMANTIC.destructive}
          label={r.status === 'completed' ? 'Delete download' : 'Cancel download'}
          onPress={() => confirmDelete(r)}
        />
      </TouchableOpacity>
    );
  };

  const empty = (
    <View style={{ alignItems: 'center', paddingTop: 80, paddingHorizontal: 32 }}>
      <FontAwesomeIcon icon={faCircleDown} size={40} color={ACCENT.primary} />
      <Text
        style={{
          color: hex.text,
          fontSize: TYPOGRAPHY.screenTitle.fontSize,
          fontWeight: '700',
          marginTop: 16,
          textAlign: 'center',
        }}
      >
        {supported ? 'No downloads yet' : 'Downloads need the mobile app'}
      </Text>
      <Text
        style={{
          color: hex.textSecondary,
          fontSize: TYPOGRAPHY.body.fontSize,
          marginTop: 8,
          textAlign: 'center',
          lineHeight: 22,
        }}
      >
        {supported
          ? 'Open an episode’s menu (⋮) and choose Download episode to watch it offline.'
          : 'Offline downloads are available on Android and iOS.'}
      </Text>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: hex.bg }}>
      <View
        style={{
          paddingTop: insets.top + 8,
          paddingBottom: 12,
          paddingHorizontal: SPACING.base,
          flexDirection: 'row',
          alignItems: 'center',
          borderBottomWidth: 1,
          borderBottomColor: hex.border,
          backgroundColor: hex.surface,
        }}
      >
        <TouchableOpacity
          onPress={() => router.back()}
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: hex.elevated,
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 12,
          }}
          hitSlop={8}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <FontAwesomeIcon icon={faChevronLeft} size={18} color={hex.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: TYPOGRAPHY.screenTitle.fontSize, fontWeight: '700', color: hex.text }}>Downloads</Text>
          {supported && (
            <Text style={{ fontSize: TYPOGRAPHY.caption.fontSize, color: hex.textSecondary, marginTop: 2 }}>
              {formatBytes(usedBytes)} used
              {Number.isFinite(freeBytes) && freeBytes > 0 ? ` · ${formatBytes(freeBytes)} free` : ''}
            </Text>
          )}
          {supported && p2pActive && (
            <Text style={{ fontSize: TYPOGRAPHY.caption.fontSize, color: hex.textSecondary, marginTop: 2 }}>
              {P2P_KEEP_OPEN_NOTE}
            </Text>
          )}
        </View>
      </View>
      <FlatList
        data={supported ? records : []}
        keyExtractor={(r) => r.id}
        renderItem={renderItem}
        ListEmptyComponent={empty}
        contentContainerStyle={{ padding: SPACING.base, paddingBottom: insets.bottom + 24 }}
      />
    </View>
  );
}
