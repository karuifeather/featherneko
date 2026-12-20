import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Share } from 'react-native';
import { useSelector } from 'react-redux';
import { useRouter } from 'expo-router';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import {
  faChartColumn,
  faClock,
  faFilm,
  faFire,
  faTrophy,
  faTv,
} from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import type { RootState } from '@/state/store';
import type { WatchlistStatus } from '@/state/watchlistSlice';
import {
  buildRecapShareText,
  computeWatchStats,
  formatHours,
  type LabelCount,
  type ShowCount,
  type StatsAnimeDetails,
  type WeekBucket,
} from '@/state/selectors/stats';
import type { TitleSource } from '@/utils/displayTitle';
import { readCachedDetails } from '@/metadata';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import { DetailOverlayHeader } from '@/components/overlay-header';
import { BrandButton } from '@/components/ui/brand-button';
import { ACCENT } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS, SPACING } from '@/constants/designTokens';

const STATUS_LABELS: { key: WatchlistStatus; label: string }[] = [
  { key: 'watching', label: 'Watching' },
  { key: 'plan', label: 'Plan to watch' },
  { key: 'on_hold', label: 'On hold' },
  { key: 'completed', label: 'Completed' },
  { key: 'dropped', label: 'Dropped' },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CHART_HEIGHT = 120;

function SectionTitle({ label }: { label: string }) {
  const { hex } = useThemeColors();
  return (
    <Text
      style={{
        fontSize: 12,
        fontWeight: '600',
        color: hex.textTertiary,
        textTransform: 'uppercase',
        letterSpacing: 0.6,
        marginTop: SPACING.xl,
        marginBottom: SPACING.sm,
      }}
      accessibilityRole="header"
    >
      {label}
    </Text>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  const { hex } = useThemeColors();
  return (
    <View
      style={{
        backgroundColor: hex.surface,
        borderRadius: RADIUS.card,
        padding: SPACING.md,
        borderWidth: 1,
        borderColor: hex.border,
      }}
    >
      {children}
    </View>
  );
}

function StatTile({ icon, label, value, sublabel }: { icon: typeof faClock; label: string; value: string; sublabel?: string }) {
  const { hex } = useThemeColors();
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: hex.elevated,
        borderRadius: RADIUS.lg,
        padding: SPACING.md,
        borderWidth: 1,
        borderColor: hex.border,
        minWidth: 0,
      }}
      accessible
      accessibilityLabel={`${label}: ${value}${sublabel ? `, ${sublabel}` : ''}`}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
        <FontAwesomeIcon icon={icon} size={12} color={ACCENT.primary} />
        <Text
          style={{ fontSize: 11, fontWeight: '600', color: hex.textTertiary, textTransform: 'uppercase', letterSpacing: 0.5 }}
          numberOfLines={1}
        >
          {label}
        </Text>
      </View>
      <Text style={{ fontSize: 22, fontWeight: '700', color: hex.text }} numberOfLines={1}>
        {value}
      </Text>
      {sublabel ? (
        <Text style={{ fontSize: 11, color: hex.textTertiary, marginTop: 2 }} numberOfLines={1}>
          {sublabel}
        </Text>
      ) : null}
    </View>
  );
}

