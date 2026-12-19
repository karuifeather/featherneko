import { useCallback, useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  TextInput,
  Linking,
} from 'react-native';
import type { JikanForum } from '@tutkli/jikan-ts';
import TopicDetailsScreen from './topic';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faComment, faComments, faChevronRight, faChevronLeft, faMagnifyingGlass, faArrowUpRightFromSquare } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/designTokens';
import { subscribe } from '@/cache/query/subscribe';
import {
  loadForumListPage,
  mergeForumPage,
  forumListKey,
  malListKey,
  JIKAN_LIST_NS,
  MAL_LIST_NS,
  type ForumFilter,
} from '@/utils/forumCache/forumList';
import { withDeadline, forumErrorMessage } from '@/utils/forumCache/loadError';

/** Pinned row for "this episode" so it's always tappable even when not in the API's short list. */
export interface PinnedForumItem {
  mal_id: number;
  title: string;
  isPinned: true;
}

interface ForumProps {
  id: number;
  filter: ForumFilter;
  /** Episode being watched; powers the spoiler guard in threads. */
  episodeNumber?: number | null;
  /** When set, opens the drawer to this MAL forum topic (e.g. current episode discussion). */
  initialTopicId?: number | null;
  /** Title for the drawer when the topic is not in the list (e.g. "Episode 3 Discussion"). */
  initialTopicTitle?: string;
  /** Comments tab: show only this episode's thread inline (no topic list). */
  commentsMode?: boolean;
  /** True while the episode's thread id is still being resolved (avoids a "no thread" flash). */
  threadLoading?: boolean;
  /** Comments tab: jump to the full Discussion list. */
  onBrowseAll?: () => void;
  /** Unix seconds when `episodeNumber` aired; keeps its thread refreshing quickly while busy. */
  episodeAiringAt?: number | null;
}

export interface AnimeForumRef {
  /** Close an open thread and return to the list. */
  closeDrawer: () => void;
  /** Back button: close an open thread. Returns true when one was open (back was consumed). */
  closeThread: () => boolean;
}

/**
 * Loaded topic lists survive remounts (tab/drawer switches), so "Load more" can never snap the
 * list back to its first page.
 */
const topicStore = new Map<string, { forums: JikanForum[]; page: number; hasMore: boolean }>();

function formatCount(n: number | undefined): string {
  const v = n ?? 0;
  return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : String(v);
}

function formatTimeAgo(date: string): string {
  const d = new Date(date);
  if (!date || Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sec = Math.floor((now.getTime() - d.getTime()) / 1000);
  if (sec < 60) return 'just now';
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  if (sec < 2592000) return `${Math.floor(sec / 86400)}d ago`;
  return d.toLocaleDateString();
}

type ForumListEntry = JikanForum | PinnedForumItem;

function isPinned(item: ForumListEntry): item is PinnedForumItem {
  return 'isPinned' in item && item.isPinned === true;
}

/** Pages fetched automatically while searching (50 topics each) before asking the user. */
const MAX_SEARCH_AUTOLOAD_PAGES = 8;

const FILTER_LABELS: { key: ForumFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'episode', label: 'Episodes' },
  { key: 'other', label: 'General' },
];

