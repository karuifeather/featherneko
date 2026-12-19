import React, { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, Switch, Text, TouchableOpacity, View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronDown, faChevronUp } from '@fortawesome/free-solid-svg-icons';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import type { RootState } from '@/state/store';
import { DEFAULT_VAULT_PLAYBACK_PREFS, selectVaultPlaybackPrefs, setVaultPlaybackPrefs } from '@/state/vaultSlice';
import { VAULT_LABEL, VAULT_PLAYBACK_SETTINGS_UI as T } from '@/vault/label';
import { getVaultProviders } from '@/vault/playback/registry';
import { vaultBreaker } from '@/vault/playback/breaker';
import { VaultHeader } from '@/vault/ui/chrome';
import {
  effectiveOrder,
  formatCooldown,
  healthView,
  isEnabled,
  moveProvider,
  toggleProvider,
} from '@/vault/ui/settings/prefsLogic';

export default function VaultSettingsScreen() {
  const dispatch = useDispatch();
  const insets = useSafeAreaInsets();
  const { bg, hex } = useThemeColors();
  const prefs = useSelector((s: RootState) => selectVaultPlaybackPrefs(s));
  const providers = getVaultProviders();
  const [, tick] = useState(0);

  // Refresh cooldown countdowns while the screen is open.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const order = useMemo(
    () => effectiveOrder(providers.map((p) => p.id), prefs.providerOrder),
    [providers, prefs.providerOrder],
  );
  const byId = new Map(providers.map((p) => [p.id, p]));

  const confirmReset = () =>
    Alert.alert(T.resetDefaults, T.resetDefaultsConfirm, [
      { text: T.cancel, style: 'cancel' },
      {
        text: T.reset,
        style: 'destructive',
        onPress: () => {
          dispatch(setVaultPlaybackPrefs({ ...DEFAULT_VAULT_PLAYBACK_PREFS }));
          vaultBreaker.reset();
        },
      },
    ]);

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
  const card = { backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' as const, paddingHorizontal: 12 };

  return (
    <View className={`flex-1 ${bg}`}>
      <VaultHeader title={`${VAULT_LABEL} · ${T.title}`} />
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 0, paddingBottom: insets.bottom + 40 }}>
        {header('Playback')}
        <View style={card}>
          <SettingsRow
            title={T.autoNext}
            subtitle={T.autoNextSub}
            rightElement={
              <Switch
                value={prefs.autoNext}
                onValueChange={(v) => {
                  dispatch(setVaultPlaybackPrefs({ autoNext: v }));
                }}
                trackColor={{ true: ACCENT.primary }}
                accessibilityLabel={T.autoNext}
              />
            }
          />
        </View>

        {header(T.sourcesHeader)}
        <Text style={{ color: hex.textSecondary, fontSize: TYPOGRAPHY.caption.fontSize, marginBottom: 10 }}>{T.sourcesHint}</Text>
        <View style={card}>
          {order.length === 0 ? (
            <Text style={{ color: hex.textSecondary, paddingVertical: 14 }}>{T.none}</Text>
          ) : null}
          {order.map((id, i) => {
            const p = byId.get(id);
            if (!p) return null;
            const h = healthView(vaultBreaker.isOpen(id), vaultBreaker.cooldownLeftMs(id));
            const move = (d: number) => dispatch(setVaultPlaybackPrefs({ providerOrder: moveProvider(order, id, d) }));
            const arrow = (d: number, icon: typeof faChevronUp, label: string, disabled: boolean) => (
              <TouchableOpacity
                onPress={() => move(d)}
                disabled={disabled}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`${label} ${p.name}`}
                style={{ padding: 8, opacity: disabled ? 0.3 : 1 }}
              >
                <FontAwesomeIcon icon={icon} size={14} color={hex.text} />
              </TouchableOpacity>
            );
            return (
              <View key={id} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: hex.border }}>
                <SettingsRow
                  title={`${i + 1}. ${p.name}`}
                  subtitle={h.state === 'healthy' ? T.healthy : T.cooling(formatCooldown(h.seconds))}
                  rightElement={
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      {arrow(-1, faChevronUp, T.moveUp, i === 0)}
                      {arrow(1, faChevronDown, T.moveDown, i === order.length - 1)}
                      <Switch
                        value={isEnabled(prefs, id)}
                        onValueChange={(v) => {
                          dispatch(setVaultPlaybackPrefs({ disabledProviders: toggleProvider(prefs.disabledProviders, id, v) }));
                        }}
                        trackColor={{ true: ACCENT.primary }}
                        accessibilityLabel={p.name}
                      />
                    </View>
                  }
                />
                {h.state === 'cooling' ? (
                  <TouchableOpacity
                    onPress={() => {
                      vaultBreaker.reset(id);
                      tick((n) => n + 1);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`${T.resetHealth}: ${p.name}`}
                    style={{ paddingBottom: 12 }}
                  >
                    <Text style={{ color: ACCENT.primary, fontWeight: '600', fontSize: TYPOGRAPHY.caption.fontSize }}>{T.resetHealth}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            );
          })}
        </View>

        <View style={[card, { marginTop: 20 }]}>
          <SettingsRow
            title={T.resetAllHealth}
            onPress={() => {
              vaultBreaker.reset();
              tick((n) => n + 1);
            }}
          />
          <SettingsRow title={T.resetDefaults} destructive onPress={confirmReset} />
        </View>
      </ScrollView>
    </View>
  );
}
