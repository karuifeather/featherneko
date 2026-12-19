import React from 'react';
import { ActivityIndicator, FlatList, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faArrowLeft } from '@fortawesome/free-solid-svg-icons';
import { anilistGraphql } from '@/cache/anilistGraphql';
import { useCachedQuery } from '@/cache/query/useCachedQuery';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { ACCENT } from '@/constants/colors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import { characterDescriptionToBBCode, mergeVoiceActors, type VoiceActor } from '@/utils/characters';
import { parseBBCode, RichContentRenderer } from '@/content/rich-text';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';

interface CharacterDetail {
  id: number;
  name: { full: string; native?: string | null; alternative?: string[] | null };
  image?: { large?: string | null } | null;
  description?: string | null;
  gender?: string | null;
  age?: string | null;
  favourites?: number | null;
  media?: {
    edges?: {
      characterRole?: string | null;
      voiceActors?: VoiceActor[] | null;
      node: {
        id: number;
        idMal: number | null;
        title: { english?: string | null; romaji?: string | null };
        coverImage?: { large?: string | null } | null;
      };
    }[];
  } | null;
}

const CHARACTER_QUERY = `
  query ($id: Int) {
    Character(id: $id) {
      id
      name { full native alternative }
      image { large }
      description(asHtml: false)
      gender
      age
      favourites
      media(type: ANIME, sort: POPULARITY_DESC, perPage: 15) {
        edges {
          characterRole
          voiceActors { id name { full } image { large } languageV2 }
          node { id idMal title { english romaji } coverImage { large } }
        }
      }
    }
  }
`;

export default function CharacterScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { bg, hex } = useThemeColors();
  const dt = useDisplayTitle();
  const charId = id ? Number(id) : null;

  // Character data barely changes: reuse the characters policy (long TTL) under a distinct key.
  const { data, isLoading, error, refetch } = useCachedQuery<CharacterDetail>(
    'ANILIST_CHARACTERS',
    charId != null && Number.isFinite(charId) ? `char:${charId}` : null,
    async () => {
      const res = await anilistGraphql<{ data?: { Character?: CharacterDetail } }>(
        CHARACTER_QUERY,
        { id: charId },
        'ANILIST_CHARACTERS'
      );
      const c = res?.data?.Character;
      if (!c) throw new Error('Character not found');
      return c;
    }
  );

  const edges = data?.media?.edges ?? [];
  const vas = React.useMemo(() => mergeVoiceActors(edges.map((e) => e.voiceActors)), [edges]);
  const desc = React.useMemo(() => parseBBCode(characterDescriptionToBBCode(data?.description)), [data?.description]);
  const facts = [data?.gender, data?.age ? `Age ${data.age}` : null].filter(Boolean).join(' · ');

  return (
    <View className={`flex-1 ${bg}`} style={{ paddingTop: insets.top }}>
      <TouchableOpacity
        onPress={() => router.back()}
        accessibilityRole="button"
        accessibilityLabel="Go back"
        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: 8 }}
      >
        <FontAwesomeIcon icon={faArrowLeft} size={18} color={hex.text} />
      </TouchableOpacity>
      {isLoading && !data ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size="large" color={ACCENT.primary} />
        </View>
      ) : !data ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Text style={{ color: hex.textSecondary, textAlign: 'center' }}>
            {error ? 'Failed to load this character.' : 'Character not found.'}
          </Text>
          <TouchableOpacity
            onPress={() => refetch(true)}
            style={{ marginTop: 16, minHeight: 44, paddingHorizontal: 20, justifyContent: 'center', borderRadius: 22, backgroundColor: ACCENT.primary }}
            accessibilityRole="button"
            accessibilityLabel="Retry loading character"
          >
            <Text style={{ color: ACCENT.primaryForeground, fontWeight: '600' }}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32 }}>
          <View style={{ flexDirection: 'row', gap: 14 }}>
            <ImageWithFallback
              source={{ uri: data.image?.large ?? '' }}
              style={{ width: 120, height: 170, borderRadius: RADIUS.poster }}
              resizeMode="cover"
            />
            <View style={{ flex: 1 }}>
              <Text style={{ color: hex.text, fontSize: 22, fontWeight: '700' }}>{data.name.full}</Text>
              {data.name.native ? (
                <Text style={{ color: hex.textSecondary, fontSize: 14, marginTop: 2 }}>{data.name.native}</Text>
              ) : null}
              {facts ? <Text style={{ color: hex.textSecondary, fontSize: 13, marginTop: 8 }}>{facts}</Text> : null}
              {data.favourites ? (
                <Text style={{ color: hex.textSecondary, fontSize: 13, marginTop: 4 }}>
                  {data.favourites.toLocaleString()} favorites
                </Text>
              ) : null}
            </View>
          </View>

          {desc.children.length > 0 ? (
            <View style={{ marginTop: 20 }}>
              <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text, marginBottom: 6 }}>
                About
              </Text>
              <RichContentRenderer ast={desc} />
            </View>
          ) : null}

          {vas.length > 0 ? (
            <View style={{ marginTop: 20 }}>
              <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text, marginBottom: 8 }}>
                Voice actors
              </Text>
              {vas.map((v) => (
                <View key={v.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                  <ImageWithFallback
                    source={{ uri: v.image?.large ?? '' }}
                    style={{ width: 40, height: 40, borderRadius: 20 }}
                    resizeMode="cover"
                    fadeInDuration={0}
                  />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ color: hex.text, fontSize: 14, fontWeight: '500' }}>
                      {v.name.full}
                    </Text>
                    <Text style={{ color: hex.textSecondary, fontSize: 12 }}>{v.languageV2 ?? ''}</Text>
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          {edges.length > 0 ? (
            <View style={{ marginTop: 12 }}>
              <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text, marginBottom: 8 }}>
                Appears in
              </Text>
              <FlatList
                horizontal
                data={edges}
                keyExtractor={(e) => String(e.node.id)}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 10 }}
                renderItem={({ item: e }) => {
                  const title = dt(e.node.title, 'Unknown title');
                  const canOpen = e.node.idMal != null;
                  return (
                    <TouchableOpacity
                      disabled={!canOpen}
                      activeOpacity={0.85}
                      onPress={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        router.push(`/(root)/anime/details/${e.node.idMal}`);
                      }}
                      style={{ width: 100, opacity: canOpen ? 1 : 0.5 }}
                      accessibilityRole={canOpen ? 'button' : undefined}
                      accessibilityLabel={`${title}${canOpen ? '. Double tap to open.' : ''}`}
                    >
                      <ImageWithFallback
                        source={{ uri: e.node.coverImage?.large ?? '' }}
                        style={{ width: 100, height: 140, borderRadius: RADIUS.poster }}
                        resizeMode="cover"
                        fadeInDuration={250}
                      />
                      <Text numberOfLines={2} style={{ color: hex.text, fontSize: 13, fontWeight: '600', marginTop: 6 }}>
                        {title}
                      </Text>
                    </TouchableOpacity>
                  );
                }}
              />
            </View>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}
