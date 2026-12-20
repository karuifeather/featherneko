import React, { useState } from 'react';
import { View, Text, TouchableOpacity, TextInput } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faSearch, faSliders, faXmark } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';

export interface SearchBarProps {
  topInset: number;
  query: string;
  onChangeQuery: (q: string) => void;
  onSubmit: () => void;
  onClear: () => void;
  activeFilterCount: number;
  onOpenFilters: () => void;
}

/** Pinned search field with a clear button and the filters button (with active count badge). */
export function SearchBar({
  topInset,
  query,
  onChangeQuery,
  onSubmit,
  onClear,
  activeFilterCount,
  onOpenFilters,
}: SearchBarProps) {
  const { hex } = useThemeColors();
  const [isFocused, setIsFocused] = useState(false);

  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        zIndex: 10,
        paddingTop: topInset,
        paddingHorizontal: 16,
        paddingVertical: 10,
        backgroundColor: hex.surface,
        borderBottomWidth: 1,
        borderBottomColor: hex.border,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
      }}
    >
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          borderRadius: 12,
          paddingHorizontal: 14,
          height: 52,
          backgroundColor: hex.elevated,
          borderWidth: 1,
          borderColor: isFocused ? ACCENT.primary : hex.border,
        }}
      >
        <FontAwesomeIcon icon={faSearch} size={16} color={isFocused ? ACCENT.primary : hex.textTertiary} />
        <TextInput
          style={{ flex: 1, color: hex.text, marginLeft: 10, fontSize: 16 }}
          placeholder="Search anime by title..."
          placeholderTextColor={hex.textTertiary}
          value={query}
          onChangeText={onChangeQuery}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          onSubmitEditing={() => onSubmit()}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel="Search anime"
        />
        {query.length > 0 && (
          <TouchableOpacity
            onPress={onClear}
            hitSlop={10}
            accessibilityLabel="Clear search"
            accessibilityRole="button"
          >
            <FontAwesomeIcon icon={faXmark} size={16} color={hex.textTertiary} />
          </TouchableOpacity>
        )}
      </View>
      <TouchableOpacity
        onPress={onOpenFilters}
        style={{
          width: 52,
          height: 52,
          borderRadius: 12,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: activeFilterCount > 0 ? ACCENT.primary : hex.elevated,
          borderWidth: 1,
          borderColor: activeFilterCount > 0 ? ACCENT.primary : hex.border,
        }}
        accessibilityLabel={`Filters${activeFilterCount ? `, ${activeFilterCount} active` : ''}`}
        accessibilityRole="button"
      >
        <FontAwesomeIcon icon={faSliders} size={16} color={activeFilterCount > 0 ? '#fff' : hex.textSecondary} />
        {activeFilterCount > 0 && (
          <View
            style={{
              position: 'absolute',
              top: 4,
              right: 4,
              minWidth: 16,
              height: 16,
              borderRadius: 8,
              backgroundColor: '#fff',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontSize: 10, fontWeight: '800', color: ACCENT.primary }}>{activeFilterCount}</Text>
          </View>
        )}
      </TouchableOpacity>
    </View>
  );
}
