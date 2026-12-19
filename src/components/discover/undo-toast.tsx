import React, { useEffect } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { ACCENT } from '@/constants/colors';
import type { UndoState } from '@/hooks/useDiscoverFeed';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';

const TOAST_MS = 4000;

interface Props {
  undo: UndoState | null;
  /** Distance from the top: the toast sits under the header so it never covers the action rail. */
  top: number;
  onUndo: () => void;
  onLoved: () => void;
  onDismiss: () => void;
}

/** 4 s toast: undo, plus a "Loved it?" upgrade after marking something watched. */
export function UndoToast({ undo, top, onUndo, onLoved, onDismiss }: Props) {
  const dt = useDisplayTitle();
  const key = undo ? `${undo.payload.malId}:${undo.payload.kind}:${undo.payload.now}` : null;
  useEffect(() => {
    if (!key) return;
    const t = setTimeout(onDismiss, TOAST_MS);
    return () => clearTimeout(t);
  }, [key, onDismiss]);

  if (!undo) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        position: 'absolute',
        left: 16,
        right: 16,
        top,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: 14,
        backgroundColor: 'rgba(28,30,33,0.97)',
        borderWidth: 1,
        borderColor: '#2d2f33',
      }}
    >
      <Text style={{ color: '#f4f4f5', flex: 1, fontSize: 14 }} numberOfLines={2}>
        {undo.label}
        <Text style={{ color: '#a1a1aa' }}> · {dt(undo.titles ?? undo.title)}</Text>
      </Text>
      {undo.canLove ? (
        <TouchableOpacity onPress={onLoved} style={{ paddingHorizontal: 10, paddingVertical: 8 }} accessibilityLabel="Loved it">
          <Text style={{ color: '#f43f5e', fontWeight: '700' }}>Loved it?</Text>
        </TouchableOpacity>
      ) : null}
      <TouchableOpacity onPress={onUndo} style={{ paddingHorizontal: 10, paddingVertical: 8 }} accessibilityLabel="Undo">
        <Text style={{ color: ACCENT.primary, fontWeight: '700' }}>Undo</Text>
      </TouchableOpacity>
    </View>
  );
}
