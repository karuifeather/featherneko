import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ACCENT } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import { useThemeColors } from '@/hooks/useThemeColors';
import { cleanListName, LIST_NAME_MAX } from '@/state/customListsSlice';

interface Props {
  visible: boolean;
  title: string;
  confirmLabel: string;
  initialName?: string;
  initialEmoji?: string;
  onCancel: () => void;
  onSubmit: (name: string, emoji: string) => void;
}

/** Small modal to name (or rename) a custom list, with an optional emoji. Cross-platform (no Alert.prompt). */
export function ListNameDialog({ visible, title, confirmLabel, initialName = '', initialEmoji = '', onCancel, onSubmit }: Props) {
  const { hex } = useThemeColors();
  const [name, setName] = useState(initialName);
  const [emoji, setEmoji] = useState(initialEmoji);

  useEffect(() => {
    if (visible) {
      setName(initialName);
      setEmoji(initialEmoji);
    }
  }, [visible, initialName, initialEmoji]);

  const valid = !!cleanListName(name);
  const submit = () => {
    if (!valid) return;
    // Keep at most one grapheme-ish chunk for the emoji badge.
    onSubmit(cleanListName(name), Array.from(emoji.trim()).slice(0, 2).join(''));
  };

  const input = {
    color: hex.text,
    backgroundColor: hex.elevated,
    borderRadius: RADIUS.button,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
  } as const;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', paddingHorizontal: 24 }}
          onPress={onCancel}
        >
          <Pressable style={{ backgroundColor: hex.surface, borderRadius: 16, padding: 20 }} onPress={() => {}}>
            <Text style={{ color: hex.text, fontSize: 17, fontWeight: '700', marginBottom: 14 }}>{title}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                value={emoji}
                onChangeText={setEmoji}
                placeholder="🙂"
                placeholderTextColor={hex.textTertiary}
                accessibilityLabel="List emoji (optional)"
                style={{ ...input, width: 56, textAlign: 'center' }}
              />
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="List name"
                placeholderTextColor={hex.textTertiary}
                autoFocus
                maxLength={LIST_NAME_MAX}
                returnKeyType="done"
                onSubmitEditing={submit}
                accessibilityLabel="List name"
                style={{ ...input, flex: 1 }}
              />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
              <TouchableOpacity onPress={onCancel} style={{ paddingHorizontal: 14, paddingVertical: 10 }} accessibilityRole="button">
                <Text style={{ color: hex.textSecondary, fontWeight: '600' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={submit}
                disabled={!valid}
                style={{
                  paddingHorizontal: 16,
                  paddingVertical: 10,
                  borderRadius: RADIUS.button,
                  backgroundColor: ACCENT.primary,
                  opacity: valid ? 1 : 0.5,
                }}
                accessibilityRole="button"
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>{confirmLabel}</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}
