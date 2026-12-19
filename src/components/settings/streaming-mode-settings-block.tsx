import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faServer } from '@fortawesome/free-solid-svg-icons';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '@/state/store';
import { setKuhiApiUrl, setStreamingMode } from '@/state/settingsSlice';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT, SEMANTIC } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';
import { fetchKuhiProvidersStatus } from '@/utils/adapters/kuhiAdapter';
import type { StreamingMode } from '@/utils/streamingApi';

const MODE_OPTIONS: { id: StreamingMode; label: string; hint: string }[] = [
  {
    id: 'auto',
    label: 'Auto',
    hint: 'Uses Debrid if an API key is set, else Direct streaming (with Torrent P2P available in Sources)',
  },
  {
    id: 'torrent',
    label: 'Torrent (P2P)',
    hint: 'Streams torrents directly on your phone via the built-in server (no Debrid key needed)',
  },
  {
    id: 'direct',
    label: 'Direct',
    hint: 'Races 10 native anime streaming providers (fastest-wins)',
  },
  {
    id: 'debrid',
    label: 'Debrid',
    hint: 'Torrent indexers + Real-Debrid / AllDebrid / TorBox / Premiumize',
  },
  {
    id: 'kuhi',
    label: 'Kuhi API',
    hint: 'Connects to a self-hosted aryaniiil/anime-api backend server',
  },
];

export function StreamingModeSettingsBlock() {
  const dispatch = useDispatch();
  const streamingMode = useSelector(
    (state: RootState) => state.settings?.streamingMode ?? 'auto'
  );
  const kuhiApiUrl = useSelector((state: RootState) => state.settings?.kuhiApiUrl ?? '');
  const trimmedKuhiUrl = kuhiApiUrl.trim().replace(/\/+$/, '');
  const { hex } = useThemeColors();

  const [kuhiStatus, setKuhiStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [kuhiMessage, setKuhiMessage] = useState<string | null>(null);

  useEffect(() => {
    setKuhiStatus('idle');
    setKuhiMessage(null);
  }, [kuhiApiUrl]);

  const activeMeta = MODE_OPTIONS.find((m) => m.id === streamingMode) ?? MODE_OPTIONS[0];

  const handleCheckKuhi = async () => {
    if (!trimmedKuhiUrl) {
      setKuhiStatus('error');
      setKuhiMessage('Enter your Kuhi / anime-api server URL first (e.g. http://127.0.0.1:8000).');
      return;
    }
    setKuhiStatus('loading');
    setKuhiMessage(null);
    try {
      const status = await fetchKuhiProvidersStatus(trimmedKuhiUrl);
      const count = status.available?.length ?? 0;
      const def = status.defaultProvider ? ` · fastest: ${status.defaultProvider}` : '';
      setKuhiStatus('success');
      setKuhiMessage(`Connected to ${trimmedKuhiUrl} (${count} providers${def}).`);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Connection failed';
      setKuhiStatus('error');
      setKuhiMessage(`Cannot reach Kuhi server (${trimmedKuhiUrl}): ${detail}`);
    }
  };

  return (
    <>
      <View style={{ padding: 16 }}>
        <Text
          style={{
            fontSize: TYPOGRAPHY.caption.fontSize,
            fontWeight: '600',
            color: hex.textSecondary,
            marginBottom: 10,
          }}
        >
          Playback engine
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {MODE_OPTIONS.map((opt) => {
            const active = streamingMode === opt.id;
            return (
              <TouchableOpacity
                key={opt.id}
                onPress={() => dispatch(setStreamingMode(opt.id))}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: RADIUS.button,
                  backgroundColor: active ? ACCENT.primary : hex.elevated,
                  borderWidth: 1,
                  borderColor: active ? ACCENT.primary : hex.border,
                }}
                accessibilityLabel={`Streaming mode ${opt.label}`}
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '600',
                    color: active ? ACCENT.primaryForeground : hex.textSecondary,
                  }}
                >
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <Text
          style={{
            fontSize: TYPOGRAPHY.caption.fontSize,
            color: hex.textTertiary,
            marginTop: 10,
            lineHeight: 18,
          }}
        >
          {activeMeta.hint}
        </Text>
      </View>

      {streamingMode === 'kuhi' || Boolean(trimmedKuhiUrl) ? (
        <View style={{ borderTopWidth: 1, borderTopColor: hex.border, padding: 16 }}>
          <Text
            style={{
              fontSize: TYPOGRAPHY.caption.fontSize,
              fontWeight: '600',
              color: hex.textSecondary,
              marginBottom: 8,
            }}
          >
            Kuhi / anime-api Server URL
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
            <FontAwesomeIcon icon={faServer} color={hex.textTertiary} size={14} />
            <TextInput
              value={kuhiApiUrl}
              onChangeText={(val) => dispatch(setKuhiApiUrl(val))}
              placeholder="http://127.0.0.1:8000"
              placeholderTextColor={hex.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              style={{
                flex: 1,
                paddingVertical: 10,
                paddingHorizontal: 10,
                fontSize: 14,
                color: hex.text,
              }}
              accessibilityLabel="Kuhi anime-api server URL"
            />
          </View>
          <TouchableOpacity
            onPress={handleCheckKuhi}
            disabled={kuhiStatus === 'loading'}
            style={{
              marginTop: 10,
              paddingVertical: 10,
              borderRadius: RADIUS.button,
              backgroundColor: hex.elevated,
              borderWidth: 1,
              borderColor: hex.border,
              alignItems: 'center',
              justifyContent: 'center',
            }}
            accessibilityLabel="Check Kuhi server status"
          >
            {kuhiStatus === 'loading' ? (
              <ActivityIndicator size="small" color={ACCENT.primary} />
            ) : (
              <Text style={{ fontSize: 13, fontWeight: '600', color: hex.text }}>
                Test Kuhi Server
              </Text>
            )}
          </TouchableOpacity>
          {kuhiMessage ? (
            <Text
              style={{
                marginTop: 8,
                fontSize: TYPOGRAPHY.caption.fontSize,
                color:
                  kuhiStatus === 'success'
                    ? SEMANTIC.success
                    : kuhiStatus === 'error'
                      ? SEMANTIC.destructive
                      : hex.textSecondary,
              }}
            >
              {kuhiMessage}
            </Text>
          ) : null}
        </View>
      ) : null}
    </>
  );
}
