import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  View,
  Text,
  Animated,
  TouchableOpacity,
  useWindowDimensions,
  FlatList,
  NativeSyntheticEvent,
  NativeScrollEvent,
  Pressable,
} from 'react-native';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useDispatch, useSelector } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faPlus, faCheck, faCircleInfo } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import type { RootState } from '@/state/store';
import { WatchlistAddControl } from '@/components/watchlist-add-control';
import { removeFromWatchlist } from '@/state/watchlistSlice';
import { selectWatchlistMalIds } from '@/state/selectors';
import { BlurTargetView, BlurView } from 'expo-blur';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useEdgeToEdgeInsets } from '@/hooks/useEdgeToEdgeInsets';
import { DARK_HEX, LIGHT_HEX, TYPOGRAPHY } from '@/constants/designTokens';
import { ACCENT } from '@/constants/colors';
import { sanitizeContinueEntries } from '@/utils/animeUi';
import { useIsScreenActive } from '@/hooks/useIsScreenActive';
import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { getDisplayTitle, titleFields } from '@/utils/displayTitle';
import { useTitleLanguage } from '@/hooks/useDisplayTitle';

const HERO_BASE_HEIGHT = 280;
const PADDING_H = 16;

interface Anime {
  id: number;
  idMal: number;
  title: { romaji: string; english: string };
  coverImage: { large: string };
  bannerImage: string;
  description: string;
}

function stripHtmlTags(html: string): string {
  if (!html) return '';
  return html.replace(/<\/?[^>]+(>|$)/g, '').trim();
}

function shortenSynopsis(text: string, maxLen = 100): string {
  const stripped = stripHtmlTags(text);
  if (stripped.length <= maxLen) return stripped;
  return stripped.slice(0, maxLen).trim() + '…';
}

const REPEAT_COUNT = 3;

/** Hero overlay text is always light — gradient is dark in both themes */
const HERO_TEXT = DARK_HEX.text;
const HERO_TEXT_SECONDARY = 'rgba(244,244,245,0.88)';

const DOT_WIDTH = 6;
const DOT_ACTIVE_WIDTH = 20;

function PaginationDot({ active, isDark }: { active: boolean; isDark: boolean }) {
  const widthAnim = useRef(new Animated.Value(active ? DOT_ACTIVE_WIDTH : DOT_WIDTH)).current;

  useEffect(() => {
    Animated.timing(widthAnim, {
      toValue: active ? DOT_ACTIVE_WIDTH : DOT_WIDTH,
      duration: 250,
      useNativeDriver: false,
    }).start();
  }, [active, widthAnim]);

  return (
    <Animated.View
      style={{
        width: widthAnim,
        height: 6,
        borderRadius: 3,
        backgroundColor: active
          ? ACCENT.primary
          : isDark
            ? 'rgba(255,255,255,0.25)'
            : 'rgba(0,0,0,0.2)',
      }}
      accessibilityElementsHidden
    />
  );
}

interface CarouselHeroSlideProps {
  item: Anime;
  screenWidth: number;
  inWatchlist: boolean;
  heroTop: number;
  heroHeight: number;
  themeHex: typeof DARK_HEX | typeof LIGHT_HEX;
  onPressItem: (malId: number) => void;
  onPressWatchlist: (e: { stopPropagation: () => void }, item: Anime) => void;
}

