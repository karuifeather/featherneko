import React from 'react';
import { Alert, View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { useRouter } from 'expo-router';
import { RootState } from '@/state/store';
import type { AppDispatch } from '@/state/store';
import { setVaultEnabled } from '@/state/settingsSlice';
import { VAULT_LABEL, VAULT_SETTINGS_SUBTITLE, VAULT_AGE_CONFIRM, VAULT_DISABLE_CONFIRM } from '@/vault/label';
import { disableVault } from '@/vault/actions';
import { SettingsRow } from '@/components/ui/settings-row';
import { useThemeColors } from '@/hooks/useThemeColors';
import { RADIUS } from '@/constants/designTokens';
import { SettingsSwitchRow } from '@/components/settings/settings-switch-row';

/** Settings → Vault: enable (with age confirm) / disable (wipes), and a link when enabled. */
export function VaultSettingsBlock() {
  const dispatch = useDispatch();
  const router = useRouter();
  const vaultEnabled = useSelector((state: RootState) => state.settings?.vaultEnabled ?? false);
  const { hex } = useThemeColors();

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

  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden', paddingHorizontal: 12 }}>
      <SettingsSwitchRow
        title={VAULT_LABEL}
        subtitle={VAULT_SETTINGS_SUBTITLE}
        value={vaultEnabled}
        onValueChange={handleToggleVault}
        last={!vaultEnabled}
      />
      {vaultEnabled ? (
        <SettingsRow title={`Open ${VAULT_LABEL}`} onPress={() => router.push('/(root)/vault')} />
      ) : null}
    </View>
  );
}
