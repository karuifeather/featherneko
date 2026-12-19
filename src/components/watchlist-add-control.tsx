import React, { useEffect, useState } from 'react';
import { Modal, Pressable, Text, TouchableOpacity, View } from 'react-native';
import { useDispatch } from 'react-redux';
import { ACCENT } from '@/constants/colors';
import { useThemeColors } from '@/hooks/useThemeColors';
import { addToWatchlist, removeFromWatchlist, type WatchlistItem } from '@/state/watchlistSlice';
import { WATCHLIST_STATUSES, type WatchlistStatus } from '@/utils/animeUi';

const TOAST_MS = 4000;

type Candidate = Omit<WatchlistItem, 'status' | 'addedAt'>;

interface Props {
  /** The series being added; null closes the picker. */
  candidate: Candidate | null;
  onClose: () => void;
  /** 'screen' (default) pins the toast to the screen bottom; 'inline' renders it in normal flow. */
  toastPlacement?: 'screen' | 'inline';
}

/** Status picker for "Add to watchlist" plus a confirmation toast with Undo. */
export function WatchlistAddControl({ candidate, onClose, toastPlacement = 'screen' }: Props) {
  const dispatch = useDispatch();
  const { hex } = useThemeColors();
  const [toast, setToast] = useState<{ malId: number; label: string } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast]);

  const pick = (status: WatchlistStatus, label: string) => {
    if (!candidate) return;
    dispatch(addToWatchlist({ ...candidate, addedAt: Date.now(), status }));
    setToast({ malId: candidate.malId, label: `Added to ${label}` });
    onClose();
  };

  return (
    <>
      <Modal visible={candidate != null} transparent animationType="fade" onRequestClose={onClose}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }} onPress={onClose}>
          <Pressable
            style={{
              backgroundColor: hex.surface,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              paddingTop: 8,
              paddingBottom: 24,
            }}
            onPress={() => {}}
          >
            <Text numberOfLines={1} style={{ color: hex.textSecondary, fontSize: 13, paddingHorizontal: 20, paddingVertical: 10 }}>
              Add to watchlist as...
            </Text>
            {WATCHLIST_STATUSES.map((s) => (
              <TouchableOpacity
                key={s.key}
                onPress={() => pick(s.key, s.label)}
                style={{ paddingHorizontal: 20, paddingVertical: 14 }}
                accessibilityRole="button"
              >
                <Text style={{ color: hex.text, fontSize: 16 }}>{s.label}</Text>
              </TouchableOpacity>
            ))}
          </Pressable>
        </Pressable>
      </Modal>
      {toast ? (
        <View
          accessibilityLiveRegion="polite"
          style={{
            ...(toastPlacement === 'inline'
              ? { marginHorizontal: 16, marginTop: 10 }
              : { position: 'absolute' as const, left: 16, right: 16, bottom: 32, zIndex: 20 }),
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
          <Text style={{ color: '#f4f4f5', flex: 1, fontSize: 14 }}>{toast.label}</Text>
          <TouchableOpacity
            onPress={() => {
              dispatch(removeFromWatchlist(toast.malId));
              setToast(null);
            }}
            style={{ paddingHorizontal: 10, paddingVertical: 8 }}
            accessibilityLabel="Undo"
          >
            <Text style={{ color: ACCENT.primary, fontWeight: '700' }}>Undo</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </>
  );
}
