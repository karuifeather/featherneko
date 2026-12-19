import React, { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import ErrorMessage from '@/components/error-message';
import { HeroSkeleton } from '@/components/ui/skeleton';
import { useShelfCardWidth } from '@/hooks/useShelfCardWidth';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import type { RootState } from '@/state/store';
import { VAULT_UI } from '@/vault/label';
import { RAIL_BASES, RAIL_TITLES, latestPerTitle, type RailId } from '@/vault/discover/rails';
import { VAULT_GENRES } from '@/vault/discover/taxonomy';
import { vaultProgressKey } from '@/state/vaultSlice';
import { useVaultPool } from '@/vault/ui/hooks';
import { VaultHero } from '@/vault/ui/hero';
import { VaultPoster, VaultShelf } from '@/vault/ui/cards';
import { vaultDetailHref, vaultGenreHref, vaultWatchHref } from '@/vault/ui/routes';
import { selectVaultTasteWeights } from '@/state/vaultSlice';

const RAIL_IDS: RailId[] = ['trending', 'popular', 'top', 'fresh'];

export default function VaultHome() {
  const router = useRouter();
  const { bg } = useThemeColors();
  const size = useShelfCardWidth();
  const vault = useSelector((s: RootState) => s.vault);
  const [refreshing, setRefreshing] = useState(false);

  const trending = useVaultPool({ ...RAIL_BASES.trending, page: 1, perPage: 14 });
  const popular = useVaultPool({ ...RAIL_BASES.popular, page: 1, perPage: 14 });
  const top = useVaultPool({ ...RAIL_BASES.top, page: 1, perPage: 14 });
  const fresh = useVaultPool({ ...RAIL_BASES.fresh, page: 1, perPage: 14 });
  const pools: Record<RailId, ReturnType<typeof useVaultPool>> = { trending, popular, top, fresh };

  // "For you": most-liked genre, only once there are likes (vault state only).
  const favGenre = useMemo(() => {
    const { genres } = selectVaultTasteWeights({ vault });
    const best = Object.entries(genres).sort((a, b) => b[1] - a[1])[0]?.[0];
    return best && VAULT_GENRES.includes(best) ? best : null;
  }, [vault]);
  const forYou = useVaultPool(favGenre ? { page: 1, perPage: 14, sort: 'POPULARITY_DESC', genreIn: [favGenre] } : null);

  const continueItems = useMemo(() => latestPerTitle(vault?.history ?? [], 12), [vault?.history]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    [trending, popular, top, fresh, forYou].forEach((p) => p.refetch());
    setTimeout(() => setRefreshing(false), 600);
  }, [trending, popular, top, fresh, forYou]);

  const allFailed = RAIL_IDS.every((id) => pools[id].error);
  const loadingFirst = trending.loading && trending.cards.length === 0;
  const heroItems = (trending.cards.length ? trending.cards : popular.cards).slice(0, 6);

  return (
    <ScrollView
      className={bg}
      contentContainerStyle={{ paddingBottom: 48 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[ACCENT.primary]} tintColor={ACCENT.primary} />}
    >
      {loadingFirst ? <HeroSkeleton /> : <VaultHero items={heroItems} />}
      {allFailed ? (
        <View className="px-4 pt-3 pb-1">
          <ErrorMessage message={VAULT_UI.loadFailed} onRetry={refresh} />
        </View>
      ) : null}
      {continueItems.length > 0 ? (
        <VaultShelf title={VAULT_UI.rails.continue}>
          {continueItems.map((h) => {
            const key = vaultProgressKey(h.anilistId, h.episodeNumber);
            const dur = vault?.durations[key];
            const ratio = dur ? Math.min(1, (vault?.progress[key] ?? h.position) / dur) : undefined;
            return (
              <VaultPoster
                key={h.anilistId}
                anilistId={h.anilistId}
                title={h.title}
                cover={h.cover}
                tag={`${VAULT_UI.library.episodeShort} ${h.episodeNumber}`}
                progress={ratio}
                width={size.width}
                height={size.height}
                onPress={() => router.push(vaultWatchHref(h.anilistId, h.episodeNumber))}
              />
            );
          })}
        </VaultShelf>
      ) : null}
      {favGenre ? (
        <VaultShelf
          title={`${VAULT_UI.rails.forYou}: ${favGenre}`}
          cards={forYou.cards}
          loading={forYou.loading}
          onSeeAll={() => router.push(vaultGenreHref(favGenre))}
        />
      ) : null}
      {loadingFirst
        ? RAIL_IDS.map((id) => <VaultShelf key={id} title={RAIL_TITLES[id]} loading />)
        : RAIL_IDS.map((id) => (
            <VaultShelf
              key={id}
              title={RAIL_TITLES[id]}
              cards={pools[id].cards}
              loading={pools[id].loading}
              onSeeAll={() => router.push(vaultGenreHref(id, 'list'))}
            />
          ))}
    </ScrollView>
  );
}
