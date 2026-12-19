import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Linking,
  RefreshControl,
} from 'react-native';
import { Image } from 'expo-image';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ForumTopicResponse,
  ForumPost,
  ForumPoll,
  isMalConfigError,
} from '../utils/malClient';
import { RichContent } from '@/content/rich-text';
import { ContentGrowContext } from '@/content/rich-text/content-grow';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/designTokens';
import { subscribe } from '@/cache/query/subscribe';
import {
  loadTopicPage,
  newPostsOnly,
  TOPIC_LAST_NS,
  TOPIC_PAGE_NS,
  type CachedTopicPage,
} from '@/utils/forumCache/topicPages';

export type TopicSortOrder = 'oldest' | 'newest';

const SPOILER_GUARD_KEY = 'featherneko_spoiler_guard';

interface TopicDetailsScreenProps {
  topicId: number;
  hideTitle?: boolean;
  /** Episode being watched; enables the "hide comments mentioning later episodes" toggle. */
  episodeNumber?: number | null;
  /** Unix seconds when this thread's episode aired (shortens last-page cache TTL while busy). */
  airingAtSec?: number | null;
}

function formatTimeAgo(date: string): string {
  const d = new Date(date);
  const now = new Date();
  const sec = Math.floor((now.getTime() - d.getTime()) / 1000);
  if (sec < 60) return 'just now';
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  if (sec < 2592000) return `${Math.floor(sec / 86400)}d ago`;
  if (sec < 31536000) return `${Math.floor(sec / 2592000)}mo ago`;
  return `${Math.floor(sec / 31536000)}y ago`;
}

