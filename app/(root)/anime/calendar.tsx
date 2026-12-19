import { useDisplayTitle } from '@/hooks/useDisplayTitle';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  ActivityIndicator,
  TouchableOpacity,
  Alert,
  useWindowDimensions,
  NativeSyntheticEvent,
  NativeScrollEvent,
} from 'react-native';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft, faBell } from '@fortawesome/free-solid-svg-icons';
import { anilistGraphql } from '@/cache/anilistGraphql';
import { useCachedQuery } from '@/cache/query';
import { calendarExpiry } from '@/cache/utils/discoveryKeys';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import { setReminder, removeReminder, type EpisodeReminder } from '@/state/settingsSlice';
import {
  scheduleEpisodeReminder,
  cancelEpisodeReminder,
  REMINDERS_UNAVAILABLE_MESSAGE,
} from '@/utils/reminders';
import {
  formatLocalTime,
  formatLocalDateString,
  getTodayDateString,
  getDateStringForOffset,
  getTimeZoneLabel,
} from '@/utils/dateTime';
import { useThemeColors } from '@/hooks/useThemeColors';

const PER_PAGE = 50;

const query = `
  query ($perPage: Int, $airingAtGreater: Int) {
    Page(page: 1, perPage: $perPage) {
      airingSchedules(
        sort: TIME
        airingAt_greater: $airingAtGreater
      ) {
        id
        airingAt
        episode
        media {
          id
          idMal
          title { romaji english }
          coverImage { large }
        }
      }
    }
  }
`;

type AiringItem = {
  id: number;
  airingAt: number;
  episode: number;
  media: {
    id: number;
    idMal: number;
    title: { romaji: string; english: string };
    coverImage: { large: string };
  };
};

const EMPTY_SCHEDULES: AiringItem[] = [];

type DaySection = {
  label: string;
  items: AiringItem[];
};

function getDayBounds(dayOffset: number): { start: number; end: number } {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(0, 0, 0, 0);
  const start = Math.floor(d.getTime() / 1000);
  d.setHours(23, 59, 59, 999);
  const end = Math.floor(d.getTime() / 1000);
  return { start, end };
}

function buildThreeDays(schedules: AiringItem[]): DaySection[] {
  const yesterdayStr = getDateStringForOffset(-1);
  const todayStr = getTodayDateString();
  const tomorrowStr = getDateStringForOffset(1);

  const byDay: Record<string, AiringItem[]> = {
    [yesterdayStr]: [],
    [todayStr]: [],
    [tomorrowStr]: [],
  };

  schedules.forEach((s) => {
    const key = formatLocalDateString(s.airingAt);
    if (key in byDay) {
      byDay[key].push(s);
    }
  });

  const sortByTime = (items: AiringItem[]) =>
    [...items].sort((a, b) => a.airingAt - b.airingAt);

  return [
    { label: 'Yesterday', items: sortByTime(byDay[yesterdayStr]) },
    { label: 'Today', items: sortByTime(byDay[todayStr]) },
    { label: 'Tomorrow', items: sortByTime(byDay[tomorrowStr]) },
  ];
}

