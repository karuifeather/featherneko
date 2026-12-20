import React, { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faCheck, faPlus } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import { ACCENT } from '@/constants/colors';
import { RADIUS } from '@/constants/designTokens';
import { useThemeColors } from '@/hooks/useThemeColors';
import type { RootState } from '@/state/store';
import {
  addToList,
  cleanListName,
  createList,
  LIST_NAME_MAX,
  newListId,
  removeFromList,
  type CustomList,
  type ListAnime,
} from '@/state/customListsSlice';
import { selectHiddenMalIds } from '@/state/selectors';

const EMPTY_LISTS: CustomList[] = [];

interface Props {
  /** The series to add; null closes the sheet. */
  anime: ListAnime | null;
  onClose: () => void;
}

/** Bottom sheet: toggle the series in each custom list, or create a new list with it inline. */
export function AddToListSheet({ anime, onClose }: Props) {
  const dispatch = useDispatch();
  const { hex } = useThemeColors();
  const lists = useSelector((s: RootState) => s.customLists?.lists ?? EMPTY_LISTS);
  const hidden = useSelector(selectHiddenMalIds);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!anime) {
      setName('');
      setCreating(false);
    }
  }, [anime]);

  const toggle = (list: CustomList) => {
    if (!anime) return;
    Haptics.selectionAsync();
    if (list.itemIds.includes(anime.malId)) dispatch(removeFromList({ listId: list.id, malId: anime.malId }));
    else dispatch(addToList({ listId: list.id, anime }));
  };

  const create = () => {
    const clean = cleanListName(name);
    if (!anime || !clean) return;
    dispatch(createList({ id: newListId(), name: clean, anime }));
    setName('');
    setCreating(false);
  };

  return (
    <Modal visible={anime != null} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }} onPress={onClose}>
          <Pressable
            style={{
              backgroundColor: hex.surface,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              paddingTop: 8,
              paddingBottom: 24,
              maxHeight: '80%',
            }}
            onPress={() => {}}
          >
            <Text style={{ color: hex.textSecondary, fontSize: 13, paddingHorizontal: 20, paddingVertical: 10 }}>
              Add to list
            </Text>
            <ScrollView keyboardShouldPersistTaps="handled">
              {lists.length === 0 && !creating ? (
                <Text style={{ color: hex.textTertiary, fontSize: 14, paddingHorizontal: 20, paddingBottom: 8 }}>
                  No lists yet. Make one like &quot;Comfy rewatch&quot; or &quot;Watch with friends&quot;.
                </Text>
              ) : null}
              {lists.map((l) => {
                const inList = !!anime && l.itemIds.includes(anime.malId);
                return (
                  <TouchableOpacity
                    key={l.id}
                    onPress={() => toggle(l)}
                    style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14 }}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: inList }}
                    accessibilityLabel={l.name}
                  >
                    <Text style={{ color: hex.text, fontSize: 16, flex: 1 }} numberOfLines={1}>
                      {l.emoji ? `${l.emoji}  ` : ''}
                      {l.name}
                    </Text>
                    <Text style={{ color: hex.textTertiary, fontSize: 12, marginRight: 12 }}>
                      {/* Titles hidden on the watchlist stay out of the counts. */}
                      {l.itemIds.filter((m) => !hidden.has(m)).length}
                    </Text>
                    <View
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: 6,
                        borderWidth: 2,
                        borderColor: inList ? ACCENT.primary : hex.textTertiary,
                        backgroundColor: inList ? ACCENT.primary : 'transparent',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {inList ? <FontAwesomeIcon icon={faCheck} size={12} color="#fff" /> : null}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            {creating ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingTop: 8 }}>
                <TextInput
                  value={name}
                  onChangeText={setName}
                  placeholder="List name"
                  placeholderTextColor={hex.textTertiary}
                  autoFocus
                  maxLength={LIST_NAME_MAX}
                  returnKeyType="done"
                  onSubmitEditing={create}
                  accessibilityLabel="New list name"
                  style={{
                    flex: 1,
                    color: hex.text,
                    backgroundColor: hex.elevated,
                    borderRadius: RADIUS.button,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    fontSize: 15,
                  }}
                />
                <TouchableOpacity
                  onPress={create}
                  disabled={!cleanListName(name)}
                  style={{
                    paddingHorizontal: 16,
                    paddingVertical: 11,
                    borderRadius: RADIUS.button,
                    backgroundColor: ACCENT.primary,
                    opacity: cleanListName(name) ? 1 : 0.5,
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Create list"
                >
                  <Text style={{ color: '#fff', fontWeight: '700' }}>Create</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                onPress={() => setCreating(true)}
                style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14 }}
                accessibilityRole="button"
              >
                <FontAwesomeIcon icon={faPlus} size={14} color={ACCENT.primary} />
                <Text style={{ color: ACCENT.primary, fontSize: 16, fontWeight: '600', marginLeft: 10 }}>New list</Text>
              </TouchableOpacity>
            )}
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}
