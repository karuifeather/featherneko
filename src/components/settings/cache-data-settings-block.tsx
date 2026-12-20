import React from 'react';
import { View } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faTrashAlt } from '@fortawesome/free-solid-svg-icons';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import type { ConfirmDialogState } from '@/hooks/useConfirmDialog';
import { SEMANTIC } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import { clearDiscoveryCachesOnly } from '@/cache';
import {
  clearResponseCaches,
  clearStreamingMappingCaches,
  clearEverything,
  resetSourceState,
} from '@/cache/clearActions';
import { clearDirectCache } from '@/utils/direct/match';
import { clearDirectWatchCache } from '@/utils/direct/race';
import { clearLocalTorrentCache } from '@/utils/localServer';
import { clearResolvedStreamCache } from '@/utils/streamCache';
import { clearTorrentSearchCache } from '@/utils/torrent/search';

export interface CacheDataSettingsBlockProps {
  /** Opens the screen's confirm dialog. */
  showConfirm: (dialog: ConfirmDialogState) => void;
  /** Live "N cached entries in M groups" summary, or null while unknown. */
  cacheSummary: string | null;
  /** Re-read the live cache summary after a clear. */
  refreshCacheSummary: () => void;
}

/** Settings → Cache & Data: clear API / discovery / streaming caches, reset source health, clear all. */
export function CacheDataSettingsBlock({ showConfirm, cacheSummary, refreshCacheSummary }: CacheDataSettingsBlockProps) {
  const { hex } = useThemeColors();

  const handleClearApiCache = () => {
    showConfirm({
      title: 'Clear API cache',
      message: 'Clear cached anime data, home feed, episodes and forum responses? Stream and ID mappings are kept.',
      confirmLabel: 'Clear',
      destructive: true,
      onConfirm: async () => {
        await clearResponseCaches();
        refreshCacheSummary();
        showConfirm({
          title: 'Done',
          message: 'API cache cleared.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  const handleClearDiscoveryCache = () => {
    showConfirm({
      title: 'Clear discovery cache',
      message: 'Clear home feed and trending/season data? Other caches are kept.',
      confirmLabel: 'Clear',
      onConfirm: async () => {
        await clearDiscoveryCachesOnly();
        showConfirm({
          title: 'Done',
          message: 'Discovery cache cleared.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  const handleClearStreamingCache = () => {
    showConfirm({
      title: 'Clear streaming cache',
      message: 'Clear cached stream links, torrent results, and direct provider mappings?',
      confirmLabel: 'Clear',
      onConfirm: async () => {
        await clearStreamingMappingCaches();
        clearResolvedStreamCache();
        clearTorrentSearchCache();
        clearDirectWatchCache();
        clearDirectCache();
        await clearLocalTorrentCache();
        showConfirm({
          title: 'Done',
          message: 'Streaming cache cleared.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  const handleClearEverything = () => {
    showConfirm({
      title: 'Clear all cached data',
      message: 'Clear every cache (responses, streaming, ID mappings, saved stream picks) and reset source health? Watch history and watchlist are kept.',
      confirmLabel: 'Clear all',
      destructive: true,
      onConfirm: async () => {
        await clearEverything();
        await resetSourceState();
        clearResolvedStreamCache();
        clearTorrentSearchCache();
        clearDirectWatchCache();
        clearDirectCache();
        await clearLocalTorrentCache();
        refreshCacheSummary();
        showConfirm({
          title: 'Done',
          message: 'All caches cleared.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  const handleResetSourceHealth = () => {
    showConfirm({
      title: 'Reset source health',
      message: 'Close tripped circuit breakers and clear request budgets for all data sources? Cached data is kept.',
      confirmLabel: 'Reset',
      onConfirm: async () => {
        await resetSourceState();
        showConfirm({
          title: 'Done',
          message: 'Source health reset.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
      <View style={{ borderBottomWidth: 1, borderBottomColor: hex.border }}>
        <SettingsRow
          icon={<FontAwesomeIcon icon={faTrashAlt} color={hex.textTertiary} size={18} />}
          title="Clear API cache"
          subtitle={cacheSummary ? `Anime data and responses. ${cacheSummary}.` : 'Anime data and responses. Keeps mappings, watch history and watchlist.'}
          onPress={handleClearApiCache}
          accessibilityLabel="Clear API cache"
        />
      </View>
      <View style={{ borderBottomWidth: 1, borderBottomColor: hex.border }}>
        <SettingsRow
          icon={<FontAwesomeIcon icon={faTrashAlt} color={hex.textTertiary} size={18} />}
          title="Clear discovery cache"
          subtitle="Home feed and trending data only."
          onPress={handleClearDiscoveryCache}
          accessibilityLabel="Clear discovery cache"
        />
      </View>
      <View style={{ borderBottomWidth: 1, borderBottomColor: hex.border }}>
        <SettingsRow
          icon={<FontAwesomeIcon icon={faTrashAlt} color={hex.textTertiary} size={18} />}
          title="Clear streaming cache"
          subtitle="Stream links, P2P torrent cache, and provider/ID mappings."
          onPress={handleClearStreamingCache}
          accessibilityLabel="Clear streaming cache"
        />
      </View>
      <View style={{ borderBottomWidth: 1, borderBottomColor: hex.border }}>
        <SettingsRow
          icon={<FontAwesomeIcon icon={faTrashAlt} color={hex.textTertiary} size={18} />}
          title="Reset source health"
          subtitle="Close tripped circuit breakers and clear request budgets."
          onPress={handleResetSourceHealth}
          accessibilityLabel="Reset source health"
        />
      </View>
      <SettingsRow
        icon={<FontAwesomeIcon icon={faTrashAlt} color={SEMANTIC.destructive} size={18} />}
        title="Clear all cached data"
        subtitle="Everything above plus saved stream picks. Keeps watch history and watchlist."
        onPress={handleClearEverything}
        accessibilityLabel="Clear all cached data"
      />
    </View>
  );
}
