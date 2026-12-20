import React, { useMemo, useState } from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDispatch, useSelector } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import {
  faChevronDown,
  faChevronLeft,
  faChevronUp,
  faPen,
  faTrash,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import type { RootState } from '@/state/store';
import {
  deleteList,
  moveListItem,
  removeFromList,
  renameList,
  type ListAnime,
} from '@/state/customListsSlice';
import { selectHiddenMalIds } from '@/state/selectors';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { SmartTitle } from '@/components/smart-title';
import { BrandButton } from '@/components/ui/brand-button';
import { ListNameDialog } from '@/components/lists/list-name-dialog';
import { confirmDeleteList } from '@/components/lists/custom-lists-overview';
import { TYPOGRAPHY, RADIUS, SPACING } from '@/constants/designTokens';
import { SEMANTIC } from '@/constants/colors';

const EMPTY_ANIME: Record<string, ListAnime> = {};

export default function CustomListScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const dispatch = useDispatch();
  const insets = useSafeAreaInsets();
  const { hex } = useThemeColors();
  const dt = useDisplayTitle();
  const list = useSelector((s: RootState) => s.customLists?.lists?.find((l) => l.id === id) ?? null);
  const animeById = useSelector((s: RootState) => s.customLists?.animeById ?? EMPTY_ANIME);
  const hidden = useSelector(selectHiddenMalIds);
  const [showHidden, setShowHidden] = useState(false);
  const [renaming, setRenaming] = useState(false);

  // Titles hidden on the watchlist stay private here too until revealed.
  const hiddenCount = useMemo(() => (list?.itemIds ?? []).filter((m) => hidden.has(m)).length, [list, hidden]);
  const visible = useMemo(
    () =>
      (list?.itemIds ?? [])
        .filter((m) => showHidden || !hidden.has(m))
        .map((m) => animeById[String(m)])
        .filter((a): a is ListAnime => !!a),
    [list, animeById, hidden, showHidden]
  );

  /** Swap with the neighbouring *visible* item so hidden entries don't make a tap look like a no-op. */
  const moveVisible = (malId: number, dir: -1 | 1) => {
    if (!list) return;
    const vi = visible.findIndex((a) => a.malId === malId);
    const neighbor = visible[vi + dir];
    if (!neighbor) return;
    const delta = list.itemIds.indexOf(neighbor.malId) - list.itemIds.indexOf(malId);
    dispatch(moveListItem({ listId: list.id, malId, delta }));
  };

  const iconBtn = (
    icon: typeof faPen,
    label: string,
    onPress: () => void,
    opts: { disabled?: boolean; color?: string } = {}
  ) => (
    <TouchableOpacity
      onPress={onPress}
      disabled={opts.disabled}
      hitSlop={6}
      style={{ padding: 8, opacity: opts.disabled ? 0.3 : 1 }}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!opts.disabled }}
    >
      <FontAwesomeIcon icon={icon} size={15} color={opts.color ?? hex.textSecondary} />
    </TouchableOpacity>
  );

  const header = (
    <View
      style={{
        paddingTop: insets.top + 8,
        paddingBottom: 12,
        paddingHorizontal: SPACING.base,
        flexDirection: 'row',
        alignItems: 'center',
        borderBottomWidth: 1,
        borderBottomColor: hex.border,
        backgroundColor: hex.surface,
      }}
    >
      <TouchableOpacity
        onPress={() => router.back()}
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: hex.elevated,
          alignItems: 'center',
          justifyContent: 'center',
          marginRight: 12,
        }}
        hitSlop={8}
        accessibilityLabel="Go back"
        accessibilityRole="button"
      >
        <FontAwesomeIcon icon={faChevronLeft} size={18} color={hex.text} />
      </TouchableOpacity>
      <Text
        style={{ flex: 1, fontSize: TYPOGRAPHY.screenTitle.fontSize, fontWeight: '700', color: hex.text }}
        numberOfLines={1}
        accessibilityRole="header"
      >
        {list ? `${list.emoji ? `${list.emoji} ` : ''}${list.name}` : 'List'}
      </Text>
      {list ? (
        <>
          {iconBtn(faPen, 'Rename list', () => setRenaming(true))}
          {iconBtn(
            faTrash,
            'Delete list',
            () =>
              confirmDeleteList(list.name, () => {
                router.back();
                dispatch(deleteList(list.id));
              }),
            { color: SEMANTIC.destructive }
          )}
        </>
      ) : null}
    </View>
  );

  if (!list) {
    return (
      <View style={{ flex: 1, backgroundColor: hex.bg }}>
        {header}
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40 }}>
          <Text style={{ color: hex.textSecondary, textAlign: 'center', marginBottom: 16 }}>This list no longer exists.</Text>
          <BrandButton label="Back" onPress={() => router.back()} />
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: hex.bg }}>
      {header}
      <FlatList
        data={visible}
        keyExtractor={(a) => `list-item-${a.malId}`}
        contentContainerStyle={{ padding: SPACING.base, paddingBottom: insets.bottom + 32 }}
        ListEmptyComponent={
          <Text style={{ color: hex.textSecondary, textAlign: 'center', marginTop: 48, fontSize: 14, lineHeight: 20 }}>
            {hiddenCount
              ? 'Only hidden titles are in this list.'
              : 'Nothing here yet. Open any anime and tap the list button to add it.'}
          </Text>
        }
        ListFooterComponent={
          hiddenCount > 0 ? (
            <TouchableOpacity
              onPress={() => setShowHidden((v) => !v)}
              accessibilityRole="button"
              style={{ alignSelf: 'center', paddingVertical: 14, paddingHorizontal: 16 }}
            >
              <Text style={{ color: hex.textTertiary, fontSize: 12, fontWeight: '600' }}>
                {showHidden ? 'Hide private titles' : `Show hidden (${hiddenCount})`}
              </Text>
            </TouchableOpacity>
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const title = dt(item);
          return (
            <TouchableOpacity
              onPress={() => router.push(`/(root)/anime/details/${item.malId}`)}
              activeOpacity={0.9}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: hex.surface,
                borderColor: hex.border,
                borderWidth: 1,
                borderRadius: RADIUS.card,
                overflow: 'hidden',
                marginBottom: 8,
                paddingVertical: 8,
                paddingRight: 4,
              }}
            >
              <ImageWithFallback
                source={{ uri: item.coverImage }}
                style={{ width: 56, height: 80, borderRadius: RADIUS.sm, marginRight: 12 }}
                resizeMode="cover"
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <SmartTitle title={title} maxLines={2} expandable={false} className="" textStyle={{ color: hex.text, fontWeight: '600', fontSize: 14 }} />
                {hidden.has(item.malId) ? (
                  <Text style={{ fontSize: 11, color: hex.textTertiary, marginTop: 4 }}>Hidden</Text>
                ) : null}
              </View>
              {iconBtn(faChevronUp, `Move ${title} up`, () => moveVisible(item.malId, -1), { disabled: index === 0 })}
              {iconBtn(faChevronDown, `Move ${title} down`, () => moveVisible(item.malId, 1), {
                disabled: index === visible.length - 1,
              })}
              {iconBtn(faXmark, `Remove ${title} from list`, () =>
                dispatch(removeFromList({ listId: list.id, malId: item.malId }))
              )}
            </TouchableOpacity>
          );
        }}
      />
      <ListNameDialog
        visible={renaming}
        title="Rename list"
        confirmLabel="Save"
        initialName={list.name}
        initialEmoji={list.emoji ?? ''}
        onCancel={() => setRenaming(false)}
        onSubmit={(name, emoji) => {
          dispatch(renameList({ id: list.id, name, emoji: emoji || null }));
          setRenaming(false);
        }}
      />
    </View>
  );
}
