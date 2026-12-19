import React, { useMemo, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDispatch, useSelector } from 'react-redux';
import { LinearGradient } from 'expo-linear-gradient';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faCheck, faChevronLeft, faHeart, faPlay, faPlus } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import { ExpandableDescription } from '@/components/expandable-description';
import { BrandButton } from '@/components/ui/brand-button';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { PremiumTabNav } from '@/components/ui/premium-tab-nav';
import { Skeleton } from '@/components/ui/skeleton';
import { useShelfCardWidth } from '@/hooks/useShelfCardWidth';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { DARK_HEX, RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import { formatScore10 } from '@/utils/animeUi';
import type { RootState } from '@/state/store';
import {
  addToVaultWatchlist, likeVaultTitle, removeFromVaultWatchlist, setVaultWatchStatus, unlikeVaultTitle,
  vaultProgressKey, type VaultWatchStatus,
} from '@/state/vaultSlice';
import { VAULT_UI } from '@/vault/label';
import { visibleGenres } from '@/vault/discover/taxonomy';
import { nextEpisodeFor } from '@/vault/discover/rails';
import { useVaultDetail } from '@/vault/ui/hooks';
import { Chip, VaultHeader } from '@/vault/ui/chrome';
import { posterOf } from '@/vault/ui/cards';
import { vaultGenreHref, vaultWatchHref } from '@/vault/ui/routes';

const STATUSES: VaultWatchStatus[] = ['watching', 'plan', 'completed', 'dropped'];
const EP_PAGE = 50;

export default function VaultDetails() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const anilistId = Number(id);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();
  const { bg, hex, textSecondary } = useThemeColors();
  const size = useShelfCardWidth();
  const { detail, loading, error, retry } = useVaultDetail(anilistId);
  const vault = useSelector((s: RootState) => s.vault);
  const [tab, setTab] = useState('Details');
  const [epLimit, setEpLimit] = useState(EP_PAGE);

  const card = detail?.card;
  const entry = vault?.watchlist.find((w) => w.anilistId === anilistId);
  const liked = !!vault?.likes.some((l) => l.anilistId === anilistId);

  const airedCount = useMemo(() => {
    if (!card || card.status === 'NOT_YET_RELEASED') return 0;
    if (card.status === 'RELEASING' && detail?.nextEpisode) return Math.max(0, detail.nextEpisode - 1);
    return card.episodes ?? (detail?.nextEpisode ? Math.max(0, detail.nextEpisode - 1) : 0);
  }, [card, detail?.nextEpisode]);

  const last = vault?.history.find((h) => h.anilistId === anilistId);
  const lastKey = last ? vaultProgressKey(anilistId, last.episodeNumber) : '';
  const ratio = last && vault?.durations[lastKey] ? (vault.progress[lastKey] ?? last.position) / vault.durations[lastKey] : 0;
  const cta = nextEpisodeFor(last, ratio, card?.episodes ?? null);
  const watchLabel = last && ratio < 0.9 ? VAULT_UI.details.resume(cta) : last ? VAULT_UI.details.start(cta) : VAULT_UI.details.start(1);
  const canWatch = airedCount > 0 || (card?.status !== 'NOT_YET_RELEASED' && !card?.episodes);

  const play = (ep: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (entry && entry.status === 'plan') dispatch(setVaultWatchStatus({ anilistId, status: 'watching' }));
    router.push(vaultWatchHref(anilistId, ep));
  };
  const toggleLibrary = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (!card) return;
    if (entry) dispatch(removeFromVaultWatchlist(anilistId));
    else dispatch(addToVaultWatchlist({ anilistId, title: card.title, cover: card.cover }));
  };
  const toggleLike = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (!card) return;
    if (liked) dispatch(unlikeVaultTitle(anilistId));
    else dispatch(likeVaultTitle({ anilistId, genres: card.genres, tags: card.tags.slice(0, 6).map((t) => t.name) }));
  };

  if (loading) {
    return (
      <View className={`flex-1 ${bg}`}>
        <VaultHeader title="" />
        <Skeleton width="100%" height={220} borderRadius={0} />
        <View style={{ padding: 16, gap: 10 }}>
          <Skeleton width="70%" height={24} />
          <Skeleton width="40%" height={14} />
          <Skeleton width="100%" height={80} />
        </View>
      </View>
    );
  }
  if (error || !detail || !card) {
    return (
      <View className={`flex-1 ${bg}`}>
        <VaultHeader title="" />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Text className={textSecondary} style={{ fontSize: 15, textAlign: 'center' }}>
            {error ? VAULT_UI.loadFailed : VAULT_UI.details.notFound}
          </Text>
          {error ? <BrandButton label={VAULT_UI.retry} onPress={retry} className="mt-4" /> : null}
        </View>
      </View>
    );
  }

  const genres = visibleGenres(card.genres);
  const tabs = ['Details', ...(airedCount > 0 ? [VAULT_UI.details.episodes] : []), ...(detail.recommendations.length ? [VAULT_UI.details.related] : [])];
  const activeTab = tabs.includes(tab) ? tab : 'Details';
  const meta = [
    formatScore10(card.score) ? `★ ${formatScore10(card.score)}` : null,
    card.format?.replace('_', ' '),
    card.episodes ? `${card.episodes} ep` : null,
    card.year ?? detail.startYear,
    card.status === 'RELEASING' ? VAULT_UI.details.airing : card.status === 'FINISHED' ? VAULT_UI.details.finished : card.status === 'NOT_YET_RELEASED' ? VAULT_UI.details.upcoming : null,
  ].filter(Boolean).join(' · ');

  const pill = { paddingHorizontal: 12, paddingVertical: 6, borderRadius: RADIUS.pill, backgroundColor: hex.elevated, borderWidth: 1, borderColor: hex.border } as const;

  return (
    <View className={`flex-1 ${bg}`}>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 48 }} stickyHeaderIndices={[1]}>
        <View style={{ height: 280 + insets.top }}>
          <ImageWithFallback cachePolicy="memory"
            source={{ uri: card.banner || card.cover }}
            fallbackSource={card.cover ? { uri: card.cover } : undefined}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            resizeMode="cover"
          />
          <LinearGradient
            colors={['rgba(0,0,0,0.5)', 'transparent', 'rgba(0,0,0,0.6)', hex.bg]}
            locations={[0, 0.3, 0.75, 1]}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
          />
          <TouchableOpacity
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            style={{ position: 'absolute', top: insets.top + 8, left: 16, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(10,10,11,0.6)', alignItems: 'center', justifyContent: 'center' }}
          >
            <FontAwesomeIcon icon={faChevronLeft} size={18} color={DARK_HEX.text} />
          </TouchableOpacity>
          <View style={{ position: 'absolute', left: 16, right: 16, bottom: 12 }}>
            <Text style={{ color: hex.text, fontSize: TYPOGRAPHY.heroTitle?.fontSize ?? 28, fontWeight: '800' }} numberOfLines={3}>{card.title}</Text>
            <Text style={{ color: hex.textSecondary, fontSize: 13, marginTop: 6 }}>{meta}</Text>
          </View>
        </View>

        <View>
          <PremiumTabNav tabs={tabs} activeTab={activeTab} onTabPress={setTab} />
        </View>

        {activeTab === 'Details' ? (
          <View style={{ padding: 16 }}>
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <BrandButton
                  label={canWatch ? watchLabel : card.status === 'NOT_YET_RELEASED' ? VAULT_UI.details.notYetReleased : VAULT_UI.details.watch}
                  onPress={() => play(cta)}
                  disabled={!canWatch}
                  fullWidth
                />
              </View>
              <TouchableOpacity
                onPress={toggleLibrary}
                accessibilityRole="button"
                accessibilityLabel={entry ? VAULT_UI.details.inLibrary : VAULT_UI.details.addToLibrary}
                style={{ width: 48, height: 48, borderRadius: RADIUS.button, alignItems: 'center', justifyContent: 'center', backgroundColor: hex.elevated, borderWidth: 1, borderColor: entry ? ACCENT.primary : hex.border }}
              >
                <FontAwesomeIcon icon={entry ? faCheck : faPlus} size={16} color={entry ? ACCENT.primary : hex.text} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={toggleLike}
                accessibilityRole="button"
                accessibilityLabel={liked ? VAULT_UI.details.liked : VAULT_UI.details.like}
                accessibilityState={{ selected: liked }}
                style={{ width: 48, height: 48, borderRadius: RADIUS.button, alignItems: 'center', justifyContent: 'center', backgroundColor: hex.elevated, borderWidth: 1, borderColor: liked ? '#f43f5e' : hex.border }}
              >
                <FontAwesomeIcon icon={faHeart} size={16} color={liked ? '#f43f5e' : hex.text} />
              </TouchableOpacity>
            </View>

            {entry ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                {STATUSES.map((s) => (
                  <Chip key={s} label={VAULT_UI.library[s]} active={entry.status === s} onPress={() => dispatch(setVaultWatchStatus({ anilistId, status: s }))} />
                ))}
              </View>
            ) : null}

            <Text style={{ color: hex.text, fontSize: TYPOGRAPHY.sectionTitle.fontSize, fontWeight: TYPOGRAPHY.sectionTitle.fontWeight, marginTop: 24, marginBottom: 8 }}>{VAULT_UI.details.synopsis}</Text>
            <ExpandableDescription text={card.description} maxLines={5} textClassName={textSecondary} linkClassName="text-[#4a7c7c] font-semibold" />

            {genres.length > 0 ? (
              <>
                <Text style={{ color: hex.text, fontSize: TYPOGRAPHY.sectionTitle.fontSize, fontWeight: TYPOGRAPHY.sectionTitle.fontWeight, marginTop: 24, marginBottom: 8 }}>{VAULT_UI.details.genres}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {genres.map((g) => <Chip key={g} label={g} onPress={() => router.push(vaultGenreHref(g))} a11y={`Browse ${g}`} />)}
                </View>
              </>
            ) : null}
            {card.tags.length > 0 ? (
              <>
                <Text style={{ color: hex.text, fontSize: TYPOGRAPHY.sectionTitle.fontSize, fontWeight: TYPOGRAPHY.sectionTitle.fontWeight, marginTop: 24, marginBottom: 8 }}>{VAULT_UI.details.tags}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {card.tags.slice(0, 10).map((t) => (
                    <TouchableOpacity key={t.name} style={pill} onPress={() => router.push(vaultGenreHref(t.name, 'tag'))} accessibilityRole="button" accessibilityLabel={`Browse ${t.name}`}>
                      <Text style={{ color: hex.textSecondary, fontSize: TYPOGRAPHY.pillLabel.fontSize }}>{t.name}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            ) : null}
            {detail.studios.length > 0 ? (
              <Text style={{ color: hex.textSecondary, marginTop: 24, fontSize: 13 }}>{VAULT_UI.details.studio}: {detail.studios.join(', ')}</Text>
            ) : null}
          </View>
        ) : null}

        {activeTab === VAULT_UI.details.episodes ? (
          <View style={{ padding: 16 }}>
            {Array.from({ length: Math.min(airedCount, epLimit) }, (_, i) => i + 1).map((n) => {
              const key = vaultProgressKey(anilistId, n);
              const dur = vault?.durations[key];
              const pos = vault?.progress[key];
              const r = dur && pos != null ? Math.min(1, pos / dur) : 0;
              const done = r >= 0.9;
              return (
                <TouchableOpacity
                  key={n}
                  onPress={() => play(n)}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel={`Episode ${n}`}
                  style={{ marginBottom: 8, backgroundColor: hex.surface, borderRadius: RADIUS.sm, borderWidth: 1, borderColor: hex.border, overflow: 'hidden' }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, gap: 12 }}>
                    <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: hex.elevated, alignItems: 'center', justifyContent: 'center' }}>
                      <FontAwesomeIcon icon={done ? faCheck : faPlay} size={13} color={done ? ACCENT.primary : hex.text} />
                    </View>
                    <Text style={{ flex: 1, color: hex.text, fontWeight: '600' }}>{`${VAULT_UI.library.episodeShort} ${n}`}</Text>
                  </View>
                  {r > 0 && !done ? (
                    <View style={{ height: 3, backgroundColor: hex.border }}>
                      <View style={{ height: 3, width: `${Math.round(r * 100)}%`, backgroundColor: ACCENT.primary }} />
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            })}
            {airedCount > epLimit ? (
              <TouchableOpacity onPress={() => setEpLimit((l) => l + EP_PAGE)} style={{ padding: 14, alignItems: 'center' }} accessibilityRole="button">
                <Text style={{ color: ACCENT.primary, fontWeight: '700' }}>{VAULT_UI.seeAll}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {activeTab === VAULT_UI.details.related ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, padding: 16 }}>
            {detail.recommendations.map((c) => posterOf(c, size))}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
