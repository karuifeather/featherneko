import React, { useEffect } from 'react';
import { AppState, Linking, Modal, Pressable, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT, SEMANTIC } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import {
  checkForUpdate,
  dismissUpdatePrompt,
  downloadAndInstallUpdate,
  initAppUpdates,
  installedVersion,
  isInAppUpdateSupported,
  skipUpdateVersion,
  useAppUpdate,
} from '@/updates/appUpdate';

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Strip the noisiest markdown so GitHub's generated notes read as plain text. */
function plainNotes(md: string): string {
  return md
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*[*-]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Checks GitHub Releases on launch and when the app returns to the foreground (throttled), and
 * offers a one-tap update: download the APK in-app, then Android's installer opens.
 */
export default function UpdatePrompt() {
  const { hex } = useThemeColors();
  const { status, update, progress, error, promptOpen } = useAppUpdate();

  useEffect(() => {
    if (!isInAppUpdateSupported()) return;
    initAppUpdates().catch(() => {});
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') checkForUpdate().catch(() => {});
    });
    return () => sub.remove();
  }, []);

  if (!update) return null;

  const downloading = status === 'downloading';
  const ready = status === 'ready';
  const notes = plainNotes(update.notes);
  const current = installedVersion();
  const primaryLabel = downloading
    ? `Downloading… ${Math.round(progress * 100)}%`
    : ready
      ? 'Install'
      : update.apkSize
        ? `Update (${formatMb(update.apkSize)})`
        : 'Update';

  return (
    <Modal
      visible={promptOpen}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={dismissUpdatePrompt}
    >
      <Pressable
        onPress={dismissUpdatePrompt}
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
            maxWidth: 380,
            maxHeight: '80%',
            backgroundColor: hex.surface,
            borderRadius: RADIUS.card,
            borderWidth: 1,
            borderColor: hex.border,
            padding: 20,
          }}
          accessibilityViewIsModal
        >
          <Text style={{ fontSize: 17, fontWeight: '700', color: hex.text }}>Update available</Text>
          <Text style={{ fontSize: 14, color: hex.textSecondary, marginTop: 6 }}>
            FeatherNeko {update.version}
            {current ? ` · you have ${current}` : ''}
          </Text>

          {notes ? (
            <ScrollView
              style={{ marginTop: 14, maxHeight: 220, flexGrow: 0 }}
              contentContainerStyle={{ paddingBottom: 4 }}
            >
              <Text style={{ fontSize: 13, color: hex.textSecondary, lineHeight: 19 }}>{notes}</Text>
            </ScrollView>
          ) : null}

          {downloading ? (
            <View
              style={{
                height: 6,
                borderRadius: 3,
                backgroundColor: hex.elevated,
                marginTop: 16,
                overflow: 'hidden',
              }}
              accessibilityRole="progressbar"
              accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
            >
              <View
                style={{
                  width: `${Math.round(progress * 100)}%`,
                  height: '100%',
                  backgroundColor: ACCENT.primary,
                }}
              />
            </View>
          ) : null}

          {error ? (
            <Text style={{ fontSize: 13, color: SEMANTIC.destructive, marginTop: 12, lineHeight: 18 }}>
              {error}
              {update.pageUrl ? (
                <Text
                  style={{ color: ACCENT.primary, fontWeight: '600' }}
                  onPress={() => Linking.openURL(update.pageUrl).catch(() => {})}
                >
                  {'  '}Open release page
                </Text>
              ) : null}
            </Text>
          ) : null}

          {ready ? (
            <Text style={{ fontSize: 12, color: hex.textTertiary, marginTop: 12, lineHeight: 17 }}>
              If Android asks, allow installs from FeatherNeko. Your watchlist and settings are kept.
            </Text>
          ) : null}

          <TouchableOpacity
            onPress={() => void downloadAndInstallUpdate()}
            disabled={downloading}
            style={{
              marginTop: 18,
              minHeight: 46,
              borderRadius: RADIUS.button,
              backgroundColor: ACCENT.primary,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: downloading ? 0.75 : 1,
            }}
            accessibilityRole="button"
            accessibilityLabel={primaryLabel}
          >
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 15 }}>{primaryLabel}</Text>
          </TouchableOpacity>

          {!downloading ? (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 }}>
              <TouchableOpacity onPress={() => void skipUpdateVersion()} hitSlop={8} accessibilityRole="button">
                <Text style={{ color: hex.textTertiary, fontWeight: '600', fontSize: 14 }}>
                  Skip this version
                </Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={dismissUpdatePrompt} hitSlop={8} accessibilityRole="button">
                <Text style={{ color: hex.textSecondary, fontWeight: '600', fontSize: 14 }}>Later</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
