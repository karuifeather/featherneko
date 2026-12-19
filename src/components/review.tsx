import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { Image } from 'expo-image';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft, faThumbsUp, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { postJsonWithSourceHealth } from '@/cache/fetchWithSourceHealth';
import { useCachedQuery } from '@/cache/query/useCachedQuery';
import { cachedQuery } from '@/cache/query/cachedQuery';
import { useSelectedAnime } from '@/context/anime-provider';
import { RichContent } from '@/content/rich-text';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT, RADIUS, SEMANTIC } from '@/constants/designTokens';
import { heroDragProps, reportListAtTop, type HeroDragHandlers } from '@/components/collapsible-hero';

interface Review {
  id: number;
  body: string;
  summary: string;
  createdAt?: number;
  user: {
    name?: string;
    avatar?: {
      medium: string;
    };
  };
  rating: number;
  ratingAmount: number;
  score: number;
  userRating: string;
  media: {
    title: {
      english: string;
    };
  };
}

interface ScrollProps extends HeroDragHandlers {
  onScroll: import('react-native').ScrollViewProps['onScroll'];
  scrollEventThrottle: number;
  /** Top padding so content starts below the (overlaid) expanded hero. */
  contentInsetTop?: number;
}

const REVIEWS_QUERY = `
  query ($mal_id: Int) {
    Page {
      media(idMal_in: [$mal_id], type: ANIME) {
        reviews(sort: RATING_DESC) {
          nodes {
            id
            summary
            createdAt
            user { name avatar { medium } }
            rating
            ratingAmount
            score
          }
          pageInfo { currentPage hasNextPage total }
        }
      }
    }
  }
`;

const REVIEW_BODY_QUERY = `
  query Review($reviewId: Int, $asHtml: Boolean) {
    Review(id: $reviewId) {
      body(asHtml: $asHtml)
      createdAt
      user { name avatar { medium } }
    }
  }
`;

type ReviewBody = {
  body?: string;
  createdAt?: number;
  user?: { name?: string; avatar?: { medium: string } };
};

const COOLDOWN_SECONDS = 60;

function scoreColor(score?: number): string {
  if (score == null) return ACCENT.primary;
  if (score >= 75) return SEMANTIC.success;
  if (score >= 50) return SEMANTIC.warning;
  return SEMANTIC.destructive;
}

function approvalPct(r?: Review | null): number | null {
  if (!r || !r.ratingAmount || r.ratingAmount <= 0) return null;
  return Math.round((r.rating / r.ratingAmount) * 100);
}

function formatReviewDate(timestamp?: number): string {
  if (!timestamp) return '';
  return new Date(timestamp * 1000).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

const ScoreBadge: React.FC<{ score?: number; size?: number }> = ({ score, size = 48 }) => {
  const c = scoreColor(score);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 2,
        borderColor: c,
        backgroundColor: `${c}22`,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: c, fontSize: size * 0.38, fontWeight: '800' }}>{score ?? '—'}</Text>
    </View>
  );
};

const Avatar: React.FC<{ uri?: string; size: number }> = ({ uri, size }) =>
  uri ? (
    <Image cachePolicy="memory-disk" source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} />
  ) : (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: ACCENT.primary }} />
  );