function CarouselHeroSlide({
  item,
  screenWidth,
  inWatchlist,
  heroTop,
  heroHeight,
  themeHex,
  onPressItem,
  onPressWatchlist,
}: CarouselHeroSlideProps) {
  const blurTargetRef = useRef<ComponentRef<typeof View>>(null);
  const titlePref = useTitleLanguage();
  const title = getDisplayTitle(item.title, titlePref, 'Untitled');
  const hasBanner = !!item.bannerImage;
  const primaryImage = item.bannerImage || item.coverImage?.large || '';
  const coverFallback =
    item.bannerImage && item.coverImage?.large
      ? { uri: item.coverImage.large }
      : undefined;

  return (
    <Pressable
      onPress={() => onPressItem(item.idMal)}
      style={{ width: screenWidth, height: heroHeight }}
      accessibilityLabel={`${title}. Double tap to open.`}
      accessibilityRole="button"
    >
      {/* 1. Blurred background — same image, cover, full hero */}
      <BlurTargetView
        ref={blurTargetRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
        }}
      >
        <ImageWithFallback
          source={{ uri: primaryImage }}
          fallbackSource={coverFallback}
          style={{
            width: screenWidth,
            height: heroHeight,
          }}
          resizeMode="cover"
        />
      </BlurTargetView>
      <BlurView
        intensity={80}
        tint="dark"
        blurMethod="dimezisBlurView"
        blurTarget={blurTargetRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
        }}
      />
      {/* 2. Sharp image — aspect-ratio box on top */}
      <View
        style={{
          position: 'absolute',
          top: heroTop,
          left: 0,
          right: 0,
          width: screenWidth,
          aspectRatio: 16 / 9,
          overflow: 'hidden',
        }}
      >
        <ImageWithFallback
          source={{ uri: primaryImage }}
          fallbackSource={coverFallback}
          style={{
            width: '100%',
            height: '100%',
          }}
          resizeMode={hasBanner ? 'cover' : 'contain'}
        />
      </View>
      <LinearGradient
        colors={['transparent', 'rgba(0,0,0,0.52)', 'rgba(0,0,0,0.92)']}
        locations={[0, 0.45, 1]}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: '85%',
        }}
      />
      {/* Watchlist button — below header overlay */}
      <View
        style={{
          position: 'absolute',
          top: heroTop + 12,
          right: PADDING_H,
        }}
        pointerEvents="box-none"
      >
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={(e) => onPressWatchlist(e as unknown as { stopPropagation: () => void }, item)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: themeHex.cardOverlay,
          }}
          accessibilityLabel={inWatchlist ? 'Remove from watchlist' : 'Add to watchlist'}
          accessibilityRole="button"
        >
          <FontAwesomeIcon
            icon={inWatchlist ? faCheck : faPlus}
            size={11}
            color={HERO_TEXT}
          />
          <Text
            style={{
              color: HERO_TEXT,
              fontSize: 11,
              fontWeight: '600',
              marginLeft: 5,
            }}
          >
            {inWatchlist ? 'In list' : 'Watchlist'}
          </Text>
        </TouchableOpacity>
      </View>
      {/* Content */}
      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: PADDING_H,
          right: PADDING_H + 90,
          paddingBottom: 24,
        }}
      >
        <Text
          style={{
            // screenTitle (22) — heroTitle (28) is too large for the carousel card
            fontSize: TYPOGRAPHY.screenTitle.fontSize,
            fontWeight: '700',
            color: HERO_TEXT,
            textShadowColor: 'rgba(0,0,0,0.85)',
            textShadowOffset: { width: 0, height: 2 },
            textShadowRadius: 6,
            letterSpacing: -0.3,
            lineHeight: TYPOGRAPHY.screenTitle.lineHeight,
          }}
          numberOfLines={3}
          ellipsizeMode="tail"
        >
          {title}
        </Text>
        <Text
          style={{
            color: HERO_TEXT_SECONDARY,
            fontSize: 13,
            marginTop: 6,
            lineHeight: 18,
            textShadowColor: 'rgba(0,0,0,0.6)',
            textShadowOffset: { width: 0, height: 1 },
            textShadowRadius: 2,
          }}
          numberOfLines={2}
          ellipsizeMode="tail"
        >
          {shortenSynopsis(item.description || '')}
        </Text>
        <TouchableOpacity
          onPress={() => onPressItem(item.idMal)}
          activeOpacity={0.9}
          style={{
            marginTop: 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            alignSelf: 'flex-start',
          }}
          accessibilityLabel={`View details for ${title}`}
          accessibilityRole="button"
        >
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              backgroundColor: HERO_TEXT,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <FontAwesomeIcon icon={faCircleInfo} size={16} color="#0a0a0b" />
          </View>
          <Text style={{ color: HERO_TEXT, fontSize: 15, fontWeight: '600' }}>
            Details
          </Text>
        </TouchableOpacity>
      </View>
    </Pressable>
  );
}