const AnimeForum = forwardRef<AnimeForumRef, ForumProps>(function AnimeForum({
  id,
  filter: initialFilter,
  episodeNumber,
  initialTopicId,
  initialTopicTitle,
  commentsMode = false,
  threadLoading = false,
  onBrowseAll,
  episodeAiringAt,
}, ref) {
  const [filter, setFilter] = useState<ForumFilter>(initialFilter);
  const storeKey = `${id}:${filter}`;
  const stored = topicStore.get(storeKey);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [forums, setForums] = useState<JikanForum[]>(() => stored?.forums ?? []);
  const [page, setPage] = useState(() => stored?.page ?? 1);
  const [hasMore, setHasMore] = useState(() => stored?.hasMore ?? true);
  const [selectedForumId, setSelectedForumId] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [viewport, setViewport] = useState(0);
  const [contentH, setContentH] = useState(0);
  /** Synchronous guard: onEndReached can fire twice before state updates land. */
  const fetchingRef = useRef(false);
  /** Bumped on id/filter change so a slow response for the old list can't be applied to the new one. */
  const generationRef = useRef(0);
  /** Client-side filter + sort over the topics already loaded. */
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'active'>('recent');
  const { bg, text, subtext, border, hex } = useThemeColors();

  const selectedRef = useRef<number | null>(null);
  selectedRef.current = selectedForumId;
  useImperativeHandle(ref, () => ({
    closeDrawer: () => setSelectedForumId(null),
    closeThread: () => {
      if (selectedRef.current == null) return false;
      setSelectedForumId(null);
      return true;
    },
  }), []);

  const fetchForums = async (pageNum: number = 1, append: boolean = false) => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    const gen = generationRef.current;
    if (pageNum === 1) {
      setLoading(true);
      setLoadError(null);
    } else {
      setLoadingMore(true);
      setLoadMoreError(false);
    }
    try {
      // Cache + revalidation + fallback live in loadForumListPage; a stale copy is returned
      // instantly and refreshed in the background (the subscription below applies it).
      const { list, hasMore: more } = await withDeadline(loadForumListPage(id, filter, pageNum, {}));
      if (gen !== generationRef.current) return;
      if (append) {
        setForums((prev) => {
          const existingIds = new Set(prev.map((f) => f.mal_id));
          return [...prev, ...list.filter((f) => !existingIds.has(f.mal_id))];
        });
      } else {
        setForums(list);
      }
      setHasMore(more && list.length > 0);
      setPage(pageNum);
    } catch (err) {
      if (gen !== generationRef.current) return;
      // A failed load is NOT "no discussions": surface it so the user can retry. Threads already
      // shown (cached/stored) stay visible; the background subscription refreshes them if the
      // slow request eventually lands.
      if (append) {
        setLoadMoreError(true);
      } else {
        setLoadError(forumErrorMessage(err));
      }
    } finally {
      if (gen === generationRef.current) {
        setLoading(false);
        setLoadingMore(false);
        fetchingRef.current = false;
      }
    }
  };

  // Background revalidation of an already-shown page updates the list in place (no reload).
  useEffect(() => {
    if (commentsMode) return;
    const unsubs: (() => void)[] = [];
    for (let p = 1; p <= page; p++) {
      const apply = (data: unknown) => {
        if (Array.isArray(data)) setForums((prev) => mergeForumPage(prev, data as JikanForum[]));
      };
      unsubs.push(subscribe<JikanForum[]>(MAL_LIST_NS, malListKey(id, filter, p), apply));
      if (p === 1) unsubs.push(subscribe<JikanForum[]>(JIKAN_LIST_NS, forumListKey(id, filter, p), apply));
    }
    return () => unsubs.forEach((u) => u());
  }, [id, filter, page, commentsMode]);

  const loadMoreTopics = useCallback(() => {
    if (fetchingRef.current || !hasMore || loadMoreError) return;
    fetchForums(page + 1, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasMore, loadMoreError, page, id, filter]);

  useEffect(() => {
    if (forums.length > 0) {
      topicStore.set(storeKey, { forums, page, hasMore });
    }
  }, [storeKey, forums, page, hasMore]);

  useEffect(() => {
    if (commentsMode) return; // comments show one thread; no list to load
    generationRef.current += 1;
    fetchingRef.current = false;
    setSelectedForumId(null);
    setLoadError(null);
    setLoadMoreError(false);
    setLoadingMore(false);
    const restored = topicStore.get(storeKey);
    if (restored) {
      setForums(restored.forums);
      setPage(restored.page);
      setHasMore(restored.hasMore);
      return;
    }
    setForums([]);
    setPage(1);
    setHasMore(true);
    fetchForums(1, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, filter, commentsMode]);

  const q = query.trim().toLowerCase();

  // Fill the viewport: a short first page (or a search that filters most rows out) must not leave
  // the user hunting for a "load more" button. Scrolling to the end loads the next page too.
  const searchPagesLoaded = useRef(0);
  useEffect(() => {
    if (!q) searchPagesLoaded.current = 0;
  }, [q]);
  useEffect(() => {
    if (commentsMode || loading || loadingMore || !hasMore || loadMoreError || forums.length === 0) return;
    const shortContent = viewport > 0 && contentH > 0 && contentH < viewport * 1.5;
    const searching = q.length > 0 && searchPagesLoaded.current < MAX_SEARCH_AUTOLOAD_PAGES;
    if (shortContent || searching) {
      if (searching) searchPagesLoaded.current += 1;
      loadMoreTopics();
    }
  }, [commentsMode, loading, loadingMore, hasMore, loadMoreError, forums.length, viewport, contentH, q, loadMoreTopics]);

  // Do not auto-open drawer from initialTopicId; user opens it by tapping the pinned row

  // Comments tab: read this episode's thread right under the player. Everything else lives in
  // the Discussion list, one tap away.
  if (commentsMode) {
    if (initialTopicId != null) {
      return (
        <View className={`flex-1 ${bg}`}>
          <View style={styles.inlineHeader}>
            <Text className={`${text} font-bold`} style={styles.inlineTitle} numberOfLines={1}>
              {initialTopicTitle ?? 'Episode discussion'}
            </Text>
            {onBrowseAll ? (
              <TouchableOpacity
                onPress={onBrowseAll}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Browse all discussions"
              >
                <Text className="text-primary font-semibold text-sm">All discussions</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <View style={{ flex: 1, minHeight: 0 }}>
            <TopicDetailsScreen key={initialTopicId} topicId={initialTopicId} hideTitle episodeNumber={episodeNumber} airingAtSec={episodeAiringAt} />
          </View>
        </View>
      );
    }
    return (
      <View className={`flex-1 justify-center items-center px-8 ${bg}`}>
        {threadLoading ? (
          <ActivityIndicator size="small" color={ACCENT.primary} />
        ) : (
          <>
            <FontAwesomeIcon icon={faComment} size={28} color={hex.textTertiary} />
            <Text className={`${subtext} text-sm mt-3 text-center`}>
              {episodeNumber != null
                ? `No discussion thread for Episode ${episodeNumber} yet.`
                : 'No episode thread found.'}
            </Text>
            {onBrowseAll ? (
              <TouchableOpacity onPress={onBrowseAll} style={styles.retryBtn} accessibilityRole="button">
                <Text className="text-primary font-semibold text-sm">Browse all discussions</Text>
              </TouchableOpacity>
            ) : null}
          </>
        )}
      </View>
    );
  }

  const pinnedItem: PinnedForumItem | null =
    initialTopicId != null && initialTopicTitle
      ? { mal_id: initialTopicId, title: initialTopicTitle, isPinned: true }
      : null;

  const showPinned = !!pinnedItem && !q && filter !== 'other';
  const visibleForums = forums
    .filter((f) => !(showPinned && f.mal_id === pinnedItem!.mal_id)) // shown pinned instead
    .filter((f) => !q || f.title.toLowerCase().includes(q) || f.author_username?.toLowerCase().includes(q))
    .sort((a, b) => {
      if (sortBy === 'active') return (b.comments ?? 0) - (a.comments ?? 0);
      const ta = new Date(a.last_comment?.date ?? a.date).getTime();
      const tb = new Date(b.last_comment?.date ?? b.date).getTime();
      return tb - ta;
    });
  const listData: ForumListEntry[] = showPinned ? [pinnedItem!, ...visibleForums] : visibleForums;

  const selectedForum = forums.find((f) => f.mal_id === selectedForumId);
  const drawerTitle =
    selectedForum?.title ?? (selectedForumId != null ? initialTopicTitle ?? 'Discussion' : null);

  const renderTopicRow = ({ item }: { item: ForumListEntry }) => {
    if (isPinned(item)) {
      return (
        <TouchableOpacity
          onPress={() => setSelectedForumId(item.mal_id)}
          activeOpacity={0.7}
          style={[styles.topicRow, styles.pinnedRow]}
          accessibilityRole="button"
          accessibilityLabel={`${item.title}, this episode`}
        >
          <View style={styles.pinnedIconCircle}>
            <FontAwesomeIcon icon={faComment} size={16} color={ACCENT.primary} />
          </View>
          <View style={styles.topicBody}>
            <Text className={`${text} font-semibold`} style={styles.topicTitle} numberOfLines={2} ellipsizeMode="tail">
              {item.title}
            </Text>
            <Text className={subtext} style={styles.meta}>
              This episode · Tap to view discussion
            </Text>
          </View>
          <FontAwesomeIcon icon={faChevronRight} size={12} color={hex.textSecondary} />
        </TouchableOpacity>
      );
    }
    const isCurrentEpisode = initialTopicId != null && item.mal_id === initialTopicId;
    const lastActive = item.last_comment?.date && item.last_comment.date !== item.date;
    return (
      <TouchableOpacity
        onPress={() => setSelectedForumId(item.mal_id)}
        activeOpacity={0.7}
        style={[styles.topicRow, isCurrentEpisode && styles.pinnedRow]}
        accessibilityRole="button"
        accessibilityLabel={`${item.title}, ${item.comments ?? 0} comments`}
      >
        <View style={styles.countBubble}>
          <FontAwesomeIcon icon={faComments} size={13} color={ACCENT.primary} />
          <Text style={styles.countBubbleText}>{formatCount(item.comments)}</Text>
        </View>
        <View style={styles.topicBody}>
          <Text className={`${text} font-semibold`} style={styles.topicTitle} numberOfLines={2} ellipsizeMode="tail">
            {item.title}
          </Text>
          <Text className={subtext} style={styles.meta} numberOfLines={1}>
            {[
              item.author_username,
              isCurrentEpisode ? 'this episode' : '',
              lastActive && formatTimeAgo(item.last_comment.date)
                ? `active ${formatTimeAgo(item.last_comment.date)}`
                : formatTimeAgo(item.date)
                  ? `started ${formatTimeAgo(item.date)}`
                  : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
        <FontAwesomeIcon icon={faChevronRight} size={12} color={hex.textSecondary} />
      </TouchableOpacity>
    );
  };

  const searching = q.length > 0;
  const listFooter = loadMoreError ? (
    <TouchableOpacity
      onPress={() => {
        setLoadMoreError(false);
        fetchForums(page + 1, true);
      }}
      style={styles.loadMoreTopics}
      accessibilityRole="button"
    >
      <Text className="text-primary font-semibold text-sm">Couldn't load more topics · Retry</Text>
    </TouchableOpacity>
  ) : hasMore && forums.length > 0 ? (
    <View style={styles.loadMoreTopics}>
      <ActivityIndicator size="small" color={ACCENT.primary} />
      {searching ? (
        <Text className={subtext} style={styles.footerNote}>
          Searching all topics… {forums.length} loaded
        </Text>
      ) : null}
    </View>
  ) : forums.length > 0 ? (
    <Text className={subtext} style={styles.endNote}>
      {forums.length} topic{forums.length !== 1 ? 's' : ''} · end of list
    </Text>
  ) : undefined;

  const listEmpty =
    loading && forums.length === 0 ? (
      <View style={styles.emptyState}>
        <ActivityIndicator size="small" color={ACCENT.primary} />
        <Text className={`${subtext} text-sm mt-2`}>Loading discussions…</Text>
      </View>
    ) : loadError && forums.length === 0 ? (
      <View style={styles.emptyState}>
        <FontAwesomeIcon icon={faComment} size={28} color={hex.textTertiary} />
        <Text className={`${subtext} text-sm mt-2 text-center`}>
          {loadError}
        </Text>
        <TouchableOpacity
          onPress={() => fetchForums(1, false)}
          style={styles.retryBtn}
          accessibilityRole="button"
          accessibilityLabel="Retry loading discussions"
        >
          <Text className="text-primary font-semibold text-sm">Retry</Text>
        </TouchableOpacity>
      </View>
    ) : hasMore && searching ? (
      <View />
    ) : (
      <Text className={subtext} style={styles.noMatch}>
        {searching ? `No topics match “${query.trim()}”` : 'No discussions yet'}
      </Text>
    );

  return (
    <View className={`flex-1 ${bg}`}>
      {selectedForumId !== null ? (
        // The thread covers the list, which stays mounted and laid out underneath (display:none
        // would drop Android's scroll offset), so position, search and loaded pages survive going back.
        <View className={bg} style={[StyleSheet.absoluteFill, { zIndex: 2 }]}>
          <View style={styles.inlineHeader}>
            <TouchableOpacity
              onPress={() => setSelectedForumId(null)}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Back to discussions"
              style={styles.inlineBack}
            >
              <FontAwesomeIcon icon={faChevronLeft} size={16} color={ACCENT.primary} />
            </TouchableOpacity>
            <View style={styles.threadHeaderText}>
              <Text className={`${text} font-bold`} style={styles.threadTitle} numberOfLines={2}>
                {drawerTitle ?? 'Discussion'}
              </Text>
              {selectedForum?.author_username ? (
                <Text className={subtext} style={styles.drawerStartedBy} numberOfLines={1}>
                  Started by @{selectedForum.author_username}
                </Text>
              ) : null}
            </View>
            <TouchableOpacity
              onPress={() => Linking.openURL(`https://myanimelist.net/forum/?topicid=${selectedForumId}`).catch(() => {})}
              hitSlop={10}
              accessibilityRole="link"
              accessibilityLabel="Open this thread on MyAnimeList"
            >
              <FontAwesomeIcon icon={faArrowUpRightFromSquare} size={14} color={hex.textTertiary} />
            </TouchableOpacity>
          </View>
          <View style={{ flex: 1, minHeight: 0 }}>
            <TopicDetailsScreen
              key={selectedForumId}
              topicId={selectedForumId}
              hideTitle
              episodeNumber={episodeNumber}
              airingAtSec={selectedForumId === initialTopicId ? episodeAiringAt : null}
            />
          </View>
        </View>
      ) : null}
      <View style={{ flex: 1, minHeight: 0 }}>
        <View style={styles.toolbar}>
          <View style={styles.searchBox}>
            <FontAwesomeIcon icon={faMagnifyingGlass} size={13} color={hex.textTertiary} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search topics"
              placeholderTextColor={hex.textTertiary}
              style={[styles.searchInput, { color: hex.text }]}
              returnKeyType="search"
              autoCorrect={false}
              accessibilityLabel="Search topics"
            />
            {query ? (
              <TouchableOpacity onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Clear search">
                <Text style={{ color: hex.textTertiary, fontSize: 16 }}>✕</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
        <View style={styles.chipRow}>
          {FILTER_LABELS.map(({ key, label }) => (
            <TouchableOpacity
              key={key}
              onPress={() => setFilter(key)}
              style={[styles.sortChip, filter === key && styles.sortChipActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: filter === key }}
            >
              <Text style={[styles.sortChipText, { color: hex.textSecondary }, filter === key && styles.sortChipTextActive]}>
                {label}
              </Text>
            </TouchableOpacity>
          ))}
          <View style={{ flex: 1 }} />
          {(['recent', 'active'] as const).map((k) => (
            <TouchableOpacity
              key={k}
              onPress={() => setSortBy(k)}
              style={[styles.sortChip, sortBy === k && styles.sortChipActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: sortBy === k }}
            >
              <Text style={[styles.sortChipText, { color: hex.textSecondary }, sortBy === k && styles.sortChipTextActive]}>
                {k === 'recent' ? 'Recent' : 'Top'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        {loadError && !loading && forums.length > 0 ? (
          <View style={styles.staleBanner} accessibilityLiveRegion="polite">
            <Text className={subtext} style={{ flex: 1, fontSize: 12 }}>
              Couldn't refresh — showing saved threads
            </Text>
            <TouchableOpacity
              onPress={() => fetchForums(1, false)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Retry refreshing discussions"
            >
              <Text className="text-primary font-semibold text-xs">Retry</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        <FlatList
          data={listData}
          renderItem={renderTopicRow}
          keyExtractor={(item) => (isPinned(item) ? `forum-pinned-${item.mal_id}` : `forum-${item.mal_id}`)}
          contentContainerStyle={styles.topicListContent}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={listEmpty}
          ItemSeparatorComponent={() => (
            <View style={[styles.separator, { borderBottomColor: 'rgba(156,163,175,0.25)' }]} />
          )}
          ListFooterComponent={listFooter}
          onEndReached={loadMoreTopics}
          onEndReachedThreshold={1.5}
          onLayout={(e) => setViewport(e.nativeEvent.layout.height)}
          onContentSizeChange={(_w, h) => setContentH(h)}
          initialNumToRender={14}
          windowSize={9}
        />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  emptyState: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48, paddingHorizontal: 24 },
  footerNote: { fontSize: 12, marginTop: 6 },
  endNote: { textAlign: 'center', fontSize: 12, paddingVertical: 16 },
  threadHeaderText: { flex: 1, minWidth: 0 },
  threadTitle: { fontSize: 15, lineHeight: 20 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(156,163,175,0.15)',
  },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 0 },
  sortChip: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(156,163,175,0.15)',
  },
  sortChipActive: { backgroundColor: 'rgba(74, 124, 124, 0.3)' },
  sortChipText: { fontSize: 12, fontWeight: '500' },
  sortChipTextActive: { color: ACCENT.primary, fontWeight: '600' },
  noThreadBanner: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(74, 124, 124, 0.12)',
  },
  noThreadText: { fontSize: 13, lineHeight: 18 },
  noMatch: { textAlign: 'center', paddingVertical: 24, fontSize: 13 },
  countBubble: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(74, 124, 124, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    gap: 1,
  },
  countBubbleText: { fontSize: 12, fontWeight: '700', color: ACCENT.primary },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  headerTitle: {
    fontSize: 18,
  },
  headerCount: {
    fontSize: 13,
  },
  topicListContent: {
    paddingBottom: 24,
  },
  inlineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  inlineBack: {
    paddingRight: 10,
  },
  inlineTitle: {
    flex: 1,
    fontSize: 15,
  },
  backToEpisode: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  staleBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(156,163,175,0.15)',
  },
  retryBtn: {
    marginTop: 12,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(74, 124, 124, 0.18)',
  },
  loadMoreTopics: {
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topicRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  pinnedRow: {
    backgroundColor: 'rgba(74, 124, 124, 0.08)',
  },
  topicRowSelected: {
    backgroundColor: 'rgba(74, 124, 124, 0.12)',
  },
  pinnedIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(74, 124, 124, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(74, 124, 124, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  avatarText: {
    fontSize: 16,
    fontWeight: '600',
    color: ACCENT.primary,
  },
  topicBody: {
    flex: 1,
    minWidth: 0,
  },
  topicTitle: {
    fontSize: 15,
  },
  meta: {
    fontSize: 12,
    marginTop: 2,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginLeft: 8,
  },
  commentCount: {
    fontSize: 13,
  },
  separator: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginLeft: 74,
  },
  drawerContainer: {
    flex: 1,
  },
  drawerBackdropOnly: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  drawerSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '88%',
    minHeight: 320,
  },
  drawerSheetAlignedToPlayer: {
    maxHeight: undefined,
    minHeight: undefined,
    bottom: 0,
    top: undefined,
  },
  drawerSheetInner: {
    flex: 1,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: 'hidden',
  },
  drawerHandle: {
    width: 36,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(156,163,175,0.45)',
    alignSelf: 'center',
    marginTop: 8,
    marginBottom: 6,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
    paddingTop: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(156,163,175,0.25)',
  },
  drawerHeaderText: {
    flex: 1,
    marginRight: 8,
  },
  drawerTitle: {
    fontSize: 15,
    lineHeight: 20,
  },
  drawerStartedBy: {
    fontSize: 11,
    marginTop: 2,
  },
  drawerCloseBtn: {
    padding: 6,
    marginTop: -2,
    marginRight: -6,
  },
  drawerBody: {
    flex: 1,
    minHeight: 0,
  },
  drawerScrollWrap: {
    flex: 1,
    minHeight: 0,
  },
});

export default AnimeForum;
