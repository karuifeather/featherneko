import React, { useState } from 'react';
import { Alert, FlatList, Modal, Pressable, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDispatch, useSelector } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faEllipsisVertical, faListUl, faPlus } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import type { RootState } from '@/state/store';
import {
  createList,
  deleteList,
  moveList,
  newListId,
  renameList,
  type CustomList,
  type ListAnime,
} from '@/state/customListsSlice';
import { selectHiddenMalIds } from '@/state/selectors';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT, SEMANTIC } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { ListNameDialog } from './list-name-dialog';

const EMPTY_LISTS: CustomList[] = [];
const EMPTY_ANIME: Record<string, ListAnime> = {};

interface Props {
  /** Reveal titles hidden on the watchlist (counts and covers). */
  showHidden: boolean;
  bottomPadding: number;
}

export function confirmDeleteList(name: string, onConfirm: () => void) {
  Alert.alert(`Delete "${name}"?`, 'The list is removed. The anime stay on your watchlist.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: onConfirm },
  ]);
}

/** "Lists" segment of the Watchlist tab: user-defined lists, newest last; tap to open. */
export function CustomListsOverview({ showHidden, bottomPadding }: Props) {
  const router = useRouter();
  const dispatch = useDispatch();
  const { hex, cardBg, border, text } = useThemeColors();
  const lists = useSelector((s: RootState) => s.customLists?.lists ?? EMPTY_LISTS);
  const animeById = useSelector((s: RootState) => s.customLists?.animeById ?? EMPTY_ANIME);
  const hidden = useSelector(selectHiddenMalIds);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ mode: 'create' } | { mode: 'rename'; list: CustomList } | null>(null);

  const menuList = lists.find((l) => l.id === menuId) ?? null;
  const menuIndex = menuList ? lists.indexOf(menuList) : -1;
  const visibleIds = (l: CustomList) => (showHidden ? l.itemIds : l.itemIds.filter((id) => !hidden.has(id)));

  const menuRow = (label: string, onPress: () => void, color: string = hex.text, disabled = false) => (
    <TouchableOpacity
      onPress={() => {
        setMenuId(null);
        onPress();
      }}
      disabled={disabled}
      style={{ paddingHorizontal: 20, paddingVertical: 14, opacity: disabled ? 0.4 : 1 }}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
    >
      <Text style={{ color, fontSize: 16 }}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <>
      <FlatList
        data={lists}
        keyExtractor={(l) => `list-${l.id}`}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: bottomPadding }}
        ListHeaderComponent={
          <TouchableOpacity
            onPress={() => setDialog({ mode: 'create' })}
            style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12 }}
            accessibilityRole="button"
          >
            <FontAwesomeIcon icon={faPlus} size={14} color={ACCENT.primary} />
            <Text style={{ color: ACCENT.primary, fontSize: 15, fontWeight: '600', marginLeft: 10 }}>New list</Text>
          </TouchableOpacity>
        }
        ListEmptyComponent={
          <View style={{ alignItems: 'center', marginTop: 40, paddingHorizontal: 24 }}>
            <FontAwesomeIcon icon={faListUl} size={32} color={hex.textTertiary} />
            <Text style={{ color: hex.textSecondary, textAlign: 'center', marginTop: 14, fontSize: 14, lineHeight: 20 }}>
              Make your own lists, like &quot;Comfy rewatch&quot; or &quot;Watch with friends&quot;. Add anime from any
              anime page with the list button.
            </Text>
          </View>
        }
        ListFooterComponent={
          lists.length ? (
            <Text style={{ color: hex.textTertiary, fontSize: 11, textAlign: 'center', marginTop: 12 }}>
              Lists stay on this device (and in backups). They are not synced to AniList or MAL.
            </Text>
          ) : undefined
        }
        renderItem={({ item: l }) => {
          const ids = visibleIds(l);
          const covers = ids.slice(0, 3).map((id) => animeById[String(id)]).filter(Boolean);
          return (
            <TouchableOpacity
              onPress={() => router.push(`/(root)/lists/${l.id}`)}
              onLongPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                setMenuId(l.id);
              }}
              activeOpacity={0.9}
              className={`flex-row items-center ${cardBg} rounded-lg mb-2 ${border}`}
              style={{ borderWidth: 1, paddingVertical: 10, paddingLeft: 12, paddingRight: 6 }}
              accessibilityRole="button"
              accessibilityLabel={`${l.name}, ${ids.length} anime`}
            >
              <View style={{ flexDirection: 'row', width: 76, height: 60, marginRight: 12 }}>
                {covers.length ? (
                  covers.map((c, i) => (
                    <ImageWithFallback
                      key={c.malId}
                      source={{ uri: c.coverImage }}
                      style={{
                        position: 'absolute',
                        left: i * 14,
                        width: 42,
                        height: 60,
                        borderRadius: RADIUS.sm,
                        borderWidth: 1,
                        borderColor: hex.surface,
                      }}
                      resizeMode="cover"
                    />
                  ))
                ) : (
                  <View
                    style={{
                      width: 42,
                      height: 60,
                      borderRadius: RADIUS.sm,
                      backgroundColor: hex.elevated,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {l.emoji ? (
                      <Text style={{ fontSize: 20 }}>{l.emoji}</Text>
                    ) : (
                      <FontAwesomeIcon icon={faListUl} size={16} color={hex.textTertiary} />
                    )}
                  </View>
                )}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text className={`${text} font-semibold`} style={{ fontSize: 15 }} numberOfLines={1}>
                  {l.emoji ? `${l.emoji} ` : ''}
                  {l.name}
                </Text>
                <Text style={{ color: hex.textTertiary, fontSize: 12, marginTop: 3 }}>
                  {ids.length} anime
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setMenuId(l.id)}
                hitSlop={10}
                style={{ paddingHorizontal: 12, paddingVertical: 10 }}
                accessibilityLabel={`Options for ${l.name}`}
                accessibilityRole="button"
              >
                <FontAwesomeIcon icon={faEllipsisVertical} size={16} color={hex.textTertiary} />
              </TouchableOpacity>
            </TouchableOpacity>
          );
        }}
      />

      <Modal visible={menuList != null} transparent animationType="fade" onRequestClose={() => setMenuId(null)}>
        <Pressable
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }}
          onPress={() => setMenuId(null)}
        >
          <Pressable
            style={{ backgroundColor: hex.surface, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: 8, paddingBottom: 24 }}
            onPress={() => {}}
          >
            <Text numberOfLines={1} style={{ color: hex.textSecondary, fontSize: 13, paddingHorizontal: 20, paddingVertical: 10 }}>
              {menuList?.name ?? ''}
            </Text>
            {menuList ? (
              <>
                {menuRow('Move up', () => dispatch(moveList({ id: menuList.id, delta: -1 })), hex.text, menuIndex <= 0)}
                {menuRow(
                  'Move down',
                  () => dispatch(moveList({ id: menuList.id, delta: 1 })),
                  hex.text,
                  menuIndex >= lists.length - 1
                )}
                {menuRow('Rename', () => setDialog({ mode: 'rename', list: menuList }))}
                {menuRow(
                  'Delete list',
                  () => confirmDeleteList(menuList.name, () => dispatch(deleteList(menuList.id))),
                  SEMANTIC.destructive
                )}
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      <ListNameDialog
        visible={dialog != null}
        title={dialog?.mode === 'rename' ? 'Rename list' : 'New list'}
        confirmLabel={dialog?.mode === 'rename' ? 'Save' : 'Create'}
        initialName={dialog?.mode === 'rename' ? dialog.list.name : ''}
        initialEmoji={dialog?.mode === 'rename' ? dialog.list.emoji ?? '' : ''}
        onCancel={() => setDialog(null)}
        onSubmit={(name, emoji) => {
          if (dialog?.mode === 'rename') dispatch(renameList({ id: dialog.list.id, name, emoji: emoji || null }));
          else dispatch(createList({ id: newListId(), name, emoji: emoji || undefined }));
          setDialog(null);
        }}
      />
    </>
  );
}
