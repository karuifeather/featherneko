import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useThemeColors } from '@/hooks/useThemeColors';
import { VAULT_UI } from '@/vault/label';
import { RAIL_BASES, RAIL_TITLES, isRailId } from '@/vault/discover/rails';
import { VAULT_SORTS } from '@/vault/discover/taxonomy';
import type { VaultSort } from '@/vault/types';
import { useVaultInfinite } from '@/vault/ui/hooks';
import { Chip, ChipRow, VaultGrid, VaultHeader } from '@/vault/ui/chrome';

/** Paginated browse for one genre, one tag, or a home rail ("See all"). */
export default function VaultGenreScreen() {
  const { genre, kind } = useLocalSearchParams<{ genre?: string; kind?: string }>();
  const { bg } = useThemeColors();
  const name = decodeURIComponent(String(genre ?? ''));
  const [sort, setSort] = useState<VaultSort>('POPULARITY_DESC');

  const rail = kind === 'list' && isRailId(name) ? name : null;
  const base = useMemo(() => {
    if (rail) return { ...RAIL_BASES[rail], perPage: 24 };
    if (!name) return null;
    return {
      sort,
      perPage: 24,
      ...(kind === 'tag' ? { tagIn: [name] } : { genreIn: [name] }),
    };
  }, [rail, name, kind, sort]);
  const list = useVaultInfinite(base);

  const header = !rail ? (
    <View style={{ paddingTop: 12 }}>
      <ChipRow>
        {VAULT_SORTS.map((s) => (
          <Chip key={s} label={VAULT_UI.sort[s]} active={sort === s} onPress={() => setSort(s)} />
        ))}
      </ChipRow>
    </View>
  ) : null;

  return (
    <View className={`flex-1 ${bg}`}>
      <VaultHeader title={rail ? RAIL_TITLES[rail] : name} />
      <VaultGrid
        items={list.items}
        loading={list.loading}
        loadingMore={list.loadingMore}
        error={list.error}
        onEnd={list.loadMore}
        onRetry={list.retry}
        onRefresh={list.refresh}
        header={header}
      />
    </View>
  );
}
