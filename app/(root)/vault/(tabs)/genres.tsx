import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useThemeColors } from '@/hooks/useThemeColors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import { VAULT_UI } from '@/vault/label';
import { VAULT_BROWSE_GENRES, VAULT_TAG_SECTIONS } from '@/vault/discover/taxonomy';
import { useVaultPopularTags } from '@/vault/ui/hooks';
import { Chip } from '@/vault/ui/chrome';
import { vaultGenreHref } from '@/vault/ui/routes';

export default function VaultGenres() {
  const router = useRouter();
  const { bg, hex } = useThemeColors();
  const title = (t: string) => (
    <Text style={{ color: hex.text, fontSize: TYPOGRAPHY.sectionTitle.fontSize, fontWeight: TYPOGRAPHY.sectionTitle.fontWeight, paddingHorizontal: 16, marginBottom: 12 }}>{t}</Text>
  );
  const popular = useVaultPopularTags();
  const chips = (names: readonly string[], kind: 'tag' | 'genre') => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 16, gap: 8, marginBottom: 24 }}>
      {names.map((n) => (
        <Chip key={n} label={n} onPress={() => router.push(vaultGenreHref(n, kind))} a11y={`Browse ${n}`} />
      ))}
    </View>
  );
  return (
    <ScrollView className={bg} contentContainerStyle={{ paddingVertical: 16, paddingBottom: 48 }}>
      {popular.tags.length > 0 && (
        <>
          {title(VAULT_UI.genres.trending)}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 10, marginBottom: 28 }}>
            {popular.tags.map((t) => (
              <TouchableOpacity
                key={t}
                activeOpacity={0.8}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  router.push(vaultGenreHref(t, 'tag'));
                }}
                accessibilityRole="button"
                accessibilityLabel={`Browse ${t}`}
                style={{ paddingVertical: 22, paddingHorizontal: 18, borderRadius: RADIUS.card, backgroundColor: hex.elevated, borderWidth: 1, borderColor: hex.border }}
              >
                <Text style={{ color: hex.text, fontWeight: '700', fontSize: 15 }} numberOfLines={1}>{t}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </>
      )}
      {VAULT_TAG_SECTIONS.map((sec) => (
        <React.Fragment key={sec.id}>
          {title(VAULT_UI.genres.sections[sec.id as keyof typeof VAULT_UI.genres.sections] ?? sec.id)}
          {chips(sec.tags, 'tag')}
        </React.Fragment>
      ))}
      {title(VAULT_UI.genres.moreGenres)}
      {chips(VAULT_BROWSE_GENRES, 'genre')}
    </ScrollView>
  );
}