const ReviewsComponent: React.FC<{
  mal_id: number;
  scrollProps?: ScrollProps;
  /** Reports whether a single review is open so the host can route Back to "All reviews". */
  onReviewOpenChange?: (open: boolean) => void;
  /** Host fills this with a function that closes the open review (returns true if one was open). */
  closeReviewRef?: React.MutableRefObject<(() => boolean) | null>;
}> = ({ mal_id, scrollProps, onReviewOpenChange, closeReviewRef }) => {
  const [selectedReview, setSelectedReview] = useState<Review | null>(null);
  const reviewOpenRef = React.useRef(false);
  reviewOpenRef.current = selectedReview != null;
  useEffect(() => {
    onReviewOpenChange?.(selectedReview != null);
  }, [selectedReview != null]);
  // Opening / closing a review swaps the scroll view (new one starts at 0): re-expand the hero.
  useEffect(() => {
    reportListAtTop(scrollProps?.onScroll);
  }, [selectedReview?.id, scrollProps?.onScroll]);
  useEffect(() => {
    if (closeReviewRef) {
      closeReviewRef.current = () => {
        if (!reviewOpenRef.current) return false;
        setSelectedReview(null);
        return true;
      };
    }
    return () => {
      if (closeReviewRef) closeReviewRef.current = null;
      onReviewOpenChange?.(false);
    };
  }, []);
  const [cooldownSecondsLeft, setCooldownSecondsLeft] = useState<number | null>(null);
  const { bg, hex } = useThemeColors();
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const { selectedAnime } = useSelectedAnime();
  const ctx = useMemo(() => ({ animeStatus: selectedAnime?.status ?? undefined }), [selectedAnime?.status]);

  const {
    data: reviewData,
    error,
    refetch,
  } = useCachedQuery<Review[]>(
    'ANILIST_REVIEWS',
    mal_id ? String(mal_id) : null,
    async () => {
      const response = await postJsonWithSourceHealth(
        'https://graphql.anilist.co',
        { query: REVIEWS_QUERY, variables: { mal_id } },
        { source: 'anilist', namespace: 'ANILIST_REVIEWS' }
      );
      const nodes =
        (response?.data as { data?: { Page?: { media?: Array<{ reviews?: { nodes?: unknown[] } }> } } })?.data?.Page?.media?.[0]?.reviews?.nodes ?? [];
      return nodes as Review[];
    },
    ctx
  );
  const reviews = reviewData ?? [];
  const rateLimited =
    error != null &&
    reviews.length === 0 &&
    (error as { response?: { status?: number } })?.response?.status === 429;

  // 429 with nothing to show: count down, then retry once.
  useEffect(() => {
    if (!rateLimited) {
      setCooldownSecondsLeft(null);
      return;
    }
    setCooldownSecondsLeft(COOLDOWN_SECONDS);
    const interval = setInterval(() => {
      setCooldownSecondsLeft((prev) => (prev == null || prev <= 0 ? 0 : prev - 1));
    }, 1000);
    const retry = setTimeout(() => {
      refetch(false).catch(() => {});
    }, COOLDOWN_SECONDS * 1000);
    return () => {
      clearInterval(interval);
      clearTimeout(retry);
    };
  }, [rateLimited]);

  const handleSelectedReview = (review: Review) => {
    if (loadingId != null) return;
    setLoadingId(review.id);
    const fetchBody = async () => {
      try {
        // Review bodies never change in practice: cached 90 d soft, 1 y hard (ANILIST_REVIEW_BODY).
        const r = await cachedQuery<ReviewBody>(
          'ANILIST_REVIEW_BODY',
          String(review.id),
          async () => {
            const { data: res } = await postJsonWithSourceHealth(
              'https://graphql.anilist.co',
              { query: REVIEW_BODY_QUERY, variables: { reviewId: review.id, asHtml: true } },
              { source: 'anilist', namespace: 'ANILIST_REVIEW_BODY' }
            );
            const out = (res as { data?: { Review?: ReviewBody } })?.data?.Review;
            if (!out) throw new Error('No review body');
            return out;
          },
          ctx,
          { validate: (d) => typeof d?.body === 'string' && d.body.length > 0 }
        );
        setSelectedReview({
          ...review,
          body: r?.body ?? review.body,
          createdAt: r?.createdAt ?? review.createdAt,
          user: r?.user ? { name: r.user.name, avatar: r.user.avatar } : review.user,
        });
      } catch (error: unknown) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status === 429) {
          if (__DEV__) console.warn('AniList rate limited (429); skipping review body.');
          return;
        }
        if (__DEV__) console.error('Error fetching review body:', error as Error);
      }
    };
    fetchBody().finally(() => setLoadingId(null));
  };

  const renderReviewSummary = ({ item }: { item: Review }) => {
    const pct = approvalPct(item);
    const busy = loadingId === item.id;
    return (
      <TouchableOpacity
        onPress={() => handleSelectedReview(item)}
        activeOpacity={0.8}
        style={{
          backgroundColor: hex.surface,
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: hex.border,
          padding: 14,
          marginBottom: 12,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
          <Avatar uri={item.user?.avatar?.medium} size={32} />
          <View style={{ flex: 1, marginLeft: 10, minWidth: 0 }}>
            <Text style={{ color: hex.text, fontSize: 13, fontWeight: '600' }} numberOfLines={1}>
              {item.user?.name ?? 'Anonymous'}
            </Text>
            {item.createdAt ? (
              <Text style={{ color: hex.textTertiary, fontSize: 11, marginTop: 1 }}>
                {formatReviewDate(item.createdAt)}
              </Text>
            ) : null}
          </View>
          <ScoreBadge score={item.score} size={44} />
        </View>
        <Text
          style={{ color: hex.text, fontSize: 15, lineHeight: 21, fontWeight: '500' }}
          numberOfLines={3}
          ellipsizeMode="tail"
        >
          {item.summary || 'No summary'}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
          <FontAwesomeIcon icon={faThumbsUp} size={11} color={hex.textSecondary} />
          <Text style={{ color: hex.textSecondary, fontSize: 12, marginLeft: 6, flex: 1 }}>
            {pct != null ? `${pct}% found helpful · ${item.rating}/${item.ratingAmount}` : 'No votes yet'}
          </Text>
          {busy ? (
            <ActivityIndicator size="small" color={ACCENT.primary} />
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={{ color: ACCENT.primary, fontSize: 12, fontWeight: '600', marginRight: 4 }}>
                Read
              </Text>
              <FontAwesomeIcon icon={faChevronRight} size={10} color={ACCENT.primary} />
            </View>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  const renderReviewDetails = () => {
    const pct = approvalPct(selectedReview);
    const userName = selectedReview?.user?.name ?? 'Anonymous';
    const dateStr = formatReviewDate(selectedReview?.createdAt);

    return (
      <View className={`flex-1 ${bg}`}>
        <ScrollView
          className="flex-1"
          contentContainerStyle={{
            paddingHorizontal: 20,
            paddingTop: 12 + (scrollProps?.contentInsetTop ?? 0),
            paddingBottom: 48,
          }}
          showsVerticalScrollIndicator={false}
          onScroll={scrollProps?.onScroll}
          {...heroDragProps(scrollProps)}
          scrollEventThrottle={scrollProps?.scrollEventThrottle ?? 16}
        >
        <View style={{ marginBottom: 16 }}>
          <TouchableOpacity
            onPress={() => setSelectedReview(null)}
            activeOpacity={0.8}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              alignSelf: 'flex-start',
              backgroundColor: hex.elevated,
              borderRadius: RADIUS.pill,
              paddingVertical: 8,
              paddingLeft: 12,
              paddingRight: 16,
            }}
          >
            <FontAwesomeIcon icon={faChevronLeft} size={12} color={hex.text} />
            <Text style={{ color: hex.text, fontSize: 13, fontWeight: '600', marginLeft: 8 }}>All reviews</Text>
          </TouchableOpacity>
        </View>
          <Text
            style={{ color: hex.text, fontSize: 24, fontWeight: '800', lineHeight: 31, letterSpacing: -0.3 }}
          >
            {selectedReview?.summary}
          </Text>

          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 18, marginBottom: 18 }}>
            <Avatar uri={selectedReview?.user?.avatar?.medium} size={40} />
            <View style={{ flex: 1, marginLeft: 12, minWidth: 0 }}>
              <Text style={{ color: hex.text, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>
                {userName}
              </Text>
              {dateStr ? (
                <Text style={{ color: hex.textTertiary, fontSize: 12, marginTop: 2 }}>{dateStr}</Text>
              ) : null}
            </View>
            <ScoreBadge score={selectedReview?.score} size={52} />
          </View>

          <View style={{ height: 1, backgroundColor: hex.border, marginBottom: 20 }} />

          <RichContent content={selectedReview?.body || ''} source="anilist-review" />

          <View
            style={{
              marginTop: 28,
              backgroundColor: hex.surface,
              borderRadius: RADIUS.xl,
              borderWidth: 1,
              borderColor: hex.border,
              padding: 16,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
              <FontAwesomeIcon icon={faThumbsUp} size={14} color={ACCENT.primary} />
              <Text style={{ color: hex.text, fontSize: 15, fontWeight: '700', marginLeft: 8 }}>
                {pct != null ? `${pct}% found this helpful` : 'No votes yet'}
              </Text>
            </View>
            <View style={{ height: 6, borderRadius: 3, backgroundColor: hex.border, overflow: 'hidden' }}>
              <View
                style={{ height: 6, width: `${pct ?? 0}%`, backgroundColor: ACCENT.primary, borderRadius: 3 }}
              />
            </View>
            {pct != null ? (
              <Text style={{ color: hex.textSecondary, fontSize: 12, marginTop: 8 }}>
                {selectedReview?.rating} of {selectedReview?.ratingAmount} readers voted it helpful
              </Text>
            ) : null}
          </View>
        </ScrollView>
      </View>
    );
  };

  return (
    <View className={`flex-1 ${bg}`}>
      {selectedReview ? (
        renderReviewDetails()
      ) : (
        <FlatList
          data={reviews}
          keyExtractor={(item) => `review-${item.id}`}
          renderItem={renderReviewSummary}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 16, paddingBottom: 32, paddingTop: 12 + (scrollProps?.contentInsetTop ?? 0) }}
          onScroll={scrollProps?.onScroll}
          {...heroDragProps(scrollProps)}
          scrollEventThrottle={scrollProps?.scrollEventThrottle ?? 16}
          ListHeaderComponent={
            reviews.length > 0 ? (
              <Text style={{ color: hex.textSecondary, fontSize: 12, fontWeight: '600', letterSpacing: 0.6, marginBottom: 12, textTransform: 'uppercase' }}>
                {reviews.length} {reviews.length === 1 ? 'review' : 'reviews'} · most helpful first
              </Text>
            ) : undefined
          }
          ListEmptyComponent={
            <View className="py-8">
              {rateLimited && cooldownSecondsLeft != null ? (
                <>
                  <Text style={{ color: hex.textSecondary, textAlign: 'center', marginBottom: 4 }}>
                    Reviews are temporarily rate-limited by AniList.
                  </Text>
                  <Text style={{ color: hex.textSecondary, textAlign: 'center' }}>
                    Fetching again in ~{cooldownSecondsLeft}s…
                  </Text>
                </>
              ) : (
                <Text style={{ color: hex.textSecondary, textAlign: 'center' }}>No reviews yet.</Text>
              )}
            </View>
          }
        />
      )}
    </View>
  );
};

export default ReviewsComponent;
