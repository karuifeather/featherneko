import React, { useEffect, useMemo, useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faMagnifyingGlass, faSliders, faXmark } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import type { RootState } from '@/state/store';
import { addVaultSearch, clearVaultSearches } from '@/state/vaultSlice';
import { VAULT_UI } from '@/vault/label';
import {
  DEFAULT_FILTERS, countActiveFilters, filtersToSpec, isEmptySearch, toggleIn, type VaultFilters,
} from '@/vault/discover/filters';
import { VAULT_GENRES, VAULT_POPULAR_TAGS, VAULT_SORTS, vaultYears } from '@/vault/discover/taxonomy';
import { useVaultInfinite } from '@/vault/ui/hooks';
import { Chip, ChipRow, VaultGrid } from '@/vault/ui/chrome';

const DEBOUNCE_MS = 350;

export default function VaultSearch() {
  const dispatch = useDispatch();
  const { bg, hex } = useThemeColors();
  const recents = useSelector((s: RootState) => s.vault?.recentSearches ?? []);
  const [filters, setFilters] = useState<VaultFilters>(DEFAULT_FILTERS);
  const [typed, setTyped] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const years = useMemo(() => vaultYears(), []);

  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.query === typed ? f : { ...f, query: typed })), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [typed]);

  const idle = isEmptySearch(filters);
  const base = useMemo(() => {
    if (idle) return null;
    const { page: _p, ...rest } = filtersToSpec(filters, 1);
    return rest;
  }, [filters, idle]);
  const list = useVaultInfinite(base);
  const active = countActiveFilters(filters);

  const label = (t: string) => (
    <Text style={{ color: hex.textSecondary, fontSize: 12, fontWeight: '700', letterSpacing: 0.4, paddingHorizontal: 16, marginTop: 12, marginBottom: 8 }}>{t.toUpperCase()}</Text>
  );
  const submit = (q: string) => {
    const v = q.trim();
    if (v) dispatch(addVaultSearch(v));
    setFilters((f) => ({ ...f, query: q }));
  };

  const panel = showFilters ? (
    <View style={{ paddingBottom: 8 }}>
      {label(VAULT_UI.search.sort)}
      <ChipRow>
        {VAULT_SORTS.map((s) => (
          <Chip key={s} label={VAULT_UI.sort[s]} active={filters.sort === s} onPress={() => setFilters((f) => ({ ...f, sort: s }))} />
        ))}
      </ChipRow>
      {label(VAULT_UI.search.genre)}
      <ChipRow>
        {VAULT_GENRES.map((g) => (
          <Chip key={g} label={g} active={filters.genres.includes(g)} onPress={() => setFilters((f) => ({ ...f, genres: toggleIn(f.genres, g) }))} />
        ))}
      </ChipRow>
      {label(VAULT_UI.search.tags)}
      <ChipRow>
        {VAULT_POPULAR_TAGS.map((t) => (
          <Chip key={t} label={t} active={filters.tags.includes(t)} onPress={() => setFilters((f) => ({ ...f, tags: toggleIn(f.tags, t) }))} />
        ))}
      </ChipRow>
      {label(VAULT_UI.search.year)}
      <ChipRow>
        {years.map((y) => (
          <Chip key={y} label={String(y)} active={filters.year === y} onPress={() => setFilters((f) => ({ ...f, year: f.year === y ? null : y }))} />
        ))}
      </ChipRow>
      {active > 0 ? (
        <TouchableOpacity onPress={() => setFilters((f) => ({ ...DEFAULT_FILTERS, query: f.query }))} style={{ padding: 16 }} accessibilityRole="button">
          <Text style={{ color: ACCENT.primary, fontWeight: '700' }}>{VAULT_UI.search.reset}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  ) : null;

  return (
    <View className={`flex-1 ${bg}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 12 }}>
        <View
          style={{
            flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: hex.inputBg, borderRadius: RADIUS.button,
            borderWidth: 1, borderColor: hex.border, paddingHorizontal: 12,
          }}
        >
          <FontAwesomeIcon icon={faMagnifyingGlass} size={14} color={hex.textSecondary} />
          <TextInput
            value={typed}
            onChangeText={setTyped}
            onSubmitEditing={() => submit(typed)}
            returnKeyType="search"
            placeholder={VAULT_UI.search.placeholder}
            placeholderTextColor={hex.textTertiary}
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel={VAULT_UI.search.placeholder}
            style={{ flex: 1, color: hex.text, fontSize: TYPOGRAPHY.body?.fontSize ?? 15, paddingVertical: 10, paddingHorizontal: 8 }}
          />
          {typed ? (
            <TouchableOpacity onPress={() => { setTyped(''); setFilters((f) => ({ ...f, query: '' })); }} hitSlop={8} accessibilityLabel="Clear search">
              <FontAwesomeIcon icon={faXmark} size={14} color={hex.textSecondary} />
            </TouchableOpacity>
          ) : null}
        </View>
        <TouchableOpacity
          onPress={() => setShowFilters((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={VAULT_UI.search.filters}
          accessibilityState={{ expanded: showFilters }}
          style={{
            width: 44, height: 44, borderRadius: RADIUS.button, alignItems: 'center', justifyContent: 'center',
            backgroundColor: active > 0 ? ACCENT.primary : hex.elevated, borderWidth: 1, borderColor: hex.border,
          }}
        >
          <FontAwesomeIcon icon={faSliders} size={16} color={active > 0 ? '#fff' : hex.text} />
          {active > 0 ? <Text style={{ position: 'absolute', top: 2, right: 6, color: '#fff', fontSize: 10, fontWeight: '800' }}>{active}</Text> : null}
        </TouchableOpacity>
      </View>
      {panel}
      {idle ? (
        recents.length > 0 ? (
          <View style={{ paddingTop: 16 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, marginBottom: 8 }}>
              <Text style={{ color: hex.text, fontWeight: '700', fontSize: TYPOGRAPHY.sectionTitle.fontSize }}>{VAULT_UI.search.recent}</Text>
              <TouchableOpacity onPress={() => dispatch(clearVaultSearches())} accessibilityRole="button">
                <Text style={{ color: hex.textSecondary }}>{VAULT_UI.search.clear}</Text>
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16 }}>
              {recents.map((r) => (
                <Chip key={r} label={r} onPress={() => { setTyped(r); setFilters((f) => ({ ...f, query: r })); dispatch(addVaultSearch(r)); }} />
              ))}
            </View>
          </View>
        ) : null
      ) : (
        <View style={{ flex: 1 }}>
          <VaultGrid
            items={list.items}
            loading={list.loading}
            loadingMore={list.loadingMore}
            error={list.error}
            onEnd={list.loadMore}
            onRetry={list.retry}
            emptyText={VAULT_UI.noResults}
          />
        </View>
      )}
    </View>
  );
}