function WeeklyChart({ weeks }: { weeks: WeekBucket[] }) {
  const { hex } = useThemeColors();
  const max = Math.max(1, ...weeks.map((w) => w.count));
  const total = weeks.reduce((a, w) => a + w.count, 0);
  const label = (ts: number) => {
    const d = new Date(ts);
    return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  };
  return (
    <View accessible accessibilityLabel={`${total} episodes in the last ${weeks.length} weeks`}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: CHART_HEIGHT, gap: 4 }}>
        {weeks.map((w, i) => {
          const current = i === weeks.length - 1;
          return (
            <View key={w.weekStart} style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: '100%' }}>
              {w.count > 0 ? (
                <Text style={{ fontSize: 9, color: hex.textTertiary, marginBottom: 2 }}>{w.count}</Text>
              ) : null}
              <View
                style={{
                  width: '100%',
                  height: w.count > 0 ? Math.max(4, ((CHART_HEIGHT - 16) * w.count) / max) : 2,
                  borderRadius: 3,
                  backgroundColor: w.count > 0 ? ACCENT.primary : hex.border,
                  opacity: w.count > 0 && !current ? 0.75 : 1,
                }}
              />
            </View>
          );
        })}
      </View>
      {weeks.length ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
          <Text style={{ fontSize: 10, color: hex.textTertiary }}>{label(weeks[0].weekStart)}</Text>
          <Text style={{ fontSize: 10, color: hex.textTertiary }}>This week</Text>
        </View>
      ) : null}
    </View>
  );
}

function RankList({ items, unit }: { items: LabelCount[]; unit: string }) {
  const { hex } = useThemeColors();
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <View style={{ gap: 10 }}>
      {items.map((item) => (
        <View key={item.name} accessible accessibilityLabel={`${item.name}: ${item.count} ${unit}`}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
            <Text style={{ fontSize: TYPOGRAPHY.body.fontSize, color: hex.text, flex: 1 }} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={{ fontSize: 12, color: hex.textSecondary, marginLeft: 8 }}>
              {item.count} {unit}
            </Text>
          </View>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: hex.elevated, overflow: 'hidden' }}>
            <View style={{ width: `${(item.count / max) * 100}%`, height: '100%', backgroundColor: ACCENT.primary }} />
          </View>
        </View>
      ))}
    </View>
  );
}

function EmptyState({ onBrowse }: { onBrowse: () => void }) {
  const { hex } = useThemeColors();
  return (
    <View
      style={{
        backgroundColor: hex.elevated,
        borderRadius: RADIUS.xl,
        padding: SPACING.xxl,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: hex.border,
      }}
    >
      <View
        style={{
          width: 72,
          height: 72,
          borderRadius: 36,
          backgroundColor: 'rgba(74, 124, 124, 0.18)',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: SPACING.lg,
        }}
      >
        <FontAwesomeIcon icon={faChartColumn} size={32} color={ACCENT.primary} />
      </View>
      <Text style={{ fontSize: TYPOGRAPHY.screenTitle.fontSize, fontWeight: '700', color: hex.text }}>No stats yet</Text>
      <Text
        style={{
          fontSize: TYPOGRAPHY.body.fontSize,
          color: hex.textSecondary,
          textAlign: 'center',
          marginTop: SPACING.sm,
          lineHeight: 22,
          maxWidth: 280,
        }}
      >
        Finish an episode and your watch time, streaks and favourite genres will show up here.
      </Text>
      <BrandButton label="Browse home" onPress={onBrowse} className="mt-8" />
    </View>
  );
}

const EMPTY_HISTORY: Record<string, number[]> = {};

