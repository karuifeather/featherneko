import React from 'react';
import { View } from 'react-native';
import { useDispatch } from 'react-redux';
import { useRouter } from 'expo-router';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import {
  faTrashAlt,
  faFloppyDisk,
  faCircleDown,
  faArrowsRotate,
  faChartColumn,
} from '@fortawesome/free-solid-svg-icons';
import { clearAllHistory } from '@/state/watchHistorySlice';
import { clearContinueWatching } from '@/state/continueWatchingSlice';
import { isDownloadsSupported } from '@/downloads/downloadManager';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import type { ConfirmDialogState } from '@/hooks/useConfirmDialog';
import { ACCENT } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';

export interface HistorySettingsBlockProps {
  /** Opens the screen's confirm dialog. */
  showConfirm: (dialog: ConfirmDialogState) => void;
}

/** Settings → History: your stats, clear watch history, downloads, backup & restore, accounts & sync. */
export function HistorySettingsBlock({ showConfirm }: HistorySettingsBlockProps) {
  const dispatch = useDispatch();
  const router = useRouter();
  const { hex } = useThemeColors();

  const handleClearHistory = () => {
    showConfirm({
      title: 'Clear watch history',
      message: 'Clear watch history and continue watching? Your watchlist will be kept.',
      confirmLabel: 'Clear',
      destructive: true,
      onConfirm: () => {
        dispatch(clearAllHistory());
        dispatch(clearContinueWatching());
        showConfirm({
          title: 'Done',
          message: 'Watch history cleared.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
      <SettingsRow
        icon={<FontAwesomeIcon icon={faChartColumn} color={ACCENT.primary} size={18} />}
        title="Your stats"
        subtitle="Watch time, streaks, top genres and your year recap"
        onPress={() => router.push('/(root)/stats')}
        accessibilityLabel="Your stats"
      />
      <SettingsRow
        icon={<FontAwesomeIcon icon={faTrashAlt} color={hex.textTertiary} size={18} />}
        title="Clear watch history & continue watching"
        subtitle="Does not remove your watchlist or API cache."
        onPress={handleClearHistory}
        accessibilityLabel="Clear watch history"
      />
      {isDownloadsSupported() && (
        <SettingsRow
          icon={<FontAwesomeIcon icon={faCircleDown} color={ACCENT.primary} size={18} />}
          title="Downloads"
          subtitle="Episodes saved for offline viewing"
          onPress={() => router.push('/(root)/downloads')}
          accessibilityLabel="Downloads"
        />
      )}
      <SettingsRow
        icon={<FontAwesomeIcon icon={faFloppyDisk} color={ACCENT.primary} size={18} />}
        title="Backup & restore"
        subtitle="Export or import your watchlist, history and settings"
        onPress={() => router.push('/(root)/backup-restore')}
        accessibilityLabel="Backup and restore"
      />
      <SettingsRow
        icon={<FontAwesomeIcon icon={faArrowsRotate} color={ACCENT.primary} size={18} />}
        title="Accounts & sync"
        subtitle="Sync your watchlist and progress with AniList or MyAnimeList"
        onPress={() => router.push('/(root)/accounts-sync')}
        accessibilityLabel="Accounts and sync"
      />
    </View>
  );
}
