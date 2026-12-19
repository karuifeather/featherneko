import { useMemo } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { FontAwesome } from '@expo/vector-icons';
import { useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import { selectUnreadCount } from '@/state/notificationsSlice';
import { ACCENT } from '@/constants/colors';

/** Bell button with unread badge; opens the in-app notifications inbox. */
export function NotificationBell({
  size = 40,
  iconColor = ACCENT.primary,
  backgroundColor,
  borderColor,
}: {
  size?: number;
  iconColor?: string;
  backgroundColor?: string;
  borderColor?: string;
}) {
  const router = useRouter();
  const rawUnread = useSelector((s: RootState) => selectUnreadCount(s));
  const items = useSelector((s: RootState) => s.notifications?.items);
  const watchlist = useSelector((s: RootState) => s.watchlist?.items);
  // The inbox hides entries for hidden titles, so the badge must not count them either.
  const unread = useMemo(() => {
    const hidden = new Set((watchlist ?? []).filter((i) => i.hidden).map((i) => i.malId));
    if (hidden.size === 0) return rawUnread;
    return (items ?? []).filter((i) => !i.read && !hidden.has(i.malId)).length;
  }, [rawUnread, items, watchlist]);
  return (
    <TouchableOpacity
      onPress={() => router.push('/(root)/notifications')}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor,
        borderWidth: borderColor ? 1 : 0,
        borderColor,
        alignItems: 'center',
        justifyContent: 'center',
      }}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityLabel={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
      accessibilityRole="button"
    >
      <FontAwesome name={unread > 0 ? 'bell' : 'bell-o'} size={16} color={iconColor} />
      {unread > 0 ? (
        <View
          style={{
            position: 'absolute',
            top: -2,
            right: -2,
            minWidth: 16,
            height: 16,
            borderRadius: 8,
            paddingHorizontal: 4,
            backgroundColor: '#e5484d',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>
            {unread > 9 ? '9+' : unread}
          </Text>
        </View>
      ) : null}
    </TouchableOpacity>
  );
}

export default NotificationBell;
