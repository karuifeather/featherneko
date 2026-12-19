import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Alert,
  Linking,
  ActivityIndicator,
  Platform,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import {
  faKey,
  faCheck,
  faMinus,
  faPlus,
  faExternalLinkAlt,
} from '@fortawesome/free-solid-svg-icons';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '@/state/store';
import {
  setDebridProvider,
  setDebridToken,
  setTorrentPrefs,
} from '@/state/settingsSlice';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT, SEMANTIC } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import {
  DEBRID_PROVIDER_CATALOG,
  getDebridProviderMeta,
  validateDebridToken,
} from '@/utils/debrid';
import { ensureLocalServerStarted, isLocalServerAvailable } from '@/utils/localServer';
import { getDebridToken } from '@/utils/streamingEnv';
import { DEFAULT_ENABLED_PROVIDERS } from '@/utils/torrent/providers';

export function DebridSettingsBlock() {
  const dispatch = useDispatch();
  const debridProvider = useSelector(
    (state: RootState) => state.settings?.debridProvider ?? 'realdebrid'
  );
  const debridTokens = useSelector((state: RootState) => state.settings?.debridTokens);
  const legacyRdToken = useSelector(
    (state: RootState) => state.settings?.realDebridApiToken ?? ''
  );
  const torrentPrefs = useSelector(
    (state: RootState) =>
      state.settings?.torrentPrefs ?? {
        preferSub: true,
        minSeeders: 1,
        qualityFilter: 'any' as const,
        excludeBatch: false,
        maxResults: 30,
        enabledProviders: DEFAULT_ENABLED_PROVIDERS,
        autoPickTorrent: false,
      }
  );
  const { hex } = useThemeColors();
  const [verifyStatus, setVerifyStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);

  const meta = getDebridProviderMeta(debridProvider);
  const inputToken =
    debridTokens?.[debridProvider] ?? (debridProvider === 'realdebrid' ? legacyRdToken : '');

  useEffect(() => {
    setVerifyStatus('idle');
    setVerifyMessage(null);
  }, [debridProvider, inputToken]);

  const openApiTokenPage = () => {
    WebBrowser.openBrowserAsync(meta.tokenUrl).catch(() =>
      Linking.openURL(meta.tokenUrl).catch(() => {})
    );
  };

  const showNativeAlert = (title: string, message: string) => {
    if (Platform.OS !== 'web') {
      Alert.alert(title, message);
    }
  };

  const handleVerify = async () => {
    const token = getDebridToken(debridProvider, debridTokens, legacyRdToken);
    if (!token) {
      const message = `Enter your ${meta.name} API key first.`;
      setVerifyStatus('error');
      setVerifyMessage(message);
      showNativeAlert('Missing token', message);
      return;
    }
    setVerifyStatus('loading');
    setVerifyMessage(null);
    try {
      if (Platform.OS === 'android' && isLocalServerAvailable()) {
        await ensureLocalServerStarted().catch(() => null);
      }
      const user = await validateDebridToken(debridProvider, token);
      const message = `Connected to ${meta.name} as ${user.username} (${user.isPremium ? 'Premium' : 'Free'}).`;
      setVerifyStatus('success');
      setVerifyMessage(message);
      showNativeAlert('Verified', message);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : `Could not verify ${meta.name} token. Check your connection and try again.`;
      setVerifyStatus('error');
      setVerifyMessage(message);
      showNativeAlert('Verification failed', message);
    }
  };

  const adjustMinSeeders = (delta: number) => {
    const next = Math.max(0, Math.min(50, torrentPrefs.minSeeders + delta));
    dispatch(setTorrentPrefs({ minSeeders: next }));
  };

  return (
    <>
      <View style={{ borderTopWidth: 1, borderTopColor: hex.border, padding: 16 }}>
        <Text
          style={{
            fontSize: TYPOGRAPHY.caption.fontSize,
            fontWeight: '600',
            color: hex.textSecondary,
            marginBottom: 10,
          }}
        >
          Debrid service
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
          {DEBRID_PROVIDER_CATALOG.map((item) => {
            const active = debridProvider === item.id;
            const configured = Boolean(getDebridToken(item.id, debridTokens, legacyRdToken));
            return (
              <TouchableOpacity
                key={item.id}
                onPress={() => dispatch(setDebridProvider(item.id))}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: RADIUS.button,
                  backgroundColor: active ? ACCENT.primary : hex.elevated,
                  borderWidth: 1,
                  borderColor: active ? ACCENT.primary : hex.border,
                }}
                accessibilityLabel={`Debrid service ${item.name}`}
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '600',
                    color: active ? ACCENT.primaryForeground : hex.textSecondary,
                  }}
                >
                  {item.name}
                  {configured ? ' ✓' : ''}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text
          style={{
            fontSize: TYPOGRAPHY.caption.fontSize,
            fontWeight: '600',
            color: hex.textSecondary,
            marginBottom: 8,
          }}
        >
          {meta.name} API key
        </Text>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            borderRadius: RADIUS.button,
            borderWidth: 1,
            borderColor: hex.border,
            backgroundColor: hex.elevated,
            paddingHorizontal: 12,
          }}
        >
          <FontAwesomeIcon icon={faKey} color={hex.textTertiary} size={16} />
          <TextInput
            value={inputToken}
            onChangeText={(val) =>
              dispatch(setDebridToken({ provider: debridProvider, token: val }))
            }
            placeholder={meta.tokenPlaceholder}
            placeholderTextColor={hex.textTertiary}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              flex: 1,
              paddingVertical: 12,
              paddingHorizontal: 10,
              fontSize: 14,
              color: hex.text,
            }}
            accessibilityLabel={`${meta.name} API token`}
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 }}>
          <TouchableOpacity
            onPress={handleVerify}
            disabled={verifyStatus === 'loading'}
            style={{
              flex: 1,
              paddingVertical: 12,
              borderRadius: RADIUS.button,
              backgroundColor: ACCENT.primary,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: verifyStatus === 'loading' ? 0.7 : 1,
            }}
            accessibilityLabel={`Verify ${meta.name} token`}
            accessibilityRole="button"
          >
            {verifyStatus === 'loading' ? (
              <ActivityIndicator color={ACCENT.primaryForeground} size="small" />
            ) : (
              <Text style={{ fontSize: 14, fontWeight: '600', color: ACCENT.primaryForeground }}>
                Verify
              </Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            onPress={openApiTokenPage}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8 }}
            accessibilityLabel={`Get ${meta.name} API token`}
            accessibilityRole="link"
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: ACCENT.primary }}>
              Get token
            </Text>
            <FontAwesomeIcon icon={faExternalLinkAlt} color={ACCENT.primary} size={12} />
          </TouchableOpacity>
        </View>
        {verifyMessage ? (
          <View
            style={{
              marginTop: 12,
              padding: 12,
              borderRadius: RADIUS.button,
              backgroundColor:
                verifyStatus === 'success'
                  ? 'rgba(34, 197, 94, 0.12)'
                  : verifyStatus === 'error'
                    ? 'rgba(239, 68, 68, 0.12)'
                    : hex.elevated,
              borderWidth: 1,
              borderColor:
                verifyStatus === 'success'
                  ? SEMANTIC.success
                  : verifyStatus === 'error'
                    ? SEMANTIC.destructive
                    : hex.border,
            }}
            accessibilityRole="text"
            accessibilityLiveRegion="polite"
          >
            <Text
              style={{
                fontSize: TYPOGRAPHY.caption.fontSize,
                lineHeight: 18,
                color:
                  verifyStatus === 'success'
                    ? SEMANTIC.success
                    : verifyStatus === 'error'
                      ? SEMANTIC.destructive
                      : hex.textSecondary,
              }}
            >
              {verifyMessage}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={{ borderTopWidth: 1, borderTopColor: hex.border }}>
        <SettingsRow
          title="Prefer subtitles"
          subtitle="Exclude dub releases when searching providers"
          onPress={() =>
            dispatch(setTorrentPrefs({ preferSub: !torrentPrefs.preferSub }))
          }
          rightElement={
            torrentPrefs.preferSub ? (
              <FontAwesomeIcon icon={faCheck} color={ACCENT.primary} size={16} />
            ) : null
          }
          accessibilityLabel={`Prefer subtitles: ${torrentPrefs.preferSub ? 'on' : 'off'}`}
        />
      </View>

      <View style={{ borderTopWidth: 1, borderTopColor: hex.border, paddingHorizontal: 16 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: 12,
            gap: 12,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text }}>
              Minimum seeders
            </Text>
            <Text style={{ fontSize: TYPOGRAPHY.caption.fontSize, color: hex.textSecondary, marginTop: 2 }}>
              Skip torrents below this count
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TouchableOpacity
              onPress={() => adjustMinSeeders(-1)}
              disabled={torrentPrefs.minSeeders <= 0}
              style={{
                width: 36,
                height: 36,
                borderRadius: RADIUS.button,
                backgroundColor: hex.elevated,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: torrentPrefs.minSeeders <= 0 ? 0.4 : 1,
              }}
              accessibilityLabel="Decrease minimum seeders"
            >
              <FontAwesomeIcon icon={faMinus} color={hex.textSecondary} size={12} />
            </TouchableOpacity>
            <Text
              style={{
                minWidth: 24,
                textAlign: 'center',
                fontSize: 16,
                fontWeight: '600',
                color: hex.text,
              }}
            >
              {torrentPrefs.minSeeders}
            </Text>
            <TouchableOpacity
              onPress={() => adjustMinSeeders(1)}
              disabled={torrentPrefs.minSeeders >= 50}
              style={{
                width: 36,
                height: 36,
                borderRadius: RADIUS.button,
                backgroundColor: hex.elevated,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: torrentPrefs.minSeeders >= 50 ? 0.4 : 1,
              }}
              accessibilityLabel="Increase minimum seeders"
            >
              <FontAwesomeIcon icon={faPlus} color={hex.textSecondary} size={12} />
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </>
  );
}

/** Back-compat alias */
export const RealDebridSettingsBlock = DebridSettingsBlock;
