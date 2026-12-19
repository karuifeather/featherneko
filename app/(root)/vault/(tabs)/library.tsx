import React, { useMemo, useState } from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDispatch, useSelector } from 'react-redux';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import type { RootState } from '@/state/store';
import {
  clearVaultHistory, removeFromVaultWatchlist, removeVaultHistory, selectVaultHidden, undismissVaultTitle, vaultProgressKey, type VaultWatchStatus,
} from '@/state/vaultSlice';
import { VAULT_UI } from '@/vault/label';
import { Chip, ChipRow, EmptyState } from '@/vault/ui/chrome';
import { vaultDetailHref, vaultWatchHref } from '@/vault/ui/routes';

type Tab = 'all' | VaultWatchStatus | 'history' | 'hidden';
const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: VAULT_UI.library.all },
  { id: 'watching', label: VAULT_UI.library.watching },
  { id: 'plan', label: VAULT_UI.library.plan },
  { id: 'completed', label: VAULT_UI.library.completed },
  { id: 'dropped', label: VAULT_UI.library.dropped },
  { id: 'history', label: VAULT_UI.library.history },
  { id: 'hidden', label: VAULT_UI.library.hidden },
];

export default function VaultLibrary() {
  const router = useRouter();
  const dispatch = useDispatch();
  const { bg, hex } = useThemeColors();
  const vault = useSelector((s: RootState) => s.vault);
  const [tab, setTab] = useState<Tab>('all');

  const hidden = useMemo(() => selectVaultHidden({ vault }), [vault]);

  const rows = useMemo(() => {
    if (tab === 'history' || tab === 'hidden') return [];
    const items = vault?.watchlist ?? [];
    return tab === 'all' ? items : items.filter((i) => i.status === tab);
  }, [vault?.watchlist, tab]);

  const row = (opts: { id: string; cover: string; title: string; sub: string; progress?: number; onPress: () => void; onRemove: () => void; removeLabel?: string }) => (
    <TouchableOpacity
      onPress={opts.onPress}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityLabel={`${opts.title}. ${opts.sub}`}
      style={{
        flexDirection: 'row', marginHorizontal: 16, marginBottom: 10, padding: 10, gap: 12, alignItems: 'center',
        backgroundColor: hex.surface, borderRadius: RADIUS.card, borderWidth: 1, borderColor: hex.border,
      }}
    >
      <ImageWithFallback cachePolicy="memory" source={{ uri: opts.cover }} style={{ width: 56, height: 80, borderRadius: RADIUS.sm }} resizeMode="cover" />
      <View style={{ flex: 1 }}>
        <Text style={{ color: hex.text, fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600' }} numberOfLines={2}>{opts.title}</Text>
        <Text style={{ color: hex.textSecondary, fontSize: 12, marginTop: 4 }}>{opts.sub}</Text>
        {opts.progress != null ? (
          <View style={{ height: 3, backgroundColor: hex.border, marginTop: 8, borderRadius: 2 }}>
            <View style={{ height: 3, width: `${Math.round(opts.progress * 100)}%`, backgroundColor: ACCENT.primary, borderRadius: 2 }} />
          </View>
        ) : null}
      </View>
      <TouchableOpacity onPress={opts.onRemove} hitSlop={8} accessibilityRole="button" accessibilityLabel={`${opts.removeLabel ?? VAULT_UI.library.remove} ${opts.title}`} style={{ padding: 6 }}>
        <Text style={{ color: hex.textSecondary, fontSize: 12 }}>{opts.removeLabel ?? VAULT_UI.library.remove}</Text>
      </TouchableOpacity>
    </TouchableOpacity>
  );

  const statusLabel = (s: VaultWatchStatus) => VAULT_UI.library[s];

  return (
    <View className={`flex-1 ${bg}`}>
      <View style={{ paddingVertical: 12 }}>
        <ChipRow>
          {TABS.map((t) => (
            <Chip key={t.id} label={t.label} active={tab === t.id} onPress={() => setTab(t.id)} />
          ))}
        </ChipRow>
      </View>
      {tab === 'hidden' ? (
        <FlatList
          data={hidden}
          keyExtractor={(h) => String(h.anilistId)}
          ListEmptyComponent={<EmptyState message={VAULT_UI.library.emptyHidden} />}
          renderItem={({ item: h }) =>
            row({
              id: String(h.anilistId), cover: h.cover ?? '', title: h.title ?? VAULT_UI.library.untitled, sub: VAULT_UI.discover.dismissed,
              removeLabel: VAULT_UI.library.restore,
              onPress: () => router.push(vaultDetailHref(h.anilistId)),
              onRemove: () => dispatch(undismissVaultTitle(h.anilistId)),
            })
          }
          contentContainerStyle={{ paddingBottom: 48 }}
        />
      ) : tab === 'history' ? (
        <FlatList
          data={vault?.history ?? []}
          keyExtractor={(h) => `${h.anilistId}-${h.episodeNumber}`}
          ListHeaderComponent={
            (vault?.history.length ?? 0) > 0 ? (
              <TouchableOpacity onPress={() => dispatch(clearVaultHistory())} style={{ paddingHorizontal: 16, paddingBottom: 10, alignSelf: 'flex-end' }} accessibilityRole="button">
                <Text style={{ color: hex.textSecondary }}>{VAULT_UI.library.clearHistory}</Text>
              </TouchableOpacity>
            ) : undefined
          }
          ListEmptyComponent={<EmptyState message={VAULT_UI.library.emptyHistory} />}
          renderItem={({ item: h }) => {
            const key = vaultProgressKey(h.anilistId, h.episodeNumber);
            const dur = vault?.durations[key];
            const ratio = dur ? Math.min(1, (vault?.progress[key] ?? h.position) / dur) : undefined;
            return row({
              id: key, cover: h.cover, title: h.title, sub: `${VAULT_UI.library.episodeShort} ${h.episodeNumber}`, progress: ratio,
              onPress: () => router.push(vaultWatchHref(h.anilistId, h.episodeNumber)),
              onRemove: () => dispatch(removeVaultHistory(h.anilistId)),
            });
          }}
          contentContainerStyle={{ paddingBottom: 48 }}
        />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(i) => String(i.anilistId)}
          ListEmptyComponent={<EmptyState message={VAULT_UI.library.emptyList} />}
          renderItem={({ item: i }) =>
            row({
              id: String(i.anilistId), cover: i.cover, title: i.title, sub: statusLabel(i.status),
              onPress: () => router.push(vaultDetailHref(i.anilistId)),
              onRemove: () => dispatch(removeFromVaultWatchlist(i.anilistId)),
            })
          }
          contentContainerStyle={{ paddingBottom: 48 }}
        />
      )}
    </View>
  );
}
