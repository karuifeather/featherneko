import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { anilistGraphql } from '@/cache/anilistGraphql';
import { useCachedQuery } from '@/cache/query/useCachedQuery';
import { cachedQuery } from '@/cache/query/cachedQuery';
import { useSelectedAnime } from '@/context/anime-provider';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { ACCENT } from '@/constants/colors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import {
  buildRelatedSections,
  formatLabel,
  relationLabel,
  walkFranchiseChain,
  type RelatedItem,
  type RelationEdge,
  type RelationNode,
} from '@/utils/animeRelations';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';

const RELATIONS_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: ANIME) {
      relations {
        edges {
          relationType(version: 2)
          node {
            id idMal type format status
            title { english romaji }
            coverImage { large }
            startDate { year month day }
          }
        }
      }
    }
  }
`;

async function fetchRelationEdges(anilistId: number, ctx: { animeStatus?: string }): Promise<RelationEdge[]> {
  const edges = await cachedQuery<RelationEdge[]>(
    'ANILIST_RECOMMENDATIONS',
    `relations:${anilistId}`,
    async () => {
      const res = await anilistGraphql<{ data?: { Media?: { relations?: { edges?: RelationEdge[] } } } }>(
        RELATIONS_QUERY,
        { id: anilistId },
        'ANILIST_RECOMMENDATIONS'
      );
      return res?.data?.Media?.relations?.edges ?? [];
    },
    ctx
  );
  return edges ?? [];
}

const CARD_W = 104;
const CARD_H = 146;

function Row({ title, items }: { title: string; items: RelatedItem[] }) {
  const router = useRouter();
  const { hex } = useThemeColors();
  const dt = useDisplayTitle();
  return (
    <View style={{ marginBottom: 16 }}>
      <Text
        style={{
          fontSize: TYPOGRAPHY.cardTitle.fontSize,
          fontWeight: '600',
          color: hex.text,
          marginBottom: 8,
          paddingHorizontal: 16,
        }}
      >
        {title}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 10 }}>
        {items.map((it) => {
          const canOpen = !it.isCurrent && it.malId != null;
          const meta = [it.isCurrent ? 'Viewing' : relationLabel(it.relationType), formatLabel(it.format), it.year]
            .filter(Boolean)
            .join(' · ');
          return (
            <TouchableOpacity
              key={it.anilistId}
              disabled={!canOpen}
              activeOpacity={0.85}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                router.push(`/(root)/anime/details/${it.malId}`);
              }}
              style={{ width: CARD_W, opacity: it.malId == null && !it.isCurrent ? 0.5 : 1 }}
              accessibilityRole={canOpen ? 'button' : undefined}
              accessibilityLabel={`${dt(it)}. ${meta}.${canOpen ? ' Double tap to open.' : ''}`}
            >
              <ImageWithFallback
                source={{ uri: it.cover ?? '' }}
                style={{
                  width: CARD_W,
                  height: CARD_H,
                  borderRadius: RADIUS.poster,
                  borderWidth: it.isCurrent ? 2 : 0,
                  borderColor: ACCENT.primary,
                }}
                resizeMode="cover"
                fadeInDuration={250}
              />
              <Text
                numberOfLines={2}
                style={{ color: it.isCurrent ? ACCENT.primary : hex.text, fontSize: 13, fontWeight: '600', marginTop: 6 }}
              >
                {dt(it)}
              </Text>
              <Text numberOfLines={1} style={{ color: hex.textSecondary, fontSize: 11, marginTop: 2 }}>
                {meta}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** Seasons / sequels / prequels (timeline) plus side stories, spin-offs and movies. Renders nothing when empty. */
const RelatedAnimeSection: React.FC = () => {
  const { selectedAnime } = useSelectedAnime();
  const a = selectedAnime as (RelationNode & { id?: number }) | null | undefined;
  const anilistId = a?.id ?? null;
  const ctx = React.useMemo(() => ({ animeStatus: a?.status ?? undefined }), [a?.status]);

  // Stored under the recommendations policy (same freshness profile) with a distinct key.
  const { data } = useCachedQuery<RelationEdge[]>(
    'ANILIST_RECOMMENDATIONS',
    anilistId != null ? `relations:${anilistId}` : null,
    async () => {
      const res = await anilistGraphql<{ data?: { Media?: { relations?: { edges?: RelationEdge[] } } } }>(
        RELATIONS_QUERY,
        { id: anilistId },
        'ANILIST_RECOMMENDATIONS'
      );
      return res?.data?.Media?.relations?.edges ?? [];
    },
    ctx
  );

  // Walk the full PREQUEL/SEQUEL chain (bounded; per-id responses are cached by cachedQuery).
  const [chain, setChain] = React.useState<{ id: number; edges: RelationEdge[] } | null>(null);
  React.useEffect(() => {
    if (anilistId == null || !data) return;
    let cancelled = false;
    walkFranchiseChain(anilistId, data, (id) => fetchRelationEdges(id, ctx))
      .then((edges) => {
        if (!cancelled) setChain({ id: anilistId, edges });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [anilistId, data, ctx]);
  const merged = React.useMemo(
    () => (chain && chain.id === anilistId ? [...(data ?? []), ...chain.edges] : data),
    [data, chain, anilistId]
  );

  const sections = React.useMemo(
    () => buildRelatedSections(merged, a && a.id != null ? { ...a, type: 'ANIME' } : null),
    [merged, a]
  );
  if (!sections.timeline.length && !sections.others.length) return null;
  return (
    <View style={{ marginBottom: 16 }}>
      {sections.timeline.length > 0 && <Row title="Seasons & sequels" items={sections.timeline} />}
      {sections.others.length > 0 && <Row title="Related" items={sections.others} />}
    </View>
  );
};

export default RelatedAnimeSection;