/** Detect "replying to X" from BBCode [quote="X"] or [quote author="X"] in body */
function getReplyTo(body: string): string | null {
  if (!body || typeof body !== 'string') return null;
  const quoted = body.match(/\[quote\s*(?:=\s*["']([^"']+)["']|author\s*=\s*["']?([^"'\]]+)["']?)\s*\]/i);
  if (quoted) return (quoted[1] || quoted[2] || '').trim() || null;
  const alt = body.match(/\[quote\s+([^\]"]+)\s*\]/i);
  if (alt) return alt[1].trim();
  // MAL's API sends quotes as HTML: <div class="quotetext"><strong>NAME said:</strong>
  const html = body.match(/class=["']quotetext["'][^>]*>\s*<strong>\s*([^<]+?)\s+said:/i);
  return html ? html[1].trim() : null;
}

/**
 * Highest episode number a comment refers to ("ep 12", "episode 12", "eps 3-5", "ep.12", "e12"),
 * or null. Used to guard against spoilers for episodes the viewer hasn't reached.
 */
export function getMentionedEpisode(body: string): number | null {
  if (!body || typeof body !== 'string') return null;
  const re = /\b(?:episodes?|eps?\.?)\s*#?\s*(\d{1,4})(?:\s*(?:-|–|to|and|&)\s*(\d{1,4}))?/gi;
  let max: number | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    for (const g of [m[1], m[2]]) {
      if (!g) continue;
      const n = parseInt(g, 10);
      if (n > 0 && (max == null || n > max)) max = n;
    }
  }
  return max;
}

/** MAL may expose pinned posts; support common field names */
function isPinnedPost(post: ForumPost): boolean {
  const p = post as ForumPost & { pinned?: boolean; is_pinned?: boolean };
  return p.pinned === true || p.is_pinned === true;
}

/** Append a page, dropping posts already loaded (duplicate ids break FlatList keys). */
function mergePosts(prev: ForumPost[], incoming: ForumPost[]): ForumPost[] {
  const base = Array.isArray(prev) ? prev : [];
  const seen = new Set(base.map((p) => p.id));
  return [...base, ...incoming.filter((p) => !seen.has(p.id))];
}

function sortPostsForDisplay(
  posts: ForumPost[],
  sortOrder: TopicSortOrder
): ForumPost[] {
  const opPost = posts.find((p) => p.number === 1);
  const pinned = posts.filter(isPinnedPost);
  const rest = posts.filter(
    (p) => p.number !== 1 && !isPinnedPost(p)
  );
  const sortedRest = [...rest].sort((a, b) => {
    const ta = new Date(a.created_at).getTime();
    const tb = new Date(b.created_at).getTime();
    return sortOrder === 'oldest' ? ta - tb : tb - ta;
  });
  return [...pinned, ...(opPost ? [opPost] : []), ...sortedRest];
}

interface CommentRowProps {
  post: ForumPost;
  opUsername: string | null;
  textClass: string;
  subtextClass: string;
  /** Set when this comment mentions an episode later than the one being watched and the guard is on. */
  spoilerEpisode: number | null;
  /** Reveal state lives in the screen so it survives the row being unmounted by the list. */
  revealed: boolean;
  onReveal: (postId: number) => void;
}

/**
 * Posts measured as taller than the collapse threshold. This is a one-way latch: the measured view
 * sits inside the clipped container, so after collapsing it can report the clipped height, which
 * used to un-collapse the post, re-measure it tall, and collapse it again, forever. Latching keeps
 * the layout stable and lets remounted rows start collapsed instead of jumping.
 */
const longPostIds = new Set<number>();
/** Posts taller than this collapse behind "Read more". */
const COLLAPSED_MAX_HEIGHT = 300;

const CommentRow = React.memo(function CommentRow({
  post,
  opUsername,
  textClass,
  subtextClass,
  spoilerEpisode,
  revealed,
  onReveal,
}: CommentRowProps) {
  const [expanded, setExpanded] = useState(false);
  const growToFit = useCallback(() => setExpanded(true), []);
  const [isLong, setIsLong] = useState(() => longPostIds.has(post.id));
  const replyTo = getReplyTo(post.body);
  const isOP = opUsername != null && post.created_by?.name === opUsername;
  const collapsible = isLong;
  if (spoilerEpisode != null && !revealed) {
    return (
      <TouchableOpacity
        onPress={() => onReveal(post.id)}
        style={styles.spoilerRow}
        accessibilityRole="button"
        accessibilityLabel="Show hidden comment"
      >
        <Text className={subtextClass} style={styles.spoilerText} numberOfLines={1}>
          Hidden: mentions episode {spoilerEpisode} · tap to show
        </Text>
      </TouchableOpacity>
    );
  }
  return (
    <View style={[styles.commentCard, isOP && styles.commentCardOp]}>
      <View style={styles.commentHeaderRow}>
        <View style={styles.avatarWrap}>
          {post.created_by?.forum_avator ? (
            <Image cachePolicy="memory-disk" source={{ uri: post.created_by.forum_avator }} style={styles.avatar} />
          ) : (
            <View style={styles.avatarPlaceholder}>
              <Text style={styles.avatarLetter}>
                {(post.created_by?.name || '?').charAt(0).toUpperCase()}
              </Text>
            </View>
          )}
        </View>
        <View style={styles.commentMeta}>
          <Text className={`${textClass} font-semibold`} style={styles.authorName} numberOfLines={1}>
            {post.created_by?.name || 'Anonymous'}
          </Text>
          {isOP ? (
            <View style={styles.opBadge}>
              <Text style={styles.opBadgeText}>OP</Text>
            </View>
          ) : null}
          <Text className={subtextClass} style={styles.time}>
            {formatTimeAgo(post.created_at)}
          </Text>
        </View>
        {post.number > 1 ? (
          <Text className={subtextClass} style={styles.postNumber}>
            #{post.number}
          </Text>
        ) : null}
      </View>
      {replyTo ? (
        <Text className={subtextClass} style={styles.replyToLine}>
          ↪ Replying to <Text style={styles.replyToName}>@{replyTo}</Text>
        </Text>
      ) : null}
      <View
        style={!expanded && collapsible ? { maxHeight: COLLAPSED_MAX_HEIGHT, overflow: 'hidden' } : undefined}
      >
        <View
          className={subtextClass}
          onLayout={(e) => {
            if (isLong) return;
            if (e.nativeEvent.layout.height > COLLAPSED_MAX_HEIGHT + 24) {
              longPostIds.add(post.id);
              setIsLong(true);
            }
          }}
        >
          <ContentGrowContext.Provider value={growToFit}>
            <RichContent content={post.body} source="mal-forum" />
          </ContentGrowContext.Provider>
        </View>
      </View>
      {collapsible ? (
        <TouchableOpacity
          onPress={() => setExpanded((v) => !v)}
          hitSlop={8}
          style={styles.readMore}
          accessibilityRole="button"
          accessibilityLabel={expanded ? 'Show less' : 'Read more'}
        >
          <Text style={styles.readMoreText}>{expanded ? 'Show less' : 'Read more'}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
});

const TopicDetailsScreen = ({ topicId, hideTitle, episodeNumber, airingAtSec }: TopicDetailsScreenProps) => {
  const [loading, setLoading] = useState(true);
  const [topicDetails, setTopicDetails] = useState<ForumTopicResponse | null>(null);
  const [configError, setConfigError] = useState(false);
  const [posts, setPosts] = useState<ForumPost[]>([]);
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [totalPosts, setTotalPosts] = useState<number | null>(null);
  const [sortOrder, setSortOrder] = useState<TopicSortOrder>('oldest');
  const [pollOpen, setPollOpen] = useState(false);
  const [hideSpoilers, setHideSpoilers] = useState(true);
  const [revealedIds, setRevealedIds] = useState<ReadonlySet<number>>(() => new Set());
  const revealPost = useCallback((postId: number) => {
    setRevealedIds((prev) => (prev.has(postId) ? prev : new Set(prev).add(postId)));
  }, []);
  const [refreshing, setRefreshing] = useState(false);
  const [pageFailed, setPageFailed] = useState(false);
  const { text, subtext, cardBg, border, hex } = useThemeColors();

  // Spoiler guard is on by default (when an episode is known) and remembers the viewer's choice.
  useEffect(() => {
    AsyncStorage.getItem(SPOILER_GUARD_KEY)
      .then((v) => {
        if (v === '0') setHideSpoilers(false);
      })
      .catch(() => {});
  }, []);
  const toggleSpoilerGuard = useCallback(() => {
    setHideSpoilers((prev) => {
      AsyncStorage.setItem(SPOILER_GUARD_KEY, prev ? '0' : '1').catch(() => {});
      return !prev;
    });
  }, []);

  const displayedPosts = useMemo(
    () => sortPostsForDisplay(posts, sortOrder),
    [posts, sortOrder]
  );

  /** Cache keys of the pages currently shown (subscribed for background updates). */
  const [loadedKeys, setLoadedKeys] = useState<string[]>([]);
  const lastKeyRef = React.useRef<string | null>(null);

  const fetchTopicDetails = async (url?: string, force = false) => {
    setLoading(true);
    const isInitial = !url;
    try {
      // Cached pages render instantly; stale last pages revalidate in the background and
      // arrive through the subscription below (no reload, no remount).
      const { page, key } = await loadTopicPage(topicId, url, { airingAtSec, force });
      lastKeyRef.current = key;
      setLoadedKeys((prev) => (prev.includes(key) ? prev : isInitial ? [key] : [...prev, key]));
      if (isInitial && page.response) setTopicDetails(page.response);
      const newPosts = page.posts ?? [];
      if (isInitial) {
        setPosts(Array.isArray(newPosts) ? newPosts : []);
      } else {
        setPosts((prev) => mergePosts(prev, newPosts));
      }
      setNextPage(page.nextPage ?? null);
      if (typeof page.total === 'number') setTotalPosts(page.total);
    } catch (err) {
      setConfigError(isMalConfigError(err));
      if (isInitial) {
        setTopicDetails(null);
        setPosts([]);
        setNextPage(null);
        setTotalPosts(null);
      } else {
        // Keep what is already loaded; let the user retry from the footer.
        setPageFailed(true);
      }
    } finally {
      setLoading(false);
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      setNextPage(null);
      await fetchTopicDetails(undefined, true);
    } finally {
      setRefreshing(false);
    }
  };

  // Background revalidation results: append new posts, never replace the list (stable keys).
  useEffect(() => {
    const unsubs: (() => void)[] = [];
    for (const key of loadedKeys) {
      for (const ns of [TOPIC_LAST_NS, TOPIC_PAGE_NS]) {
        unsubs.push(
          subscribe<CachedTopicPage>(ns, key, (data) => {
            if (!data || !Array.isArray(data.posts)) return;
            setPosts((prev) => (newPostsOnly(prev, data.posts).length ? mergePosts(prev, data.posts) : prev));
            if (key === lastKeyRef.current) {
              setNextPage((prev) => (prev == null ? data.nextPage ?? null : prev));
            }
            if (typeof data.total === 'number') setTotalPosts(data.total);
          })
        );
      }
    }
    return () => unsubs.forEach((u) => u());
  }, [loadedKeys]);

  const loadNextPage = () => {
    if (!nextPage || loading) return;
    setPageFailed(false);
    fetchTopicDetails(nextPage);
  };

  useEffect(() => {
    setPageFailed(false);
    fetchTopicDetails();
  }, [topicId]);

  // "Newest" is only meaningful over the whole thread, so pull in the remaining pages
  // (capped) instead of sorting just the first page.
  const MAX_AUTOLOAD_POSTS = 600;
  const loadingAllForNewest =
    sortOrder === 'newest' && !!nextPage && !pageFailed && posts.length < MAX_AUTOLOAD_POSTS;
  useEffect(() => {
    if (loadingAllForNewest && !loading) loadNextPage();
  }, [loadingAllForNewest, loading, nextPage]);

  /** Episode polls are "N out of 5" ratings: summarise as an average instead of a screen-tall card. */
  const renderPoll = (poll: ForumPoll) => {
    const totalVotes = poll.options.reduce((sum, o) => sum + o.votes, 0);
    let ratingSum = 0;
    let ratingVotes = 0;
    for (const o of poll.options) {
      const m = o.text.match(/^(\d+)\s+out of\s+5/i);
      if (m) {
        ratingSum += parseInt(m[1], 10) * o.votes;
        ratingVotes += o.votes;
      }
    }
    const isRating = ratingVotes > 0 && ratingVotes >= totalVotes * 0.9;
    const summary = isRating
      ? `★ ${(ratingSum / ratingVotes).toFixed(2)} / 5 · ${totalVotes.toLocaleString()} votes`
      : `${totalVotes.toLocaleString()} vote${totalVotes !== 1 ? 's' : ''}`;
    return (
      <View className={`${cardBg} rounded-xl mt-2 border ${border}`} style={styles.pollCard}>
        <TouchableOpacity
          onPress={() => setPollOpen((v) => !v)}
          style={[styles.pollHeader, !pollOpen && { borderBottomWidth: 0 }]}
          accessibilityRole="button"
          accessibilityLabel={pollOpen ? 'Hide poll results' : 'Show poll results'}
        >
          <View style={{ flex: 1 }}>
            <Text className={`${subtext} text-xs font-semibold uppercase tracking-wide`} style={styles.pollLabel}>
              {isRating ? 'Episode rating' : 'Poll'}{poll.closed ? ' · closed' : ''}
            </Text>
            <Text className={`${text} font-semibold`} style={styles.pollSummary} numberOfLines={1}>
              {summary}
            </Text>
          </View>
          <Text className="text-primary text-xs font-semibold">{pollOpen ? 'Hide' : 'Details'}</Text>
        </TouchableOpacity>
        {pollOpen ? (
          <View style={styles.pollOptions}>
            <Text className={`${text} font-semibold`} style={styles.pollQuestion}>
              {poll.question}
            </Text>
            {poll.options.map((option) => {
              const pct = totalVotes > 0 ? (option.votes / totalVotes) * 100 : 0;
              return (
                <View key={option.id} style={styles.pollOptionRow}>
                  <View style={styles.pollOptionBarBg}>
                    <View style={[styles.pollOptionBarFill, { width: `${pct}%` }]} />
                  </View>
                  <View style={styles.pollOptionContent}>
                    <Text className={`${text} text-sm`} style={styles.pollOptionText} numberOfLines={2}>
                      {option.text}
                    </Text>
                    <Text className="text-primary text-xs font-semibold" style={styles.pollOptionVotes}>
                      {option.votes} {option.votes === 1 ? 'vote' : 'votes'}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}
      </View>
    );
  };

  const opPost = posts.find((p) => p.number === 1);
  const opUsername = opPost?.created_by?.name ?? null;

  const renderCommentItem = useCallback(
    ({ item }: { item: ForumPost }) => {
      let spoilerEpisode: number | null = null;
      if (hideSpoilers && episodeNumber != null && item.number !== 1) {
        const mentioned = getMentionedEpisode(item.body);
        if (mentioned != null && mentioned > episodeNumber) spoilerEpisode = mentioned;
      }
      return (
        <CommentRow
          post={item}
          opUsername={opUsername}
          textClass={text}
          subtextClass={subtext}
          spoilerEpisode={spoilerEpisode}
          revealed={revealedIds.has(item.id)}
          onReveal={revealPost}
        />
      );
    },
    [opUsername, text, subtext, hideSpoilers, episodeNumber, revealedIds, revealPost]
  );

  const keyExtractor = useCallback((post: ForumPost) => String(post.id), []);

  if (loading && posts.length === 0) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="small" color={ACCENT.primary} />
        <Text className={`${subtext} text-sm mt-2`}>Loading comments…</Text>
      </View>
    );
  }

  if (!topicDetails && posts.length === 0) {
    return (
      <View style={styles.centered}>
        <Text className={`${subtext} text-sm`} style={{ textAlign: 'center', paddingHorizontal: 24 }}>
          {configError
            ? "Couldn't load this discussion: this build has no MyAnimeList API key (MAL_CLIENT_ID)."
            : "Couldn't load this discussion"}
        </Text>
      </View>
    );
  }

  const commentCount = totalPosts ?? posts.length;

  /** Compact controls row, pinned above the list so it never scrolls away. */
  const controls = posts.length > 0 ? (
    <View style={styles.controlsBar}>
      <TouchableOpacity
        onPress={() => Linking.openURL(`https://myanimelist.net/forum/?topicid=${topicId}`).catch(() => {})}
        style={{ flexShrink: 1 }}
        accessibilityRole="link"
        accessibilityLabel="Open this thread on MyAnimeList"
      >
        <Text className={subtext} style={styles.commentsHeading} numberOfLines={1}>
          {commentCount} comment{commentCount !== 1 ? 's' : ''} ↗
        </Text>
      </TouchableOpacity>
      <View style={styles.sortRow}>
        {episodeNumber != null ? (
          <TouchableOpacity
            onPress={toggleSpoilerGuard}
            style={[styles.sortChip, hideSpoilers && styles.sortChipActive]}
            accessibilityRole="switch"
            accessibilityState={{ checked: hideSpoilers }}
            accessibilityLabel={`Hide comments mentioning episodes after ${episodeNumber}`}
          >
            <Text
              style={[
                styles.sortChipText,
                { color: hex.textSecondary },
                hideSpoilers && styles.sortChipTextActive,
              ]}
            >
              Spoiler guard
            </Text>
          </TouchableOpacity>
        ) : null}
        {(['oldest', 'newest'] as const).map((order) => (
          <TouchableOpacity
            key={order}
            onPress={() => setSortOrder(order)}
            style={[styles.sortChip, sortOrder === order && styles.sortChipActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: sortOrder === order }}
          >
            <Text
              style={[
                styles.sortChipText,
                { color: hex.textSecondary },
                sortOrder === order && styles.sortChipTextActive,
              ]}
            >
              {order === 'oldest' ? 'Oldest' : 'Newest'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  ) : null;

  const listHeader = (
    <>
      {!hideTitle && (
        <Text
          className={`${text} font-bold`}
          style={styles.threadTitle}
          numberOfLines={2}
        >
          {topicDetails?.data?.title}
        </Text>
      )}
      {topicDetails?.data?.poll ? renderPoll(topicDetails.data.poll) : null}
    </>
  );

  const listFooter = pageFailed ? (
    <TouchableOpacity onPress={loadNextPage} style={styles.loadMore} accessibilityRole="button">
      <Text className="text-primary font-semibold text-sm">Couldn't load more comments · Retry</Text>
    </TouchableOpacity>
  ) : nextPage ? (
    <View style={[styles.loadMore, styles.loadMoreFixed]}>
      <ActivityIndicator size="small" color={ACCENT.primary} />
      {loadingAllForNewest ? (
        <Text className={`${subtext} text-xs mt-1`}>
          Loading all comments for newest-first… {posts.length}
          {typeof totalPosts === 'number' ? ` / ${totalPosts}` : ''}
        </Text>
      ) : null}
    </View>
  ) : undefined;

  return (
    <View style={styles.scroll}>
      {controls}
      <FlatList
        data={displayedPosts}
        renderItem={renderCommentItem}
        keyExtractor={keyExtractor}
        ListHeaderComponent={listHeader}
        ListFooterComponent={listFooter}
        contentContainerStyle={styles.scrollContent}
        style={styles.scroll}
        showsVerticalScrollIndicator={true}
        nestedScrollEnabled={true}
        keyboardShouldPersistTaps="handled"
        // Android's clipped-subview recycling detaches rows whose height changes after layout
        // (collapse, spoiler reveal, late images), which blanked/flickered the bottom of the list
        // and could swallow taps on freshly revealed content.
        removeClippedSubviews={false}
        initialNumToRender={15}
        maxToRenderPerBatch={10}
        windowSize={10}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={ACCENT.primary} />
        }
        onEndReached={sortOrder === 'oldest' && !loading ? loadNextPage : undefined}
        onEndReachedThreshold={0.6}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    minHeight: 0,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 100,
  },
  threadTitle: {
    fontSize: 15,
    marginBottom: 10,
    lineHeight: 20,
  },
  controlsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 6,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(156,163,175,0.25)',
  },
  spoilerRow: {
    marginTop: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: 'rgba(156,163,175,0.15)',
  },
  spoilerText: {
    fontSize: 12,
    fontStyle: 'italic',
  },
  commentsHeading: {
    flexShrink: 1,
    fontSize: 12,
  },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sortLabel: {
    fontSize: 12,
  },
  sortChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(156,163,175,0.2)',
  },
  sortChipActive: {
    backgroundColor: 'rgba(74, 124, 124, 0.3)',
  },
  sortChipText: {
    fontSize: 12,
    fontWeight: '500',
  },
  sortChipTextActive: {
    color: ACCENT.primary,
    fontWeight: '600',
  },
  sortHint: {
    marginBottom: 8,
    fontSize: 11,
    fontStyle: 'italic',
  },
  commentRow: {
    marginBottom: 12,
  },
  commentCard: {
    marginTop: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(156,163,175,0.09)',
  },
  commentCardOp: {
    backgroundColor: 'rgba(74, 124, 124, 0.13)',
  },
  postNumber: {
    fontSize: 11,
    fontWeight: '600',
    marginLeft: 8,
  },
  readMore: {
    alignSelf: 'flex-start',
    marginTop: 6,
    paddingVertical: 2,
  },
  readMoreText: {
    color: ACCENT.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  commentRowReply: {
    marginLeft: 0,
  },
  replyBar: {
    position: 'absolute',
    left: 0,
    top: 8,
    bottom: 8,
    width: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(74, 124, 124, 0.4)',
  },
  commentMain: {},
  commentMainIndent: {
    marginLeft: 12,
  },
  commentHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  replyToLine: {
    fontSize: 11,
    marginBottom: 4,
  },
  replyToName: {
    color: ACCENT.primary,
    fontWeight: '600',
  },
  avatarWrap: {
    marginRight: 10,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  avatarPlaceholder: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(74, 124, 124, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: {
    fontSize: 14,
    fontWeight: '600',
    color: ACCENT.primary,
  },
  commentMeta: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  authorName: {
    fontSize: 13,
  },
  opBadge: {
    backgroundColor: 'rgba(74, 124, 124, 0.35)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  opBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: ACCENT.primary,
    letterSpacing: 0.5,
  },
  time: {
    fontSize: 12,
  },
  loadMore: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  /** Constant height so the spinner appearing/disappearing between pages can't shift the list. */
  loadMoreFixed: { minHeight: 64, justifyContent: 'center' },
  // Poll
  pollCard: {
    overflow: 'hidden',
    padding: 0,
  },
  pollHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(156,163,175,0.2)',
  },
  pollSummary: {
    fontSize: 15,
    marginTop: 2,
  },
  pollLabel: {
    letterSpacing: 0.8,
  },
  pollStatusBadge: {
    backgroundColor: 'rgba(74, 124, 124, 0.25)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  pollStatusClosed: {
    backgroundColor: 'rgba(107, 114, 128, 0.3)',
  },
  pollStatusText: {
    fontSize: 11,
    fontWeight: '600',
    color: ACCENT.primary,
    letterSpacing: 0.3,
  },
  pollQuestion: {
    fontSize: 15,
    lineHeight: 22,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
  },
  pollOptions: {
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  pollOptionRow: {
    marginBottom: 12,
  },
  pollOptionBarBg: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(156,163,175,0.2)',
    overflow: 'hidden',
    marginBottom: 6,
  },
  pollOptionBarFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: ACCENT.primary,
  },
  pollOptionContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  pollOptionText: {
    flex: 1,
    marginRight: 8,
  },
  pollOptionVotes: {
    marginLeft: 4,
  },
  pollTotal: {
    fontSize: 12,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 14,
  },
});

export default TopicDetailsScreen;
