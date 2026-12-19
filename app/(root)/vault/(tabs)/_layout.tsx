import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft, faGear, faLock, faLockOpen } from '@fortawesome/free-solid-svg-icons';
import { PremiumTabNav } from '@/components/ui/premium-tab-nav';
import { useThemeColors } from '@/hooks/useThemeColors';
import { TYPOGRAPHY } from '@/constants/designTokens';
import { VAULT_LABEL, VAULT_PLAYBACK_SETTINGS_UI, VAULT_UI } from '@/vault/label';
import { vaultLock } from '@/vault/vaultLock';
import { useVaultLock } from '@/vault/useVaultLock';
import { pressLockIcon } from '@/vault/lockPolicy';

export const unstable_settings = { initialRouteName: 'index' };

const ORDER = [
  { name: 'index', label: VAULT_UI.tabs.home },
  { name: 'discover', label: VAULT_UI.tabs.discover },
  { name: 'search', label: VAULT_UI.tabs.search },
  { name: 'genres', label: VAULT_UI.tabs.genres },
  { name: 'library', label: VAULT_UI.tabs.library },
] as const;

/** Segmented top nav inside the vault (the app's bottom tab bar is not used here). */
function VaultTopNav({ state, descriptors }: { state: { index: number; routes: { key: string; name: string }[] }; descriptors: Record<string, { navigation: { navigate: (n: string) => void } }> }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { hex } = useThemeColors();
  const { unlocked } = useVaultLock();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/(root)/(tabs)/home' as never));
  const activeName = state.routes[state.index]?.name;
  const active = ORDER.find((o) => o.name === activeName)?.label ?? ORDER[0].label;
  return (
    <View style={{ backgroundColor: hex.surface, paddingTop: insets.top }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 }}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Go back" style={{ padding: 8 }}>
          <FontAwesomeIcon icon={faChevronLeft} size={18} color={hex.text} />
        </TouchableOpacity>
        <Text style={{ flex: 1, color: hex.text, fontSize: TYPOGRAPHY.screenTitle.fontSize, fontWeight: '700', marginLeft: 4 }}>{VAULT_LABEL}</Text>
        <TouchableOpacity onPress={() => router.push('/(root)/vault/settings' as never)} hitSlop={10} accessibilityRole="button" accessibilityLabel={VAULT_PLAYBACK_SETTINGS_UI.openA11y} style={{ padding: 8 }}>
          <FontAwesomeIcon icon={faGear} size={16} color={hex.textSecondary} />
        </TouchableOpacity>
        <TouchableOpacity onPress={() => void pressLockIcon(vaultLock, leave)} hitSlop={10} accessibilityRole="button" accessibilityLabel={unlocked ? 'Lock' : 'Unlock'} style={{ padding: 8 }}>
          <FontAwesomeIcon icon={unlocked ? faLockOpen : faLock} size={16} color={hex.textSecondary} />
        </TouchableOpacity>
      </View>
      <PremiumTabNav
        tabs={ORDER.map((o) => o.label)}
        activeTab={active}
        onTabPress={(label) => {
          const target = ORDER.find((o) => o.label === label);
          if (target && target.name !== activeName) descriptors[state.routes[state.index].key]?.navigation.navigate(target.name);
        }}
      />
    </View>
  );
}

export default function VaultTabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <VaultTopNav state={props.state as never} descriptors={props.descriptors as never} />}
      screenOptions={{ headerShown: false, tabBarPosition: 'top' }}
    >
      {ORDER.map((o) => (
        <Tabs.Screen key={o.name} name={o.name} options={{ title: o.label }} />
      ))}
    </Tabs>
  );
}
