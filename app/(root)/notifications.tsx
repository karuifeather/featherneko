import React from 'react';
import { View, Text, FlatList, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { FontAwesome } from '@expo/vector-icons';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import {
  clearNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  removeNotification,
  type InboxItem,
} from '@/state/notificationsSlice';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { useThemeColors } from '@/hooks/useThemeColors';
import { SPACING, TYPOGRAPHY } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';

function timeAgo(ms: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export default function NotificationsScreen() {
  const router = useRouter();
  const dispatch = useDispatch();
  const { hex } = useThemeColors();
  const dt = useDisplayTitle();
  const insets = useSafeAreaInsets();
  const allItems = useSelector((s: RootState) => s.notifications?.items ?? []);
  const watchlistItems = useSelector((s: RootState) => s.watchlist?.items);
  const items = React.useMemo(() => {
    const hidden = new Set((watchlistItems ?? []).filter((i) => i.hidden).map((i) => i.malId));
    return hidden.size ? allItems.filter((i) => !hidden.has(i.malId)) : allItems;
  }, [allItems, watchlistItems]);
  const hasUnread = items.some((i) => !i.read);

  const open = (i: InboxItem) => {
    dispatch(markNotificationRead(i.id));
    router.push(`/(root)/anime/details/${i.malId}`);
  };

  return (
    <View style={{ flex: 1, backgroundColor: hex.bg }}>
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
        <Text style={{ fontSize: TYPOGRAPHY.screenTitle.fontSize, fontWeight: '700', color: hex.text }}>
          Notifications
        </Text>
      </View>
      <FlatList
        data={items}
        keyExtractor={(i) => i.id}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: 40, flexGrow: 1 }}
        ListHeaderComponent={
          items.length ? (
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 16, paddingHorizontal: 16, paddingBottom: 8 }}>
              {hasUnread ? (
                <TouchableOpacity onPress={() => dispatch(markAllNotificationsRead())} accessibilityRole="button">
                  <Text style={{ color: ACCENT.primary, fontWeight: '600' }}>Mark all read</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity onPress={() => dispatch(clearNotifications())} accessibilityRole="button">
                <Text style={{ color: hex.textSecondary, fontWeight: '600' }}>Clear all</Text>
              </TouchableOpacity>
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, gap: 12 }}>
            <FontAwesome name="bell-o" size={36} color={ACCENT.primary} />
            <Text style={{ color: hex.text, fontSize: 18, fontWeight: '700' }}>No notifications yet</Text>
            <Text style={{ color: hex.textSecondary, textAlign: 'center', lineHeight: 22 }}>
              When a new episode airs for anime you're watching or plan to watch, it shows up here.
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            onPress={() => open(item)}
            onLongPress={() => dispatch(removeNotification(item.id))}
            accessibilityRole="button"
            accessibilityLabel={`${dt(item)} episode ${item.episode} is out${item.read ? '' : ', unread'}`}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingHorizontal: 16,
              paddingVertical: 12,
              backgroundColor: item.read ? 'transparent' : 'rgba(74,124,124,0.14)',
              borderBottomWidth: 1,
              borderBottomColor: hex.border,
            }}
          >
            <ImageWithFallback
              source={{ uri: item.coverImage ?? '' }}
              style={{ width: 48, height: 68, borderRadius: 6, backgroundColor: hex.elevated }}
            />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={2} style={{ color: hex.text, fontWeight: item.read ? '500' : '700', fontSize: 15 }}>
                {dt(item)}
              </Text>
              <Text style={{ color: hex.textSecondary, marginTop: 2 }}>Episode {item.episode} is out</Text>
              <Text style={{ color: hex.textTertiary, marginTop: 2, fontSize: 12 }}>{timeAgo(item.createdAt)}</Text>
            </View>
            {!item.read ? (
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: '#e5484d' }} />
            ) : null}
          </TouchableOpacity>
        )}
      />
    </View>
  );
}
