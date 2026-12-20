import React from 'react';
import { StyleSheet, View } from 'react-native';
import { SelectedAnimeProvider } from '@/context/anime-provider';
import EpisodeProvider from '@/context/episode-provider';
import { PlayerSessionProvider, usePlayerSession } from '@/context/player-session';
import { useThemeColors } from '@/hooks/useThemeColors';
import { A11yFocusLayout } from '@/components/a11y-focus-layout';
import PlayerHost from '@/components/player-host';
import { Redirect, Stack, useSegments } from 'expo-router';
import { useSelector } from 'react-redux';
import type { RootState } from '@/state/store';

// A deep link (featherneko://anime/details/<id>) can open a nested screen on cold start; keep the
// tabs underneath it so back lands on Home instead of closing the app.
export const unstable_settings = { initialRouteName: '(tabs)' };

/** Mini player card height (76) + its 8px gap above the bottom inset + a little air. */
const MINI_PLAYER_RESERVE = 88;

/**
 * On non-tab screens the mini player floats over the bottom of the page and hid the last list row.
 * Shrink the stack by the mini player's footprint while it is showing so content ends above it.
 * (Tab screens already end above the tab bar, which the mini player sits on.)
 */
function MiniPlayerSafeStack({ children }: { children: React.ReactNode }) {
  const { expanded, session } = usePlayerSession();
  const segments = useSegments() as string[];
  const { hex } = useThemeColors();
  const onTabs = segments.includes('(tabs)');
  const reserve = session && !expanded && !onTabs ? MINI_PLAYER_RESERVE : 0;
  return (
    <View
      style={[
        styles.root,
        {
          paddingBottom: reserve,
          backgroundColor: reserve ? hex.bg : undefined,
        },
      ]}
    >
      {children}
    </View>
  );
}

/** Root (main app) layout. No SafeAreaView here — content can render edge-to-edge;
 * individual screens/header/tab bar apply safe-area insets where needed. */
export default function RootLayout() {
  // Deep links skip app/index.tsx; send people who never finished onboarding there first.
  const hasSeenOnboarding = useSelector((s: RootState) => s.user?.hasSeenOnboarding === true);
  if (!hasSeenOnboarding) return <Redirect href="/onboarding" />;
  return (
    <SelectedAnimeProvider>
      <EpisodeProvider>
        <PlayerSessionProvider>
          <View style={styles.root}>
            <MiniPlayerSafeStack>
              <Stack
                screenLayout={({ navigation, children }) => (
                  <A11yFocusLayout navigation={navigation as never}>{children}</A11yFocusLayout>
                )}
                screenOptions={{
                  headerShown: false,
                  // Screens covered by a pushed screen are frozen/detached, so TalkBack/VoiceOver can't reach them.
                  freezeOnBlur: true,
                  animation: 'slide_from_right',
                  gestureEnabled: true,
                  contentStyle: { backgroundColor: 'transparent' },
                }}
              >
                <Stack.Screen name="(tabs)" />
                {/* The watch UI is an overlay owned by <PlayerHost />; the route is just its trigger.
                    Singular: opening it again moves the one existing instance to the top (new params)
                    instead of stacking watch screens that back would re-focus. */}
                <Stack.Screen
                  name="anime/watch-episode"
                  dangerouslySingular
                  options={{ animation: 'none', gestureEnabled: false }}
                />
              </Stack>
            </MiniPlayerSafeStack>
            <PlayerHost />
          </View>
        </PlayerSessionProvider>
      </EpisodeProvider>
    </SelectedAnimeProvider>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
