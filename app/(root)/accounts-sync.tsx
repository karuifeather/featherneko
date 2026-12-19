import React, { useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import type { RootState } from '@/state/store';
import type { ProviderSyncState } from '@/state/syncSlice';
import { clientIdFor, PROVIDER_LABEL } from '@/sync/config';
import { connectProvider, disconnectProvider, runSync } from '@/sync/engine';
import { redirectUriFor } from '@/sync/auth';
import { SYNC_PROVIDERS, type SyncProviderId } from '@/sync/types';

const DESCRIPTION: Record<SyncProviderId, string> = {
  anilist: 'Two-way sync of your watchlist status and episode progress with your AniList anime list.',
  mal: 'Two-way sync of your watchlist status and episode progress with your MyAnimeList anime list.',
};

function formatWhen(ts?: number): string {
  if (!ts) return 'Never';
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  return new Date(ts).toLocaleString();
}

export default function AccountsSyncScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { bg, hex } = useThemeColors();
  const providers = useSelector((s: RootState) => s.sync?.providers);
  const [busy, setBusy] = useState<SyncProviderId | null>(null);

  const handleConnect = async (p: SyncProviderId) => {
    setBusy(p);
    try {
      const r = await connectProvider(p);
      if (!r.ok && !r.cancelled) Alert.alert(`Could not connect ${PROVIDER_LABEL[p]}`, r.error ?? 'Unknown error');
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = (p: SyncProviderId) => {
    Alert.alert(
      `Disconnect ${PROVIDER_LABEL[p]}?`,
      'Your local watchlist stays on this device. Pending changes that have not been sent yet are discarded.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: () => void disconnectProvider(p),
        },
      ]
    );
  };

  const header = (label: string) => (
    <Text
      style={{
        fontSize: TYPOGRAPHY.caption.fontSize,
        fontWeight: '600',
        color: hex.textTertiary,
        textTransform: 'uppercase',
        letterSpacing: 0.8,
        marginBottom: 10,
        marginTop: 20,
      }}
    >
      {label}
    </Text>
  );

  const button = (label: string, onPress: () => void, primary = false, disabled = false) => (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{
        flex: 1,
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: RADIUS.card,
        backgroundColor: primary ? ACCENT.primary : hex.bg,
        opacity: disabled ? 0.5 : 1,
        alignItems: 'center',
      }}
    >
      <Text style={{ color: primary ? '#fff' : hex.text, fontWeight: '600' }}>{label}</Text>
    </TouchableOpacity>
  );

  const renderProvider = (p: SyncProviderId) => {
    const ps: ProviderSyncState | undefined = providers?.[p];
    const configured = !!clientIdFor(p);
    const pending = Object.keys(ps?.queue ?? {}).length;
    const syncing = !!ps?.syncing;
    return (
      <View key={p}>
        {header(PROVIDER_LABEL[p])}
        <View
          style={{
            backgroundColor: hex.surface,
            borderRadius: RADIUS.card,
            padding: 14,
          }}
        >
          {ps?.connected ? (
            <>
              <Text style={{ color: hex.text, fontWeight: '600', fontSize: 16 }}>
                Connected as {ps.user?.name ?? 'unknown'}
              </Text>
              <Text style={{ color: hex.textSecondary, marginTop: 4 }}>Last sync: {formatWhen(ps.lastSyncAt)}</Text>
              {pending ? (
                <Text style={{ color: hex.textSecondary, marginTop: 2 }}>
                  {pending} change{pending === 1 ? '' : 's'} waiting to send
                </Text>
              ) : null}
              {ps.skipped ? (
                <Text
                  style={{
                    color: hex.textTertiary,
                    fontSize: 12,
                    marginTop: 2,
                  }}
                >
                  {ps.skipped} remote entr
                  {ps.skipped === 1 ? 'y has' : 'ies have'} no MyAnimeList id and {ps.skipped === 1 ? 'was' : 'were'}{' '}
                  skipped.
                </Text>
              ) : null}
              {ps.lastError ? (
                <Text style={{ color: '#ef4444', marginTop: 6 }} accessibilityLiveRegion="polite">
                  {ps.lastError}
                </Text>
              ) : null}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                {ps.needsReauth
                  ? button('Reconnect', () => void handleConnect(p), true, busy === p)
                  : button(syncing ? 'Syncing…' : 'Sync now', () => void runSync(p), true, syncing)}
                {button('Disconnect', () => handleDisconnect(p))}
              </View>
              {syncing ? <ActivityIndicator style={{ marginTop: 8 }} color={ACCENT.primary} /> : null}
            </>
          ) : (
            <>
              <Text style={{ color: hex.textSecondary, marginBottom: 12 }}>{DESCRIPTION[p]}</Text>
              {configured ? (
                <View style={{ flexDirection: 'row' }}>
                  {button(
                    busy === p ? 'Connecting…' : `Connect ${PROVIDER_LABEL[p]}`,
                    () => void handleConnect(p),
                    true,
                    busy !== null
                  )}
                </View>
              ) : (
                <Text style={{ color: hex.textTertiary, fontSize: 12 }}>
                  Not available in this build: set{' '}
                  {p === 'anilist' ? 'EXPO_PUBLIC_ANILIST_CLIENT_ID' : 'EXPO_PUBLIC_MAL_CLIENT_ID'} and register the
                  redirect URI {redirectUriFor(p)}.
                </Text>
              )}
            </>
          )}
        </View>
      </View>
    );
  };

  return (
    <View className={`flex-1 ${bg}`} style={{ paddingTop: insets.top }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 12,
          paddingVertical: 8,
        }}
      >
        <TouchableOpacity
          onPress={() => router.back()}
          style={{
            width: 40,
            height: 40,
            alignItems: 'center',
            justifyContent: 'center',
          }}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <FontAwesomeIcon icon={faChevronLeft} size={18} color={hex.text} />
        </TouchableOpacity>
        <Text
          style={{
            fontSize: 20,
            fontWeight: '700',
            color: hex.text,
            marginLeft: 6,
          }}
        >
          Accounts & sync
        </Text>
      </View>
      <ScrollView
        contentContainerStyle={{
          padding: 20,
          paddingTop: 0,
          paddingBottom: insets.bottom + 40,
        }}
      >
        <Text style={{ color: hex.textSecondary, marginTop: 8 }}>
          Changes you make to your watchlist and episodes you finish are sent automatically, and queued while offline.
          Hidden (private) titles are never synced.
        </Text>
        {SYNC_PROVIDERS.map(renderProvider)}
      </ScrollView>
    </View>
  );
}
