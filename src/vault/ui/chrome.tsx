import React from 'react';
import { ActivityIndicator, FlatList, ScrollView, Text, TouchableOpacity, View, type FlatListProps } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import ErrorMessage from '@/components/error-message';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS, SPACING, TYPOGRAPHY } from '@/constants/designTokens';
import { VAULT_UI } from '../label';
import type { VaultCard } from '../types';
import { GridSkeleton, VaultGridCell } from './cards';

/** Back + title bar (same as the main app's list screens). */
export function VaultHeader({ title, right }: { title: string; right?: React.ReactNode }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { hex } = useThemeColors();
  return (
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
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          router.back();
        }}
        style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: hex.elevated, alignItems: 'center', justifyContent: 'center', marginRight: 12 }}
        hitSlop={8}
        accessibilityLabel="Go back"
        accessibilityRole="button"
      >
        <FontAwesomeIcon icon={faChevronLeft} size={18} color={hex.text} />
      </TouchableOpacity>
      <Text style={{ flex: 1, fontSize: TYPOGRAPHY.screenTitle.fontSize, fontWeight: '700', color: hex.text }} numberOfLines={1}>
        {title}
      </Text>
      {right}
    </View>
  );
}

export function Chip({
  label, active, onPress, a11y,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
  a11y?: string;
}) {
  const { hex } = useThemeColors();
  return (
    <TouchableOpacity
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ selected: !!active }}
      style={{
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: RADIUS.pill,
        backgroundColor: active ? ACCENT.primary : hex.elevated,
        borderWidth: 1,
        borderColor: active ? ACCENT.primary : hex.border,
        minHeight: 36,
        justifyContent: 'center',
      }}
    >
      <Text style={{ fontSize: TYPOGRAPHY.pillLabel.fontSize, fontWeight: '600', color: active ? ACCENT.primaryForeground : hex.textSecondary }}>{label}</Text>
    </TouchableOpacity>
  );
}

export function ChipRow({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
      {children}
    </ScrollView>
  );
}

export function EmptyState({ message }: { message: string }) {
  const { hex } = useThemeColors();
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', padding: 32 }}>
      <Text style={{ color: hex.textSecondary, fontSize: 15, textAlign: 'center' }}>{message}</Text>
    </View>
  );
}

/** Paginated 3-column poster grid with skeleton, error, empty and footer states. */
export function VaultGrid({
  items, loading, loadingMore, error, onEnd, onRetry, onRefresh, header, emptyText, bottomPad = 24,
}: {
  items: VaultCard[];
  loading: boolean;
  loadingMore: boolean;
  error: boolean;
  onEnd: () => void;
  onRetry: () => void;
  onRefresh?: () => void;
  header?: React.ReactElement | null;
  emptyText?: string;
  bottomPad?: number;
}) {
  const { hex } = useThemeColors();
  const props: Partial<FlatListProps<VaultCard>> = onRefresh ? { onRefresh, refreshing: false } : {};
  return (
    <FlatList
      data={items}
      keyExtractor={(c) => String(c.anilistId)}
      numColumns={3}
      columnWrapperStyle={{ justifyContent: 'space-between', paddingHorizontal: 16 }}
      renderItem={({ item }) => <VaultGridCell card={item} />}
      ListHeaderComponent={header ?? undefined}
      ListEmptyComponent={
        loading ? <GridSkeleton /> : error ? (
          <View style={{ padding: 16 }}>
            <ErrorMessage message={VAULT_UI.loadFailed} onRetry={onRetry} />
          </View>
        ) : (
          <EmptyState message={emptyText ?? VAULT_UI.noResults} />
        )
      }
      ListFooterComponent={
        loadingMore ? <ActivityIndicator color={ACCENT.primary} style={{ margin: 16 }} /> : error && items.length > 0 ? (
          <View style={{ padding: 16 }}>
            <ErrorMessage message={VAULT_UI.loadFailed} onRetry={onRetry} />
          </View>
        ) : undefined
      }
      onEndReachedThreshold={0.6}
      onEndReached={onEnd}
      contentContainerStyle={{ paddingTop: 12, paddingBottom: bottomPad }}
      style={{ backgroundColor: hex.bg }}
      keyboardShouldPersistTaps="handled"
      {...props}
    />
  );
}
