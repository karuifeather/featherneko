import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { TranslucentTabBar } from '@/components/translucent-tab-bar';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';

/** Keep Home the landing tab now that `discover` sorts before it. */
export const unstable_settings = { initialRouteName: 'home' };

export default function TabLayout() {
  const { hex } = useThemeColors();

  return (
    <Tabs
      tabBar={(props) => <TranslucentTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        // Keep off-screen tabs out of the view tree so screen readers don't reach them.
        freezeOnBlur: true,
        tabBarStyle: {
          position: 'absolute',
          backgroundColor: 'transparent',
          borderTopWidth: 0,
          elevation: 0,
          shadowOpacity: 0,
          paddingTop: 8,
        },
        tabBarActiveTintColor: ACCENT.primary,
        tabBarInactiveTintColor: hex.tabBarInactive,
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: 'Home',
          tabBarAccessibilityLabel: 'Home',
          tabBarIcon: ({ color, size }) => (
            <Ionicons accessible={false} importantForAccessibility="no" accessibilityElementsHidden name="home" size={size} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="discover"
        options={{
          title: 'Discover',
          tabBarAccessibilityLabel: 'Discover',
          tabBarIcon: ({ color, size }) => (
            <Ionicons accessible={false} importantForAccessibility="no" accessibilityElementsHidden name="compass" size={size} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          title: 'Search',
          tabBarAccessibilityLabel: 'Search',
          tabBarIcon: ({ color, size }) => (
            <Ionicons accessible={false} importantForAccessibility="no" accessibilityElementsHidden name="search" size={size} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="watchlist"
        options={{
          title: 'Watchlist',
          tabBarAccessibilityLabel: 'Watchlist',
          tabBarIcon: ({ color, size }) => (
            <Ionicons accessible={false} importantForAccessibility="no" accessibilityElementsHidden name="bookmark" size={size} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarAccessibilityLabel: 'Settings',
          tabBarIcon: ({ color, size }) => (
            <Ionicons accessible={false} importantForAccessibility="no" accessibilityElementsHidden name="settings" size={size} color={color as string} />
          ),
        }}
      />
    </Tabs>
  );
}
