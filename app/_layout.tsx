import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { cleanupPersistentCache } from '@/cache/persistent/eviction';
import { initCache } from '@/cache';
import { ensureLocalServerStarted } from '@/utils/localServer';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import store, { persistor } from '@/state/store';
import { Stack } from 'expo-router';
import EpisodeAlertsSync from '@/components/episode-alerts-sync';
import UpdatePrompt from '@/components/update-prompt';
import { Provider } from 'react-redux';
import { PersistGate } from 'redux-persist/integration/react';
import ThemeAwareSystemBars, {
  ThemeAwareBackground,
} from '@/components/theme-aware-system-bars';

export default function RootLayout() {
  useEffect(() => {
    initCache().catch(() => {});
    if (Platform.OS === 'android') {
      ensureLocalServerStarted().catch(() => {});
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        cleanupPersistentCache().catch(() => {});
        if (Platform.OS === 'android') {
          ensureLocalServerStarted().catch(() => {});
        }
      }
    });
    return () => sub.remove();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Provider store={store}>
        <PersistGate loading={null} persistor={persistor}>
          <SafeAreaProvider>
            <EpisodeAlertsSync />
            <UpdatePrompt />
            <ThemeAwareBackground>
              <ThemeAwareSystemBars />
              <Stack
                screenOptions={{
                  freezeOnBlur: true,
                  contentStyle: { backgroundColor: 'transparent' },
                }}
              >
                <Stack.Screen name="(root)" options={{ headerShown: false }} />
                <Stack.Screen name="onboarding" options={{ headerShown: false }} />
              </Stack>
            </ThemeAwareBackground>
          </SafeAreaProvider>
        </PersistGate>
      </Provider>
    </GestureHandlerRootView>
  );
}