export default function StatsScreen() {
  const router = useRouter();
  const { hex } = useThemeColors();
  const dt = useDisplayTitle();
  const { overlayHeaderHeight, tabBarHeight } = useEdgeToEdgeInsets();

  const byAnime = useSelector((s: RootState) => s.watchHistory?.byAnime ?? EMPTY_HISTORY);
  const watchedAt = useSelector((s: RootState) => s.watchHistory?.watchedAt);
  const durationByKey = useSelector((s: RootState) => s.episodeProgress?.durationByKey);
  const animeDetails = useSelector((s: RootState) => s.anime?.animeDetails);
  const tasteEvents = useSelector((s: RootState) => s.taste?.events);
  const watchlist = useSelector((s: RootState) => s.watchlist?.items);
  const continueEntries = useSelector((s: RootState) => s.continueWatching?.entries);

  // Nothing fills s.anime.animeDetails, so read genres from the details cache (no requests).
  const [cachedDetails, setCachedDetails] = useState<Record<string, StatsAnimeDetails>>({});
  const watchedIds = useMemo(() => Object.keys(byAnime).join(','), [byAnime]);
  useEffect(() => {
    let cancelled = false;
    const ids = watchedIds ? watchedIds.split(',') : [];
    Promise.all(
      ids.map(async (id) => {
        const r = await readCachedDetails(Number(id)).catch(() => null);
        const genres = r?.data?.genres ?? [];
        return genres.length ? ([id, { genres: genres.map((name) => ({ name })) }] as const) : null;
      })
    ).then((rows) => {
      if (cancelled) return;
      const next: Record<string, StatsAnimeDetails> = {};
      for (const row of rows) if (row) next[row[0]] = row[1];
      setCachedDetails(next);
    });
    return () => {
      cancelled = true;
    };
  }, [watchedIds]);

  const stats = useMemo(() => {
    const titleSources: Record<string, TitleSource> = {};
    for (const e of continueEntries ?? []) titleSources[String(e.malId)] = e;
    return computeWatchStats({
      byAnime,
      watchedAt,
      durationByKey,
      animeDetails: {
        ...cachedDetails,
        ...(animeDetails as unknown as Record<string, StatsAnimeDetails> | undefined),
      },
      tasteEvents,
      watchlist,
      titleSources,
      now: Date.now(),
    });
  }, [byAnime, watchedAt, durationByKey, animeDetails, cachedDetails, tasteEvents, watchlist, continueEntries]);

  const showTitle = (s: ShowCount) => dt(s.source, `#${s.malId}`);
  const { recap } = stats;

  const handleShare = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await Share.share({ message: buildRecapShareText(recap, showTitle) });
    } catch {
      /* dismissed / unavailable */
    }
  };

  const hasHistory = stats.totalEpisodes > 0;
  const hasDates = stats.datedEpisodes > 0;
  const undated = stats.totalEpisodes - stats.datedEpisodes;

  return (
    <View style={{ flex: 1, backgroundColor: hex.bg }}>
      <DetailOverlayHeader title="Your stats" />
      <ScrollView
        style={{ flex: 1, backgroundColor: hex.bg }}
        contentContainerStyle={{
          paddingHorizontal: SPACING.base,
          paddingTop: overlayHeaderHeight - 56,
          paddingBottom: tabBarHeight + 40,
        }}
        showsVerticalScrollIndicator={false}
      >
        {!hasHistory && stats.watchlistTotal === 0 ? (
          <EmptyState onBrowse={() => router.replace('/(root)/(tabs)/home')} />
        ) : (
          <>
            {!hasHistory ? (
              <Card>
                <Text style={{ fontSize: TYPOGRAPHY.body.fontSize, color: hex.textSecondary, lineHeight: 22 }}>
                  No episodes watched yet. Finish an episode to start tracking watch time and streaks.
                </Text>
              </Card>
            ) : (
              <>
                <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
                  <StatTile
                    icon={faFilm}
                    label="Episodes"
                    value={stats.totalEpisodes.toLocaleString('en-US')}
                    sublabel={`${stats.totalShows} show${stats.totalShows === 1 ? '' : 's'}`}
                  />
                  <StatTile icon={faClock} label="Hours" value={`~${formatHours(stats.hours)}`} sublabel="estimated" />
                </View>
                <View style={{ flexDirection: 'row', gap: SPACING.sm, marginTop: SPACING.sm }}>
                  <StatTile
                    icon={faFire}
                    label="Current streak"
                    value={`${stats.currentStreak} day${stats.currentStreak === 1 ? '' : 's'}`}
                  />
                  <StatTile
                    icon={faTrophy}
                    label="Longest streak"
                    value={`${stats.longestStreak} day${stats.longestStreak === 1 ? '' : 's'}`}
                  />
                </View>

                <SectionTitle label="Episodes per week" />
                <Card>
                  {hasDates ? (
                    <WeeklyChart weeks={stats.weekly} />
                  ) : (
                    <Text style={{ fontSize: TYPOGRAPHY.body.fontSize, color: hex.textSecondary, lineHeight: 22 }}>
                      Weekly activity and streaks are tracked from now on. Finish an episode in the player to start.
                    </Text>
                  )}
                  {hasDates && undated > 0 ? (
                    <Text style={{ fontSize: 11, color: hex.textTertiary, marginTop: SPACING.sm, lineHeight: 16 }}>
                      {undated === 1
                        ? '1 earlier or manually marked episode has no date and only counts toward totals.'
                        : `${undated} earlier or manually marked episodes have no date and only count toward totals.`}
                    </Text>
                  ) : null}
                </Card>

                {stats.topGenres.length ? (
                  <>
                    <SectionTitle label="Top genres" />
                    <Card>
                      <RankList items={stats.topGenres} unit="eps" />
                    </Card>
                  </>
                ) : null}

                {stats.topStudios.length ? (
                  <>
                    <SectionTitle label="Top studios" />
                    <Card>
                      <RankList items={stats.topStudios} unit="eps" />
                    </Card>
                  </>
                ) : null}
              </>
            )}

            <SectionTitle label="Watchlist" />
            <Card>
              {stats.watchlistTotal === 0 ? (
                <Text style={{ fontSize: TYPOGRAPHY.body.fontSize, color: hex.textSecondary }}>Your watchlist is empty.</Text>
              ) : (
                STATUS_LABELS.map(({ key, label }, i) => (
                  <View
                    key={key}
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      paddingVertical: 8,
                      borderTopWidth: i === 0 ? 0 : 1,
                      borderTopColor: hex.border,
                    }}
                  >
                    <Text style={{ fontSize: TYPOGRAPHY.body.fontSize, color: hex.text }}>{label}</Text>
                    <Text style={{ fontSize: TYPOGRAPHY.body.fontSize, fontWeight: '600', color: hex.text }}>
                      {stats.watchlist[key]}
                    </Text>
                  </View>
                ))
              )}
            </Card>

            <SectionTitle label={`${recap.year} recap`} />
            <Card>
              {recap.episodes === 0 ? (
                <Text style={{ fontSize: TYPOGRAPHY.body.fontSize, color: hex.textSecondary, lineHeight: 22 }}>
                  Nothing finished in {recap.year} yet. Episodes you finish in the player this year will show up here.
                </Text>
              ) : (
                <>
                  <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
                    <StatTile icon={faFilm} label="Episodes" value={String(recap.episodes)} />
                    <StatTile icon={faClock} label="Hours" value={`~${formatHours(recap.hours)}`} />
                    <StatTile icon={faTv} label="Shows" value={String(recap.shows)} />
                  </View>
                  <Text style={{ fontSize: 12, color: hex.textTertiary, marginTop: SPACING.sm }}>
                    {recap.activeDays} active day{recap.activeDays === 1 ? '' : 's'}
                    {recap.longestStreak > 1 ? ` · longest streak ${recap.longestStreak} days` : ''}
                  </Text>
                  {recap.topShows.length ? (
                    <View style={{ marginTop: SPACING.md }}>
                      <Text style={{ fontSize: 13, fontWeight: '600', color: hex.text, marginBottom: 6 }}>Top shows</Text>
                      {recap.topShows.map((s, i) => (
                        <View key={s.malId} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }}>
                          <Text style={{ width: 22, fontSize: 13, fontWeight: '700', color: ACCENT.primary }}>{i + 1}</Text>
                          <Text style={{ flex: 1, fontSize: TYPOGRAPHY.body.fontSize, color: hex.text }} numberOfLines={1}>
                            {showTitle(s)}
                          </Text>
                          <Text style={{ fontSize: 12, color: hex.textSecondary, marginLeft: 8 }}>
                            {s.episodes} ep{s.episodes === 1 ? '' : 's'}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  <BrandButton label="Share recap" onPress={handleShare} fullWidth className="mt-4" />
                </>
              )}
            </Card>
          </>
        )}
      </ScrollView>
    </View>
  );
}
