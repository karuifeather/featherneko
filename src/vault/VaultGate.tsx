import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, Text, TextInput, View } from 'react-native';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { useThemeColors } from '@/hooks/useThemeColors';
import { VAULT_LABEL } from './label';
import { MIN_PIN_LENGTH } from './lock';
import { useVaultLock } from './useVaultLock';

/**
 * Wrap vault routes. Children only mount while unlocked. Also:
 * - blocks screenshots / hides the app-switcher thumbnail (FLAG_SECURE on Android, blur on iOS)
 * - covers the screen whenever the app is not active
 * - resets the idle timer on any touch
 */
export function VaultGate({ children }: { children: React.ReactNode }) {
  usePreventScreenCapture('vault');
  const { unlocked, touch, controller } = useVaultLock();
  const { hex } = useThemeColors();
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [hasPin, setHasPin] = useState<boolean | null>(null);
  const [device, setDevice] = useState<boolean | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (unlocked) return;
    let alive = true;
    (async () => {
      const [p, d] = await Promise.all([controller.hasPin(), controller.deviceAuthAvailable()]);
      if (!alive) return;
      setHasPin(p);
      setDevice(d);
      if (d && AppState.currentState === 'active') await controller.unlockWithDevice();
    })();
    return () => {
      alive = false;
    };
  }, [unlocked, controller]);

  const submitPin = useCallback(async () => {
    if (hasPin) {
      const r = await controller.unlockWithPin(pin);
      if (r === 'throttled') setMsg('Too many attempts. Try again later.');
      else if (r === 'wrong') setMsg('Incorrect PIN.');
      setPin('');
    } else if (await controller.setPin(pin)) {
      setHasPin(true);
      await controller.unlockWithPin(pin);
      setPin('');
    } else {
      setMsg(`Use at least ${MIN_PIN_LENGTH} digits.`);
    }
  }, [controller, hasPin, pin]);

  const cover = <View style={{ flex: 1, backgroundColor: hex.bg }} />;
  if (!active) return cover;
  if (unlocked) {
    return (
      <View style={{ flex: 1 }} onTouchStart={touch}>
        {children}
      </View>
    );
  }
  if (hasPin === null) return cover;

  const needsSetup = !hasPin && !device;
  return (
    <View style={{ flex: 1, backgroundColor: hex.bg, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <Text style={{ color: hex.text, fontSize: 20, fontWeight: '700', marginBottom: 16 }}>{VAULT_LABEL}</Text>
      {device ? (
        <Pressable accessibilityRole="button" onPress={() => controller.unlockWithDevice()} style={{ padding: 12 }}>
          <Text style={{ color: hex.text }}>Unlock</Text>
        </Pressable>
      ) : null}
      {hasPin || needsSetup ? (
        <>
          <Text style={{ color: hex.textSecondary, marginVertical: 8 }}>
            {needsSetup ? 'Choose a PIN' : 'Enter PIN'}
          </Text>
          <TextInput
            value={pin}
            onChangeText={(t) => {
              setMsg('');
              setPin(t.replace(/\D/g, ''));
            }}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={12}
            onSubmitEditing={submitPin}
            style={{ color: hex.text, borderBottomWidth: 1, borderColor: hex.border, minWidth: 140, textAlign: 'center', fontSize: 20 }}
            accessibilityLabel="PIN"
          />
          <Pressable accessibilityRole="button" onPress={submitPin} style={{ padding: 12 }}>
            <Text style={{ color: hex.text }}>{needsSetup ? 'Save' : 'Unlock'}</Text>
          </Pressable>
        </>
      ) : null}
      {msg ? <Text style={{ color: hex.textSecondary }}>{msg}</Text> : null}
    </View>
  );
}
