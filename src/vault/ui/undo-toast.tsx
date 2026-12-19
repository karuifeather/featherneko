import React, { useEffect } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { ACCENT } from '@/constants/colors';
import { VAULT_UI } from '@/vault/label';

const TOAST_MS = 4500;

export interface VaultUndo {
  id: number;
  title: string;
  /** Changes on each new toast so the timer restarts. */
  nonce: number;
}

interface Props {
  undo: VaultUndo | null;
  top: number;
  onUndo: (u: VaultUndo) => void;
  onExpire: () => void;
}

/** Vault-local snackbar (neutral copy from VAULT_UI). */
export function VaultUndoToast({ undo, top, onUndo, onExpire }: Props) {
  const key = undo ? `${undo.id}:${undo.nonce}` : null;
  useEffect(() => {
    if (!key) return;
    const t = setTimeout(onExpire, TOAST_MS);
    return () => clearTimeout(t);
  }, [key, onExpire]);

  if (!undo) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        position: 'absolute', left: 16, right: 16, top, flexDirection: 'row', alignItems: 'center',
        paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14,
        backgroundColor: 'rgba(28,30,33,0.97)', borderWidth: 1, borderColor: '#2d2f33',
      }}
    >
      <Text style={{ color: '#f4f4f5', flex: 1, fontSize: 14 }} numberOfLines={2}>
        {VAULT_UI.discover.dismissed}
        <Text style={{ color: '#a1a1aa' }}> · {undo.title}</Text>
      </Text>
      <TouchableOpacity onPress={() => onUndo(undo)} style={{ paddingHorizontal: 10, paddingVertical: 8 }} accessibilityRole="button" accessibilityLabel={VAULT_UI.discover.undo}>
        <Text style={{ color: ACCENT.primary, fontWeight: '700' }}>{VAULT_UI.discover.undo}</Text>
      </TouchableOpacity>
    </View>
  );
}
