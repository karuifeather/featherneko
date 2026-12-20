import React from 'react';
import { Modal, Pressable, Text, TouchableOpacity, View } from 'react-native';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT, SEMANTIC } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import type { ConfirmDialogState } from '@/hooks/useConfirmDialog';

export interface SettingsConfirmDialogProps {
  dialog: ConfirmDialogState | null;
  busy: boolean;
  /** Close the dialog (ignored by the caller while busy). */
  onDismiss: () => void;
  /** Cancel button: always closes. */
  onCancel: () => void;
  onConfirm: () => void;
}

/** Centered confirm / info dialog used by the Settings cache and history actions. */
export function SettingsConfirmDialog({ dialog, busy, onDismiss, onCancel, onConfirm }: SettingsConfirmDialogProps) {
  const { hex } = useThemeColors();
  return (
    <Modal visible={dialog !== null} transparent animationType="fade" onRequestClose={onDismiss}>
      <Pressable
        onPress={onDismiss}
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
            {dialog?.title}
          </Text>
          <Text
            style={{
              fontSize: 14,
              color: hex.textSecondary,
              marginTop: 8,
              lineHeight: 20,
            }}
          >
            {dialog?.message}
          </Text>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'flex-end',
              gap: 10,
              marginTop: 20,
            }}
          >
            {!dialog?.infoOnly && (
              <TouchableOpacity
                onPress={onCancel}
                disabled={busy}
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
              disabled={busy}
              onPress={onConfirm}
              style={{
                paddingHorizontal: 18,
                paddingVertical: 10,
                borderRadius: RADIUS.button,
                backgroundColor: dialog?.destructive
                  ? SEMANTIC.destructive
                  : ACCENT.primary,
              }}
            >
              <Text style={{ color: '#fff', fontWeight: '600', fontSize: 14 }}>
                {dialog?.confirmLabel ?? 'OK'}
              </Text>
            </TouchableOpacity>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