export default function CarouselHeroSection({
  trendingAnime,
  inView = true,
}: {
  trendingAnime?: Anime[] | null;
  /** False when the host scroll view has scrolled the hero off-screen: pauses autoplay. */
  inView?: boolean;
}) {
  const router = useRouter();
  const dispatch = useDispatch();
  const { width: screenWidth } = useWindowDimensions();
  const { overlayHeaderHeight } = useEdgeToEdgeInsets();
  const { isDark, hex } = useThemeColors();
  const TOP_OFFSET = 14; // Reduced from overlayHeaderHeight for tighter header-to-hero gap
  // When Continue Watching renders above the hero it already clears the header,
  // so reserving header space here would leave a blurred empty band.
  const hasContinueRow =
    sanitizeContinueEntries(
      useSelector((state: RootState) => state.continueWatching?.entries)
    ).length > 0;
  const heroTop = hasContinueRow ? 0 : overlayHeaderHeight - TOP_OFFSET;
  const HERO_HEIGHT = HERO_BASE_HEIGHT + heroTop;
  const themeHex = isDark ? DARK_HEX : LIGHT_HEX;
  const watchlistIds = useSelector(selectWatchlistMalIds);
  const flatListRef = useRef<FlatList>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const screenActive = useIsScreenActive() && inView;
  const list = Array.isArray(trendingAnime) ? trendingAnime : [];
  const n = list.length;
  const infiniteData = n <= 1 ? list : Array(REPEAT_COUNT).fill(list).flat();
  const middleStart = n <= 1 ? 0 : n;

  useEffect(() => {
    if (n <= 1 || !screenActive) return;
    const interval = setInterval(() => {
      const nextLogical = (currentIndex + 1) % n;
      const nextVirtualIndex = middleStart + nextLogical;
      flatListRef.current?.scrollToIndex({
        animated: true,
        index: nextVirtualIndex,
      });
      setCurrentIndex(nextLogical);
    }, 5000);
    return () => clearInterval(interval);
  }, [currentIndex, n, middleStart, screenActive]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offset = e.nativeEvent.contentOffset.x;
    if (n <= 1 || screenWidth <= 0) return;
    const rawIndex = Math.round(offset / screenWidth);
    const logical = ((rawIndex % n) + n) % n;
    setCurrentIndex(logical);
  };

  const onMomentumScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (n <= 1 || screenWidth <= 0) return;
    const offset = e.nativeEvent.contentOffset.x;
    const sectionSize = n * screenWidth;
    if (offset < sectionSize) {
      flatListRef.current?.scrollToOffset({
        offset: offset + sectionSize,
        animated: false,
      });
    } else if (offset >= 2 * sectionSize) {
      flatListRef.current?.scrollToOffset({
        offset: offset - sectionSize,
        animated: false,
      });
    }
  };

  const getItemLayout = (_: unknown, index: number) => ({
    length: screenWidth,
    offset: screenWidth * index,
    index,
  });

  const [addCandidate, setAddCandidate] = useState<React.ComponentProps<typeof WatchlistAddControl>['candidate']>(null);

  const handleWatchlistPress = (e: { stopPropagation: () => void }, item: Anime) => {
    e.stopPropagation();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const malId = item.idMal;
    if (watchlistIds.includes(malId)) {
      dispatch(removeFromWatchlist(malId));
    } else {
      setAddCandidate({
        malId,
        anilistId: item.id,
        ...titleFields(item.title),
        coverImage: item.coverImage?.large,
      });
    }
  };

  const renderItem = ({ item }: { item: Anime }) => (
    <CarouselHeroSlide
      item={item}
      screenWidth={screenWidth}
      inWatchlist={watchlistIds.includes(item.idMal)}
      heroTop={heroTop}
      heroHeight={HERO_HEIGHT}
      themeHex={themeHex}
      onPressItem={(malId) => router.push(`/(root)/anime/details/${malId}`)}
      onPressWatchlist={handleWatchlistPress}
    />
  );

  if (n === 0) return null;

  return (
    <View style={{ marginBottom: 8 }}>
      <FlatList
        ref={flatListRef}
        data={infiniteData}
        renderItem={renderItem}
        keyExtractor={(item, index) => `hero-${item.idMal}-${index}`}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        initialScrollIndex={n > 1 ? middleStart : 0}
        getItemLayout={getItemLayout}
        onScroll={onScroll}
        onMomentumScrollEnd={onMomentumScrollEnd}
        scrollEventThrottle={16}
      />
      <WatchlistAddControl candidate={addCandidate} onClose={() => setAddCandidate(null)} toastPlacement="inline" />
      {list.length > 1 && (
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'center',
            alignItems: 'center',
            gap: 6,
            marginTop: 12,
          }}
          accessibilityLabel={`Featured anime ${currentIndex + 1} of ${list.length}`}
        >
          {list.map((_, i) => (
            <PaginationDot key={i} active={currentIndex === i} isDark={isDark} />
          ))}
        </View>
      )}
    </View>
  );
}