function DayTabStrip({
  currentIndex,
  onSelect,
  cardBg,
  text,
  subtext,
}: {
  currentIndex: number;
  onSelect: (index: number) => void;
  cardBg: string;
  text: string;
  subtext: string;
}) {
  const labels = ['Yesterday', 'Today', 'Tomorrow'];
  return (
    <View className="flex-row px-4 py-3 gap-2">
      {labels.map((label, index) => (
        <TouchableOpacity
          key={label}
          onPress={() => onSelect(index)}
          className={`flex-1 py-2.5 rounded-lg items-center ${
            currentIndex === index ? 'bg-primary' : cardBg
          }`}
        >
          <Text
            className={`font-semibold ${
              currentIndex === index ? 'text-primary-foreground' : subtext
            }`}
          >
            {label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

const EPISODE_ROW_HEIGHT = 86;
const NOW_ROW_HEIGHT = 36;
/** An episode counts as "on air" for this long after its air time (a TV slot is ~24 min). */
const LIVE_WINDOW_SEC = 30 * 60;

type Entry = { kind: 'ep'; item: AiringItem } | { kind: 'now'; key: string };

type Phase = 'aired' | 'live' | 'upcoming';

function phaseOf(airingAt: number, now: number): Phase {
  if (airingAt > now) return 'upcoming';
  return now - airingAt <= LIVE_WINDOW_SEC ? 'live' : 'aired';
}

/** Today's list gets a "NOW" divider between what has aired and what is still to come. */
function buildEntries(items: AiringItem[], now: number, withNowMarker: boolean): Entry[] {
  const out: Entry[] = [];
  let placed = !withNowMarker;
  for (const item of items) {
    if (!placed && item.airingAt > now) {
      out.push({ kind: 'now', key: 'now' });
      placed = true;
    }
    out.push({ kind: 'ep', item });
  }
  if (!placed) out.push({ kind: 'now', key: 'now' });
  return out;
}

function entryHeight(e: Entry): number {
  return e.kind === 'now' ? NOW_ROW_HEIGHT : EPISODE_ROW_HEIGHT;
}

function entryOffset(entries: Entry[], index: number): number {
  let y = 0;
  for (let i = 0; i < index; i++) y += entryHeight(entries[i]);
  return y;
}

function getTodayScrollIndex(entries: Entry[]): number {
  const i = entries.findIndex((e) => e.kind === 'now');
  // Land on the NOW divider with the last aired episode just above it for context.
  return i < 0 ? 0 : Math.max(0, i - 1);
}

function countdownLabel(airingAt: number, now: number): string {
  const diff = airingAt - now;
  const mins = Math.max(1, Math.round(diff / 60));
  if (mins < 60) return `in ${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h < 24 ? `in ${h}h${m ? ` ${m}m` : ''}` : `in ${Math.floor(h / 24)}d`;
}

function NowDivider({ now, accent }: { now: number; accent: string }) {
  return (
    <View style={{ height: NOW_ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }}>
      <View style={{ height: 2, flex: 1, backgroundColor: accent, opacity: 0.8 }} />
      <View
        style={{
          backgroundColor: accent,
          paddingHorizontal: 10,
          paddingVertical: 3,
          borderRadius: 10,
          marginHorizontal: 8,
        }}
      >
        <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800', letterSpacing: 0.6 }}>
          NOW · {formatLocalTime(now)}
        </Text>
      </View>
      <View style={{ height: 2, flex: 1, backgroundColor: accent, opacity: 0.8 }} />
    </View>
  );
}

const LIVE_COLOR = '#e5484d';

function EpisodeCard({
  item,
  now,
  onPress,
  cardBg,
  text,
  subtext,
  reminded,
  onToggleReminder,
}: {
  item: AiringItem;
  now: number;
  reminded: boolean;
  onToggleReminder: () => void;
  onPress: () => void;
  cardBg: string;
  text: string;
  subtext: string;
}) {
  const dt = useDisplayTitle();
  const phase = phaseOf(item.airingAt, now);
  const aired = phase === 'aired';
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={!item.media.idMal}
      className={`flex-row items-center ${cardBg} rounded-lg p-2 mx-4`}
      style={{
        opacity: aired ? 0.6 : 1,
        borderWidth: phase === 'live' ? 1.5 : 0,
        borderColor: LIVE_COLOR,
      }}
    >
      <Image cachePolicy="memory-disk"
        source={{ uri: item.media.coverImage.large }}
        style={{ width: 44, height: 62, borderRadius: 6 }}
      />
      <View className="flex-1 ml-2.5 justify-center min-w-0">
        <Text className={`${text} font-semibold text-sm`} numberOfLines={1}>
          {dt(item.media.title)}
        </Text>
        <Text className={`${subtext} text-xs mt-0.5`}>
          Ep {item.episode} · {formatLocalTime(item.airingAt)}
        </Text>
        <View className="flex-row items-center mt-1">
          {phase === 'live' ? (
            <View
              style={{
                backgroundColor: LIVE_COLOR,
                borderRadius: 4,
                paddingHorizontal: 6,
                paddingVertical: 1,
              }}
            >
              <Text style={{ color: '#fff', fontSize: 10, fontWeight: '800', letterSpacing: 0.5 }}>
                ● ON AIR · Watch
              </Text>
            </View>
          ) : phase === 'aired' ? (
            <Text style={{ color: '#4a7c7c', fontSize: 11, fontWeight: '700' }}>✓ Aired · Watch</Text>
          ) : (
            <Text className={subtext} style={{ fontSize: 11, fontWeight: '700' }}>
              ◷ {countdownLabel(item.airingAt, now)}
            </Text>
          )}
        </View>
      </View>
      {phase === 'upcoming' ? (
        <TouchableOpacity
          onPress={onToggleReminder}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel={reminded ? 'Remove reminder' : 'Remind me'}
          style={{ padding: 8 }}
        >
          <FontAwesomeIcon
            icon={faBell}
            size={18}
            color={reminded ? '#4a7c7c' : '#9ca3af'}
            style={{ opacity: reminded ? 1 : 0.55 }}
          />
        </TouchableOpacity>
      ) : null}
    </TouchableOpacity>
  );
}

export default function CalendarScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const { bg, cardBg, text, subtext, border, hex } = useThemeColors();
  const dt = useDisplayTitle();
  const pagerRef = useRef<FlatList>(null);
  const todayListRef = useRef<FlatList>(null);
  const prevDayIndexRef = useRef<number>(1);
  const [currentDayIndex, setCurrentDayIndex] = useState(1);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(id);
  }, []);
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const dispatch = useDispatch();
  const reminders = useSelector((st: RootState) => st.settings?.reminders ?? {});
  const alarmStyle = useSelector((st: RootState) => st.settings?.alarmStyleAlerts ?? false);
  const watchlistItems = useSelector((st: RootState) => st.watchlist?.items);
  const watchlistIds = useMemo(
    () => new Set((watchlistItems ?? []).map((w) => w.malId)),
    [watchlistItems]
  );

  const toggleReminder = useCallback(
    async (item: AiringItem) => {
      const existing = reminders[String(item.id)];
      if (existing) {
        await cancelEpisodeReminder(existing.notificationId);
        dispatch(removeReminder(item.id));
        return;
      }
      const title = dt(item.media.title);
      const res = await scheduleEpisodeReminder({
        title,
        episode: item.episode,
        airingAtUnix: item.airingAt,
        style: alarmStyle ? 'alarm' : 'quiet',
      });
      if (!res.ok) {
        const msg =
          res.reason === 'unavailable'
            ? REMINDERS_UNAVAILABLE_MESSAGE
            : res.reason === 'denied'
              ? 'Enable notifications for FeatherNeko in system settings to get reminders.'
              : res.reason === 'past'
                ? 'This episode has already aired.'
                : 'Could not schedule the reminder. Try again.';
        Alert.alert('Reminder', msg);
        return;
      }
      const r: EpisodeReminder = {
        id: item.id,
        malId: item.media.idMal,
        title,
        episode: item.episode,
        airingAt: item.airingAt,
        notificationId: res.notificationId,
      };
      dispatch(setReminder(r));
    },
    [reminders, alarmStyle, dispatch, dt]
  );

  const { start: startYesterday } = useMemo(() => getDayBounds(-1), []);

  // Cached airing schedule; soft expiry follows the next upcoming airingAt in the payload.
  const calendar = useCachedQuery<AiringItem[]>(
    'ANILIST_CALENDAR',
    `from:${startYesterday}`,
    async () => {
      const res = await anilistGraphql<any>(
        query,
        { perPage: PER_PAGE, airingAtGreater: startYesterday },
        'ANILIST_CALENDAR'
      );
      return (res?.data?.Page?.airingSchedules ?? []) as AiringItem[];
    },
    null,
    { expiryFrom: (items, _ctx, nowMs) => calendarExpiry(items, nowMs) }
  );
  const loading = calendar.isLoading && !calendar.data;
  const status = (calendar.error as { response?: { status?: number } } | null)?.response?.status;
  const error =
    calendar.error && !calendar.data
      ? status === 429
        ? 'Too many requests. Wait a moment and try again.'
        : (calendar.error as Error)?.message ?? 'Failed to load schedule.'
      : null;
  const loadSchedule = useCallback(() => {
    calendar.refetch(false);
  }, [calendar.refetch]);

  const schedules = calendar.data ?? EMPTY_SCHEDULES;

  const days = useMemo(
    () =>
      buildThreeDays(
        watchlistOnly ? schedules.filter((s) => watchlistIds.has(s.media.idMal)) : schedules
      ),
    [schedules, watchlistOnly, watchlistIds]
  );

  const dayEntries = useMemo(
    () => days.map((d) => buildEntries(d.items, now, d.label === 'Today')),
    [days, now]
  );
  const todayScrollIndex = useMemo(
    () => (dayEntries[1] ? getTodayScrollIndex(dayEntries[1]) : 0),
    // Only re-aim when the list itself changes, not on every clock tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [days]
  );
  const todaySummary = useMemo(() => {
    const items = days[1]?.items ?? [];
    let aired = 0, live = 0, upcoming = 0;
    for (const it of items) {
      const ph = phaseOf(it.airingAt, now);
      if (ph === 'aired') aired++;
      else if (ph === 'live') live++;
      else upcoming++;
    }
    return { aired, live, upcoming };
  }, [days, now]);

  useEffect(() => {
    if (currentDayIndex === 1 && todayListRef.current != null) {
      todayListRef.current.scrollToIndex({
        index: todayScrollIndex,
        animated: prevDayIndexRef.current !== 1,
      });
    }
    prevDayIndexRef.current = currentDayIndex;
  }, [currentDayIndex, todayScrollIndex]);

  const onPagerScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (screenWidth <= 0) return;
      const offset = e.nativeEvent.contentOffset.x;
      const index = Math.round(offset / screenWidth);
      if (index >= 0 && index <= 2 && index !== currentDayIndex)
        setCurrentDayIndex(index);
    },
    [currentDayIndex, screenWidth]
  );

  const onSelectDay = useCallback((index: number) => {
    setCurrentDayIndex(index);
    pagerRef.current?.scrollToOffset({
      offset: index * screenWidth,
      animated: true,
    });
  }, [screenWidth]);

  const renderDayPage = useCallback(
    ({ item, index }: { item: DaySection; index: number }) => {
      const isToday = item.label === 'Today';
      const entries = dayEntries[index] ?? [];
      return (
        <View style={{ width: screenWidth, flex: 1 }}>
          <FlatList
            ref={isToday ? todayListRef : undefined}
            data={entries}
            keyExtractor={(e) => (e.kind === 'now' ? e.key : String(e.item.id))}
            renderItem={({ item: e }) =>
              e.kind === 'now' ? (
                <NowDivider now={now} accent={LIVE_COLOR} />
              ) : (
                <View style={{ height: EPISODE_ROW_HEIGHT, justifyContent: 'center', paddingVertical: 4 }}>
                  <EpisodeCard
                    item={e.item}
                    now={now}
                    onPress={() => {
                      if (e.item.media.idMal) router.push(`/(root)/anime/details/${e.item.media.idMal}`);
                    }}
                    cardBg={cardBg}
                    text={text}
                    subtext={subtext}
                    reminded={!!reminders[String(e.item.id)]}
                    onToggleReminder={() => toggleReminder(e.item)}
                  />
                </View>
              )
            }
            contentContainerStyle={{ paddingBottom: 24 }}
            getItemLayout={(_, i) => ({
              length: entries[i] ? entryHeight(entries[i]) : EPISODE_ROW_HEIGHT,
              offset: entryOffset(entries, i),
              index: i,
            })}
            initialScrollIndex={isToday ? Math.min(todayScrollIndex, Math.max(0, entries.length - 1)) : 0}
            ListEmptyComponent={
              <Text className={`${subtext} text-center mt-8 px-4`}>
                No episodes this day
              </Text>
            }
          />
        </View>
      );
    },
    [router, dayEntries, now, todayScrollIndex, cardBg, text, subtext, screenWidth, reminders, toggleReminder]
  );

  const renderHeader = () => (
    <View className={`border-b ${border}`}>
      <View className="flex-row items-center px-3 pt-3">
        <TouchableOpacity
          onPress={() => router.back()}
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 6,
          }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <FontAwesomeIcon icon={faChevronLeft} size={18} color={hex.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text className={`${text} text-xl font-bold`}>
            Airing schedule
          </Text>
          <Text className={`${subtext} text-xs pb-1`} style={{ opacity: 0.9 }}>
            Times in your local time ({getTimeZoneLabel()})
          </Text>
        </View>
      </View>
      <View className="flex-row px-4 pt-2">
        <TouchableOpacity
          onPress={() => setWatchlistOnly((v) => !v)}
          accessibilityRole="button"
          accessibilityState={{ selected: watchlistOnly }}
          className={`px-3 py-1.5 rounded-full ${watchlistOnly ? 'bg-primary' : cardBg}`}
        >
          <Text className={`text-xs font-semibold ${watchlistOnly ? 'text-primary-foreground' : subtext}`}>
            Airing from your watchlist
          </Text>
        </TouchableOpacity>
      </View>
      <DayTabStrip currentIndex={currentDayIndex} onSelect={onSelectDay} cardBg={cardBg} text={text} subtext={subtext} />
      {currentDayIndex === 1 ? (
        <View className="flex-row px-4 pb-2.5" style={{ gap: 14 }}>
          <Text style={{ color: '#4a7c7c', fontSize: 12, fontWeight: '700' }}>
            ✓ {todaySummary.aired} aired
          </Text>
          <Text style={{ color: todaySummary.live ? LIVE_COLOR : undefined, fontSize: 12, fontWeight: '700' }} className={todaySummary.live ? undefined : subtext}>
            ● {todaySummary.live} on air
          </Text>
          <Text className={subtext} style={{ fontSize: 12, fontWeight: '700' }}>
            ◷ {todaySummary.upcoming} to come
          </Text>
        </View>
      ) : null}
    </View>
  );

  if (loading) {
    return (
      <View className={`flex-1 ${bg}`} style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
        {renderHeader()}
        <View className="flex-1 justify-center items-center">
          <ActivityIndicator size="large" color="#4a7c7c" />
          <Text className={`${subtext} mt-4`}>Loading schedule...</Text>
        </View>
      </View>
    );
  }

  if (error) {
    return (
      <View className={`flex-1 ${bg}`} style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
        {renderHeader()}
        <View className="flex-1 justify-center items-center p-4">
          <Text className={`${subtext} text-center mb-4`}>{error}</Text>
          <TouchableOpacity
            onPress={loadSchedule}
            className="bg-primary px-4 py-2 rounded-lg"
          >
            <Text className="text-primary-foreground font-semibold">Retry</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View className={`flex-1 ${bg}`} style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
      {renderHeader()}

      <FlatList
        ref={pagerRef}
        data={days}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onPagerScroll}
        onScrollEndDrag={onPagerScroll}
        keyExtractor={(d) => d.label}
        renderItem={renderDayPage}
        getItemLayout={(_, index) => ({
          length: screenWidth,
          offset: screenWidth * index,
          index,
        })}
        initialScrollIndex={1}
        style={{ flex: 1 }}
      />
    </View>
  );
}
