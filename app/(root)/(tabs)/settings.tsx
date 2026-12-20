import { useTitleLanguage } from '@/hooks/useDisplayTitle';
import React, { useState } from 'react';
import {
  ScrollView,
  Text,
  View,
  TouchableOpacity,
  Modal,
  Pressable,
  Switch,
  Alert,
} from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { useRouter } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import Constants from 'expo-constants';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import {
  faMoon,
  faSun,
  faTrashAlt,
  faInfoCircle,
  faChartLine,
  faChevronRight,
  faMobile,
  faServer,
  faSliders,
  faFloppyDisk,
  faCircleDown,
  faChevronDown,
  faArrowsRotate,
  faChartColumn,
} from '@fortawesome/free-solid-svg-icons';
import { RootState } from '@/state/store';
import {
  setTheme,
  setPlaybackPref,
  setNewEpisodeAlerts,
  setAlarmStyleAlerts,
  setMatureContent,
  setTitleLanguage,
  setVaultEnabled,
  setCrashReportsEnabled,
  selectPlaybackPrefs,
  selectAutoDownloadPrefs,
  setAutoDownloadPrefs,
  type ThemeMode,
} from '@/state/settingsSlice';
import { AUTO_DOWNLOAD_MAX_OPTIONS, type AutoDownloadScope } from '@/downloads/autoDownload';
import { isDownloadsSupported } from '@/downloads/downloadManager';
import { areRemindersAvailable, requestReminderPermission, REMINDERS_UNAVAILABLE_MESSAGE } from '@/utils/reminders';
import { getDebridToken } from '@/utils/streamingEnv';
import { StreamingModeSettingsBlock } from '@/components/settings/streaming-mode-settings-block';
import { DebridSettingsBlock } from '@/components/settings/real-debrid-settings-block';
import { TorrentSettingsBlock } from '@/components/settings/torrent-settings-block';
import { DirectSettingsBlock } from '@/components/settings/direct-settings-block';
import { AppUpdateSettingsBlock } from '@/components/settings/app-update-settings-block';
import { isInAppUpdateSupported } from '@/updates/appUpdate';
import { clearDirectCache } from '@/utils/direct/match';
import { clearDirectWatchCache } from '@/utils/direct/race';
import { clearLocalTorrentCache } from '@/utils/localServer';
import { clearResolvedStreamCache } from '@/utils/streamCache';
import { clearTorrentSearchCache } from '@/utils/torrent/search';
import { clearAllHistory } from '@/state/watchHistorySlice';
import { resetTaste } from '@/state/tasteSlice';
import { clearContinueWatching } from '@/state/continueWatchingSlice';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import { OverlayHeader } from '@/components/overlay-header';
import { SettingsRow } from '@/components/ui/settings-row';
import { ACCENT, SEMANTIC } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import { clearDiscoveryCachesOnly } from '@/cache';
import { VAULT_LABEL, VAULT_SETTINGS_SUBTITLE, VAULT_AGE_CONFIRM, VAULT_DISABLE_CONFIRM } from '@/vault/label';
import { disableVault } from '@/vault/actions';
import { isCrashReportingAvailable } from '@/crash';
import type { AppDispatch } from '@/state/store';
import {
  clearResponseCaches,
  clearStreamingMappingCaches,
  clearEverything,
  resetSourceState,
} from '@/cache/clearActions';
import { readLiveCacheState } from '@/cache/metrics/liveState';
import { getCacheMetricsSnapshot } from '@/cache/metrics';
import { buildCacheInsightsViewModel } from '@/cache/metrics';
type ConfirmDialogState = {
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
  infoOnly?: boolean;
  onConfirm?: () => Promise<void> | void;
};
export default function SettingsScreen() {
  const dispatch = useDispatch();
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const router = useRouter();
  const theme = useSelector((state: RootState) => state.settings?.theme ?? 'dark');
  const streamingMode = useSelector(
    (state: RootState) => state.settings?.streamingMode ?? 'auto'
  );
  const debridProvider = useSelector(
    (state: RootState) => state.settings?.debridProvider ?? 'realdebrid'
  );
  const debridTokens = useSelector((state: RootState) => state.settings?.debridTokens);
  const realDebridApiToken = useSelector(
    (state: RootState) => state.settings?.realDebridApiToken ?? ''
  );
  const effectiveDebridToken = getDebridToken(
    debridProvider,
    debridTokens,
    realDebridApiToken
  );
  const playback = useSelector(selectPlaybackPrefs);
  const autoDownload = useSelector(selectAutoDownloadPrefs);
  const matureContent = useSelector((state: RootState) => state.settings?.matureContent ?? false);
  const titleLanguage = useTitleLanguage();
  const vaultEnabled = useSelector((state: RootState) => state.settings?.vaultEnabled ?? false);
  const crashReportsEnabled = useSelector((state: RootState) => state.settings?.crashReportsEnabled ?? false);
  const crashReportsAvailable = isCrashReportingAvailable();
  const newEpisodeAlerts = useSelector((state: RootState) => state.settings?.newEpisodeAlerts ?? false);
  const alarmStyleAlerts = useSelector((state: RootState) => state.settings?.alarmStyleAlerts ?? false);
  const { bg, surface, elevated, text, textSecondary, textOnPrimary } = useThemeColors();
  const { overlayHeaderHeight, tabBarHeight } = useEdgeToEdgeInsets();
  const [cachePreview, setCachePreview] = useState<string | null>(null);
  const [cacheSummary, setCacheSummary] = useState<string | null>(null);

  const refreshCachePreview = () => {
    try {
      const snap = getCacheMetricsSnapshot();
      const vm = buildCacheInsightsViewModel(snap, 'lifetime');
      if (vm.hasData) {
        const rate = (vm.cacheHitRate * 100).toFixed(0);
        const avoided = vm.requestsAvoidedTotal >= 1000
          ? `${(vm.requestsAvoidedTotal / 1000).toFixed(1)}k`
          : String(vm.requestsAvoidedTotal);
        setCachePreview(`${rate}% hit · ${avoided} avoided`);
      } else {
        setCachePreview(null);
      }
    } catch {
      setCachePreview(null);
    }
  };

  const refreshCacheSummary = () => {
    readLiveCacheState()
      .then(({ namespaces }) => {
        const total = namespaces.reduce((a, n) => a + n.entries, 0);
        setCacheSummary(`${total} cached ${total === 1 ? 'entry' : 'entries'} in ${namespaces.length} groups`);
      })
      .catch(() => setCacheSummary(null));
  };

  useFocusEffect(
    React.useCallback(() => {
      refreshCachePreview();
      refreshCacheSummary();
    }, [])
  );

  const handleClearApiCache = () => {
    setConfirmDialog({
      title: 'Clear API cache',
      message: 'Clear cached anime data, home feed, episodes and forum responses? Stream and ID mappings are kept.',
      confirmLabel: 'Clear',
      destructive: true,
      onConfirm: async () => {
        await clearResponseCaches();
        refreshCacheSummary();
        setConfirmDialog({
          title: 'Done',
          message: 'API cache cleared.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  const handleClearDiscoveryCache = () => {
    setConfirmDialog({
      title: 'Clear discovery cache',
      message: 'Clear home feed and trending/season data? Other caches are kept.',
      confirmLabel: 'Clear',
      onConfirm: async () => {
        await clearDiscoveryCachesOnly();
        setConfirmDialog({
          title: 'Done',
          message: 'Discovery cache cleared.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  const handleClearStreamingCache = () => {
    setConfirmDialog({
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
        setConfirmDialog({
          title: 'Done',
          message: 'Streaming cache cleared.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  const handleClearEverything = () => {
    setConfirmDialog({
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
        setConfirmDialog({
          title: 'Done',
          message: 'All caches cleared.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  const handleResetSourceHealth = () => {
    setConfirmDialog({
      title: 'Reset source health',
      message: 'Close tripped circuit breakers and clear request budgets for all data sources? Cached data is kept.',
      confirmLabel: 'Reset',
      onConfirm: async () => {
        await resetSourceState();
        setConfirmDialog({
          title: 'Done',
          message: 'Source health reset.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  const handleClearCache = () => {
    setConfirmDialog({
      title: 'Clear watch history',
      message: 'Clear watch history and continue watching? Your watchlist will be kept.',
      confirmLabel: 'Clear',
      destructive: true,
      onConfirm: () => {
        dispatch(clearAllHistory());
        dispatch(clearContinueWatching());
        setConfirmDialog({
          title: 'Done',
          message: 'Watch history cleared.',
          confirmLabel: 'OK',
          infoOnly: true,
        });
      },
    });
  };

  const { hex } = useThemeColors();

  const handleToggleAlerts = async (value: boolean) => {
    if (!value) {
      dispatch(setNewEpisodeAlerts(false));
      return;
    }
    if (!areRemindersAvailable()) {
      Alert.alert('Not available yet', REMINDERS_UNAVAILABLE_MESSAGE);
      return;
    }
    const granted = await requestReminderPermission();
    if (!granted) {
      Alert.alert('Permission needed', 'Enable notifications for FeatherNeko in system settings.');
      return;
    }
    dispatch(setNewEpisodeAlerts(true));
  };

  const handleToggleVault = (value: boolean) => {
    if (value) {
      Alert.alert(VAULT_AGE_CONFIRM.title, VAULT_AGE_CONFIRM.message, [
        { text: VAULT_AGE_CONFIRM.cancel, style: 'cancel' },
        { text: VAULT_AGE_CONFIRM.confirm, onPress: () => dispatch(setVaultEnabled(true)) },
      ]);
      return;
    }
    Alert.alert(VAULT_DISABLE_CONFIRM.title, VAULT_DISABLE_CONFIRM.message, [
      { text: VAULT_DISABLE_CONFIRM.cancel, style: 'cancel' },
      {
        text: VAULT_DISABLE_CONFIRM.confirm,
        style: 'destructive',
        onPress: () => void disableVault(dispatch as AppDispatch),
      },
    ]);
  };

  const switchRow = (
    title: string,
    subtitle: string,
    value: boolean,
    onChange: (v: boolean) => void,
    last?: boolean
  ) => (
    <View style={last ? undefined : { borderBottomWidth: 1, borderBottomColor: hex.border }}>
      <SettingsRow
        title={title}
        subtitle={subtitle}
        rightElement={
          <Switch
            value={value}
            onValueChange={onChange}
            trackColor={{ false: hex.elevated, true: ACCENT.primary }}
            accessibilityLabel={title}
          />
        }
      />
    </View>
  );

  const chipRow = <T extends string | number>(
    title: string,
    subtitle: string | null,
    options: readonly { id: T; label: string }[],
    value: T,
    onChange: (v: T) => void,
    last?: boolean
  ) => (
    <View style={{ paddingVertical: 12, ...(last ? {} : { borderBottomWidth: 1, borderBottomColor: hex.border }) }}>
      <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text }}>{title}</Text>
      {subtitle ? <Text style={{ fontSize: 12, color: hex.textSecondary, marginTop: 2 }}>{subtitle}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        {options.map((o) => {
          const active = o.id === value;
          return (
            <TouchableOpacity
              key={String(o.id)}
              onPress={() => onChange(o.id)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${title}: ${o.label}`}
              style={{
                flex: 1,
                paddingVertical: 10,
                borderRadius: RADIUS.button,
                alignItems: 'center',
                backgroundColor: active ? ACCENT.primary : hex.elevated,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '600', color: active ? ACCENT.primaryForeground : hex.textSecondary }}>
                {o.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  const SectionHeader = ({ label, first }: { label: string; first?: boolean }) => (
    <Text
      style={{
        fontSize: TYPOGRAPHY.caption.fontSize,
        fontWeight: '600',
        color: hex.textTertiary,
        textTransform: 'uppercase',
        letterSpacing: 0.8,
        marginBottom: 10,
        marginTop: first ? 0 : 20,
      }}
    >
      {label}
    </Text>
  );

  return (
    <View className={`flex-1 ${bg}`}>
      <ScrollView
        className={`flex-1 ${bg}`}
        contentContainerStyle={{
          padding: 20,
          paddingTop: overlayHeaderHeight + 20,
          paddingBottom: tabBarHeight + 40,
        }}
      >
      <SectionHeader label="Playback" first />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
        {switchRow('Autoplay next episode', 'Continue to the next episode automatically', playback.autoplayNext, (v) =>
          dispatch(setPlaybackPref({ key: 'autoplayNext', value: v }))
        )}
        {switchRow('Auto-skip intro/outro', 'Skips openings and endings when available', playback.autoSkipIntro, (v) =>
          dispatch(setPlaybackPref({ key: 'autoSkipIntro', value: v }))
        )}
        {switchRow(
          'Skip filler episodes',
          'Next episode and autoplay jump past filler on long series (data from animefillerlist.com)',
          playback.skipFiller,
          (v) => dispatch(setPlaybackPref({ key: 'skipFiller', value: v }))
        )}
        <View style={{ paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: hex.border }}>
          <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text }}>
            Default playback speed
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            {[0.75, 1, 1.25, 1.5, 2].map((sp) => {
              const active = playback.defaultSpeed === sp;
              return (
                <TouchableOpacity
                  key={sp}
                  onPress={() => dispatch(setPlaybackPref({ key: 'defaultSpeed', value: sp }))}
                  accessibilityRole="button"
                  accessibilityLabel={`Default speed ${sp}x`}
                  style={{
                    flex: 1,
                    paddingVertical: 10,
                    borderRadius: RADIUS.button,
                    alignItems: 'center',
                    backgroundColor: active ? ACCENT.primary : hex.elevated,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '600', color: active ? ACCENT.primaryForeground : hex.textSecondary }}>
                    {sp}x
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
        {switchRow('Subtitles on by default', 'Turn captions on when a subtitle track exists', playback.subtitlesDefault, (v) =>
          dispatch(setPlaybackPref({ key: 'subtitlesDefault', value: v }))
        )}
        {switchRow('Data saver', 'Prefer lower quality to use less data', playback.dataSaver, (v) =>
          dispatch(setPlaybackPref({ key: 'dataSaver', value: v })), true
        )}
      </View>

      <SectionHeader label="Appearance" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
          <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text }}>Title language</Text>
          <Text style={{ fontSize: 12, color: hex.textSecondary, marginTop: 2 }}>
            How anime titles are shown everywhere. Falls back to the other language when missing.
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            {([['english', 'English'], ['romaji', 'Romaji (Japanese)']] as const).map(([id, label]) => {
              const active = titleLanguage === id;
              return (
                <TouchableOpacity
                  key={id}
                  onPress={() => dispatch(setTitleLanguage(id))}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`Title language: ${label}`}
                  style={{
                    flex: 1,
                    paddingVertical: 10,
                    borderRadius: RADIUS.button,
                    alignItems: 'center',
                    backgroundColor: active ? ACCENT.primary : hex.elevated,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '600', color: active ? ACCENT.primaryForeground : hex.textSecondary }}>
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
        <View className="flex-row gap-2" style={{ padding: 16 }}>
          {(['dark', 'light', 'system'] as ThemeMode[]).map((t) => (
            <TouchableOpacity
              key={t}
              onPress={() => dispatch(setTheme(t))}
              style={{
                flex: 1,
                paddingVertical: 12,
                borderRadius: RADIUS.button,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: theme === t ? ACCENT.primary : hex.elevated,
              }}
              accessibilityLabel={`Theme: ${t}`}
              accessibilityRole="button"
            >
              {t === 'dark' && <FontAwesomeIcon icon={faMoon} color={theme === t ? ACCENT.primaryForeground : hex.textTertiary} size={16} />}
              {t === 'light' && <FontAwesomeIcon icon={faSun} color={theme === t ? ACCENT.primaryForeground : hex.textTertiary} size={16} />}
              {t === 'system' && <FontAwesomeIcon icon={faMobile} color={theme === t ? ACCENT.primaryForeground : hex.textTertiary} size={16} />}
              <Text
                style={{
                  marginLeft: 8,
                  fontSize: 14,
                  fontWeight: '600',
                  color: theme === t ? ACCENT.primaryForeground : hex.textSecondary,
                }}
              >
                {t.charAt(0).toUpperCase() + t.slice(1)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <SectionHeader label="Notifications" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
        {switchRow('New episode alerts', "Get notified when episodes of anime you're watching or plan to watch air", newEpisodeAlerts, handleToggleAlerts)}
        {switchRow('Alarm-style alerts', 'Loud alert with sound and vibration, shown on the lock screen (Android). Applies to episode alerts and calendar reminders.', alarmStyleAlerts, (v) => dispatch(setAlarmStyleAlerts(v)), true)}
      </View>

      <SectionHeader label="Discover" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
        {switchRow('Mature content (NSFW)', 'Show the Ecchi genre in Search and allow Ecchi titles in Discover. Hide individual titles from your watchlist for privacy.', matureContent, (v) => dispatch(setMatureContent(v)))}
        <SettingsRow
          title="Your taste profile"
          subtitle="See the genres and themes Discover recommends from, and edit your picks."
          onPress={() => router.push('/discover-taste')}
        />
        <SettingsRow
          title="Reset Discover taste"
          subtitle="Forget what Discover has learned. Your watchlist and history are kept."
          destructive
          onPress={() =>
            Alert.alert('Reset Discover taste?', 'Genre picks, likes and not-interested choices will be cleared.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Reset', style: 'destructive', onPress: () => dispatch(resetTaste()) },
            ])
          }
        />
      </View>

      <SectionHeader label={VAULT_LABEL} />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
        {switchRow(VAULT_LABEL, VAULT_SETTINGS_SUBTITLE, vaultEnabled, handleToggleVault, !vaultEnabled)}
        {vaultEnabled ? (
          <SettingsRow title={`Open ${VAULT_LABEL}`} onPress={() => router.push('/(root)/vault')} />
        ) : null}
      </View>

      <SectionHeader label="Privacy" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
        {crashReportsAvailable
          ? switchRow(
              'Send crash reports',
              'Share anonymous crash details (no account, tokens or vault data) to help fix bugs.',
              crashReportsEnabled,
              (v) => dispatch(setCrashReportsEnabled(v)),
              true
            )
          : <SettingsRow title="Send crash reports" subtitle="Not available in this build." />}
      </View>

      <SectionHeader label="Cache & Data" />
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

      <SectionHeader label="History" />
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
          onPress={handleClearCache}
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

      {isDownloadsSupported() && (
        <>
          <SectionHeader label="Auto-download" />
          <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
            {switchRow(
              'Auto-download next episode',
              'When you finish an episode, download the next one (if it has aired) for offline viewing. Not with in-app P2P streaming.',
              autoDownload.enabled,
              (v) => dispatch(setAutoDownloadPrefs({ enabled: v })),
              !autoDownload.enabled
            )}
            {autoDownload.enabled ? (
              <>
                {switchRow('Wi-Fi only', 'Never start auto-downloads on mobile data', autoDownload.wifiOnly, (v) =>
                  dispatch(setAutoDownloadPrefs({ wifiOnly: v }))
                )}
                {chipRow(
                  'Max queued auto-downloads',
                  null,
                  AUTO_DOWNLOAD_MAX_OPTIONS.map((n) => ({ id: n, label: String(n) })),
                  autoDownload.maxQueued,
                  (n) => dispatch(setAutoDownloadPrefs({ maxQueued: n }))
                )}
                {chipRow<AutoDownloadScope>(
                  'Shows',
                  autoDownload.scope === 'selected'
                    ? 'Turn it on per show from the episode menu (long-press an episode).'
                    : "Shows marked Watching or in Continue watching.",
                  [
                    { id: 'watching', label: "All I'm watching" },
                    { id: 'selected', label: 'Selected shows' },
                  ],
                  autoDownload.scope,
                  (v) => dispatch(setAutoDownloadPrefs({ scope: v }))
                )}
                {switchRow(
                  'Delete watched auto-downloads',
                  'Remove episodes that were auto-downloaded once you have watched them',
                  autoDownload.deleteWatched,
                  (v) => dispatch(setAutoDownloadPrefs({ deleteWatched: v })),
                  true
                )}
              </>
            ) : null}
          </View>
        </>
      )}

      <SectionHeader label="Advanced" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
        <SettingsRow
          icon={<FontAwesomeIcon icon={faSliders} color={ACCENT.primary} size={18} />}
          title="Streaming & sources"
          subtitle="Engine, Debrid, torrents, direct providers"
          onPress={() => setAdvancedOpen((v) => !v)}
          rightElement={
            <FontAwesomeIcon icon={advancedOpen ? faChevronDown : faChevronRight} size={12} color={hex.textTertiary} />
          }
          accessibilityLabel={`Streaming and sources, ${advancedOpen ? 'expanded' : 'collapsed'}`}
        />
      </View>
      {advancedOpen ? (
        <View>
      <SectionHeader label="Streaming engine" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
        <StreamingModeSettingsBlock />
      </View>

      <SectionHeader label="Debrid & Torrents" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
        {streamingMode === 'debrid' && !effectiveDebridToken ? (
          <View style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: hex.border }}>
            <Text
              style={{
                fontSize: TYPOGRAPHY.caption.fontSize,
                color: SEMANTIC.warning,
                lineHeight: 18,
              }}
            >
              Add an API key for your selected Debrid service below, or switch Streaming Engine to Auto / Torrent (P2P) / Direct.
            </Text>
          </View>
        ) : null}
        <DebridSettingsBlock />
        <TorrentSettingsBlock />
      </View>

      <SectionHeader label="Direct Streaming Providers" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
        <DirectSettingsBlock />
      </View>

        </View>
      ) : null}
      <View style={{ height: 12 }} />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
        <SettingsRow
          icon={<FontAwesomeIcon icon={faServer} color={ACCENT.primary} size={18} />}
          title="Advanced"
          subtitle="Server, cache insights"
          onPress={() => router.push('/(root)/advanced-settings')}
          rightElement={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {cachePreview ? <Text style={{ fontSize: 12, color: hex.textSecondary, fontWeight: '500' }}>{cachePreview}</Text> : null}
              <FontAwesomeIcon icon={faChevronRight} size={12} color={hex.textTertiary} />
            </View>
          }
          accessibilityLabel="Open advanced settings"
        />
      </View>


      {isInAppUpdateSupported() ? (
        <>
          <SectionHeader label="App updates" />
          <AppUpdateSettingsBlock />
        </>
      ) : null}

      <SectionHeader label="About" />
      <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, padding: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
          <FontAwesomeIcon icon={faInfoCircle} color={ACCENT.primary} size={18} style={{ marginTop: 1 }} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text }}>
              FeatherNeko
            </Text>
            <Text style={{ fontSize: 13, color: hex.textSecondary, marginTop: 6, lineHeight: 19 }}>
              Discover anime, track your watchlist, and stream episodes. Data from AniList, MyAnimeList, and Kitsu.
            </Text>
            {Constants.expoConfig?.version ? (
              <Text style={{ fontSize: 11, color: hex.textTertiary, marginTop: 10 }}>
                Version {Constants.expoConfig.version}
              </Text>
            ) : null}
            <Text style={{ fontSize: 11, color: hex.textTertiary, marginTop: 4 }}>
              Created by karuifeather.com
            </Text>
          </View>
        </View>
      </View>

      </ScrollView>
      <OverlayHeader />
      <Modal
        visible={confirmDialog !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!confirmBusy) setConfirmDialog(null);
        }}
      >
        <Pressable
          onPress={() => {
            if (!confirmBusy) setConfirmDialog(null);
          }}
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.65)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 24,
          }}
        >
          <Pressable
            onPress={() => {}}
            style={{
              width: '100%',
              maxWidth: 360,
              backgroundColor: hex.surface,
              borderRadius: RADIUS.card,
              borderWidth: 1,
              borderColor: hex.border,
              padding: 20,
            }}
          >
            <Text style={{ fontSize: 17, fontWeight: '700', color: hex.text }}>
              {confirmDialog?.title}
            </Text>
            <Text
              style={{
                fontSize: 14,
                color: hex.textSecondary,
                marginTop: 8,
                lineHeight: 20,
              }}
            >
              {confirmDialog?.message}
            </Text>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'flex-end',
                gap: 10,
                marginTop: 20,
              }}
            >
              {!confirmDialog?.infoOnly && (
                <TouchableOpacity
                  onPress={() => setConfirmDialog(null)}
                  disabled={confirmBusy}
                  style={{
                    paddingHorizontal: 16,
                    paddingVertical: 10,
                    borderRadius: RADIUS.button,
                    backgroundColor: hex.elevated,
                  }}
                >
                  <Text style={{ color: hex.textSecondary, fontWeight: '600', fontSize: 14 }}>
                    Cancel
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                disabled={confirmBusy}
                onPress={async () => {
                  const action = confirmDialog?.onConfirm;
                  if (!action) {
                    setConfirmDialog(null);
                    return;
                  }
                  setConfirmBusy(true);
                  try {
                    const beforeTitle = confirmDialog?.title;
                    await action();
                    setConfirmDialog((curr) =>
                      curr?.title === beforeTitle ? null : curr
                    );
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                style={{
                  paddingHorizontal: 18,
                  paddingVertical: 10,
                  borderRadius: RADIUS.button,
                  backgroundColor: confirmDialog?.destructive
                    ? SEMANTIC.destructive
                    : ACCENT.primary,
                }}
              >
                <Text style={{ color: '#fff', fontWeight: '600', fontSize: 14 }}>
                  {confirmDialog?.confirmLabel ?? 'OK'}
                </Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
