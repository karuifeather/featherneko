import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { formatScore10 } from '@/utils/animeUi';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  Animated,
  Platform,
} from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft, faPlay, faPlus, faCheck, faListUl, faShareNodes } from '@fortawesome/free-solid-svg-icons';
import { LinearGradient } from 'expo-linear-gradient';

import { ImageWithFallback } from '@/components/ui/image-with-fallback';
import { GenreTag } from '@/components/ui/genre-tag';
import { SmartTitle } from '@/components/smart-title';
import { DARK_HEX, LIGHT_HEX, TYPOGRAPHY, RADIUS } from '@/constants/designTokens';

export const HERO_EXPANDED_HEIGHT = 320;
export const HERO_COLLAPSED_HEIGHT = 72;
/** Pixels of scroll over which the hero collapses (1:1 with the content scrolling under it). */
export const HERO_COLLAPSE_RANGE = HERO_EXPANDED_HEIGHT - HERO_COLLAPSED_HEIGHT;

/** Marks the synthetic event from reportListAtTop so the screen can also reset its drag gate. */
export const HERO_RESET_FLAG = 'heroListReset';

/**
 * Tell the hero the list under it is back at offset 0. Call whenever a tab swaps or remounts its
 * scroll view (loading skeleton, page change, review opened/closed): a fresh list starts at 0 but
 * emits no scroll event, so the hero would stay collapsed over a gap and then jump down (by the
 * stale offset) on the next touch, moving the rows out from under the finger.
 */
export function reportListAtTop(onScroll: unknown): void {
  if (typeof onScroll === 'function') {
    onScroll({ nativeEvent: { contentOffset: { x: 0, y: 0 }, [HERO_RESET_FLAG]: true } });
  }
}

/** Drag/momentum callbacks the details screen passes to each tab list (see hero-scroll-gate). */
export interface HeroDragHandlers {
  onScrollBeginDrag?: () => void;
  onScrollEndDrag?: () => void;
  onMomentumScrollBegin?: () => void;
  onMomentumScrollEnd?: () => void;
}

/** Spread onto a tab's ScrollView/FlatList so only user drags can collapse the hero. */
export function heroDragProps(p?: HeroDragHandlers | null): HeroDragHandlers {
  return {
    onScrollBeginDrag: p?.onScrollBeginDrag,
    onScrollEndDrag: p?.onScrollEndDrag,
    onMomentumScrollBegin: p?.onMomentumScrollBegin,
    onMomentumScrollEnd: p?.onMomentumScrollEnd,
  };
}

interface CollapsibleHeroProps {
  /** Vertical scroll offset of the active tab's list; drives the collapse continuously. */
  scrollY: Animated.Value;
  heroUri: string | null;
  title: string;
  averageScore?: number;
  episodes?: number;
  status?: string;
  genres?: string[];
  inWatchlist: boolean;
  onBack: () => void;
  /** Shows a share button top-right when set. */
  onShare?: () => void;
  onWatchPress: () => void;
  /** Smart label, e.g. 'Resume Ep 3 · 17m left' / 'Start Ep 1'. */
  watchLabel?: string;
  /** True when there is nothing to play yet (e.g. unreleased): CTA is shown dimmed and inert. */
  watchDisabled?: boolean;
  /**
   * Page data is still resolving: the CTA keeps its normal (active) style and label with a small
   * spinner, and a tap is queued and fired once loading finishes.
   */
  watchLoading?: boolean;
  onWatchlistPress: () => void;
  /** Opens the "Add to list" sheet (custom lists). Hidden when omitted. */
  onListsPress?: () => void;
  /** The series is in at least one custom list. */
  inCustomList?: boolean;
  coverImageUri?: string | null;
  isDark: boolean;
  insets: { top: number };
}

export function CollapsibleHero({
  scrollY,
  heroUri,
  title,
  averageScore,
  episodes,
  status,
  genres = [],
  inWatchlist,
  onBack,
  onShare,
  onWatchPress,
  watchLabel = 'Watch',
  watchDisabled = false,
  watchLoading = false,
  onWatchlistPress,
  onListsPress,
  inCustomList = false,
  coverImageUri,
  isDark,
  insets,
}: CollapsibleHeroProps) {
  const themeHex = isDark ? DARK_HEX : LIGHT_HEX;
  const elevatedBg = themeHex.elevated;
  const hasBanner = !!heroUri;

  // One continuous progress value: the hero height, both content layers' opacity derive
  // backdrop parallax all derive from the same scroll offset, so nothing ever "snaps".
  const clampedY = scrollY.interpolate({
    inputRange: [0, HERO_COLLAPSE_RANGE],
    outputRange: [0, HERO_COLLAPSE_RANGE],
    extrapolate: 'clamp',
  });
  const contentHeight = clampedY.interpolate({
    inputRange: [0, HERO_COLLAPSE_RANGE],
    outputRange: [HERO_EXPANDED_HEIGHT, HERO_COLLAPSED_HEIGHT],
  });
  const wrapperHeight = clampedY.interpolate({
    inputRange: [0, HERO_COLLAPSE_RANGE],
    outputRange: [HERO_EXPANDED_HEIGHT + insets.top, HERO_COLLAPSED_HEIGHT + insets.top],
  });
  const expandedOpacity = clampedY.interpolate({
    inputRange: [0, HERO_COLLAPSE_RANGE * 0.45],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });
  const collapsedOpacity = clampedY.interpolate({
    inputRange: [HERO_COLLAPSE_RANGE * 0.6, HERO_COLLAPSE_RANGE],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  // Only used to switch which layer receives touches; crossing the midpoint is rare, so this
  // re-renders at most once per collapse/expand.
  const [watchBusy, setWatchBusy] = useState(false);
  const busyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A tap while page data is still loading is queued and fired once it resolves.
  const watchQueued = useRef(false);
  const onWatchPressRef = useRef(onWatchPress);
  onWatchPressRef.current = onWatchPress;
  useEffect(() => () => {
    if (busyTimer.current) clearTimeout(busyTimer.current);
    watchQueued.current = false;
  }, []);
  const fireWatch = () => {
    setWatchBusy(true);
    if (busyTimer.current) clearTimeout(busyTimer.current);
    // The player opens over this screen; clear the busy state if we are still here.
    busyTimer.current = setTimeout(() => setWatchBusy(false), 2500);
    onWatchPressRef.current();
  };
  useEffect(() => {
    if (watchLoading || !watchQueued.current) return;
    watchQueued.current = false;
    // Data resolved to "nothing to play" (e.g. not yet released): drop the queued tap.
    if (watchDisabled) setWatchBusy(false);
    else fireWatch();
    // fireWatch reads the latest onWatchPress through a ref.
  }, [watchLoading, watchDisabled]);
  const handleWatchPress = () => {
    if (watchBusy || watchDisabled) return;
    if (watchLoading) {
      watchQueued.current = true;
      setWatchBusy(true);
      if (busyTimer.current) clearTimeout(busyTimer.current);
      // Never leave "Opening…" stuck if the data never resolves.
      busyTimer.current = setTimeout(() => {
        watchQueued.current = false;
        setWatchBusy(false);
      }, 10000);
      return;
    }
    fireWatch();
  };
  const [isCollapsed, setIsCollapsed] = useState(false);
  const collapsedRef = useRef(false);
  useEffect(() => {
    const id = scrollY.addListener(({ value }) => {
      const next = value > HERO_COLLAPSE_RANGE * 0.5;
      if (next !== collapsedRef.current) {
        collapsedRef.current = next;
        setIsCollapsed(next);
      }
    });
    return () => scrollY.removeListener(id);
  }, [scrollY]);

  return (
    <Animated.View style={[styles.heroWrapper, { height: wrapperHeight, paddingTop: insets.top }]}>
      <Animated.View style={[styles.heroContent, { height: contentHeight }]}>
      {/* Backdrop — only render a wide banner sharp. For poster-only anime, use a
          solid elevated surface so the portrait isn't cropped or blurred. */}
      {hasBanner ? (
        <ImageWithFallback
          source={{ uri: heroUri as string }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          fadeInDuration={350}
        />
      ) : coverImageUri ? (
        // No wide banner (common for upcoming shows): blur + scale the poster into an ambient
        // backdrop instead of leaving a flat block; the sharp poster card sits in front.
        <>
          <View style={[StyleSheet.absoluteFill, { backgroundColor: elevatedBg }]} />
          <Image cachePolicy="memory-disk"
            source={{ uri: coverImageUri }}
            style={[StyleSheet.absoluteFill, { transform: [{ scale: 1.35 }] }]}
            contentFit="cover"
            blurRadius={Platform.OS === 'android' ? 22 : 30}
          />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.28)' }]} />
        </>
      ) : (
        <LinearGradient
          colors={[elevatedBg, DARK_HEX.bg]}
          style={StyleSheet.absoluteFill}
        />
      )}
      <LinearGradient
        colors={['rgba(0,0,0,0.4)', 'rgba(0,0,0,0.6)', 'rgba(0,0,0,0.96)']}
        locations={[0, 0.35, 1]}
        style={StyleSheet.absoluteFill}
      />

      {/* Expanded state — title, metadata, genres, CTAs */}
      <Animated.View
        style={[styles.expandedContent, { opacity: expandedOpacity }]}
        pointerEvents={isCollapsed ? 'none' : 'auto'}
      >
        <View style={styles.expandedInner}>
          <View style={styles.expandedRow}>
            {/* Sharp foreground poster — only when no wide banner is available */}
            {!hasBanner && coverImageUri ? (
              <View style={styles.heroPosterCard}>
                <ImageWithFallback
                  source={{ uri: coverImageUri }}
                  style={styles.heroPosterImage}
                  resizeMode="cover"
                  fadeInDuration={350}
                />
              </View>
            ) : null}
            <View style={styles.expandedTextBlock}>
              <SmartTitle
                title={title}
                maxLines={3}
                className="text-white"
                expandable
                singleLine={false}
                textStyle={styles.heroTitle}
              />
              <View style={styles.metadataRow}>
                {formatScore10(averageScore) != null && (
                  <Text style={styles.metadataText}>★ {formatScore10(averageScore)}</Text>
                )}
                {episodes != null && (
                  <Text style={styles.metadataTextMuted}>· {episodes} eps</Text>
                )}
                {status != null && (
                  <Text style={styles.metadataTextMuted}>· {status.replace(/_/g, ' ')}</Text>
                )}
              </View>
              {genres.length > 0 && (
                <View style={styles.genresRow}>
                  {genres.slice(0, 4).map((g) => (
                    <GenreTag key={g} label={g} />
                  ))}
                </View>
              )}
            </View>
          </View>
          <View style={styles.ctaRow}>
            <Pressable
              onPress={handleWatchPress}
              disabled={watchDisabled}
              style={[styles.primaryCta, watchDisabled && styles.primaryCtaDisabled]}
              accessibilityLabel={watchBusy || watchLoading ? `${watchLabel}, loading` : watchLabel}
              accessibilityRole="button"
              accessibilityState={{ disabled: watchDisabled, busy: watchBusy || watchLoading }}
            >
              {watchBusy || watchLoading ? (
                <ActivityIndicator size="small" color="#0a0a0b" />
              ) : (
                !watchDisabled && <FontAwesomeIcon icon={faPlay} size={14} color="#0a0a0b" />
              )}
              <Text
                style={[styles.primaryCtaText, watchDisabled && styles.primaryCtaTextDisabled]}
                numberOfLines={1}
              >
                {watchBusy ? 'Opening…' : watchLabel}
              </Text>
            </Pressable>
            <Pressable
              onPress={onWatchlistPress}
              style={styles.secondaryCta}
              accessibilityLabel={inWatchlist ? 'Remove from watchlist' : 'Add to watchlist'}
              accessibilityRole="button"
            >
              <FontAwesomeIcon icon={inWatchlist ? faCheck : faPlus} size={12} color="#fff" />
              <Text style={styles.secondaryCtaText}>{inWatchlist ? 'In list' : 'Watchlist'}</Text>
            </Pressable>
            {onListsPress ? (
              <Pressable
                onPress={onListsPress}
                style={[styles.secondaryCta, styles.iconCta, inCustomList && styles.iconCtaActive]}
                accessibilityLabel="Add to list"
                accessibilityHint={inCustomList ? 'In at least one of your lists' : undefined}
                accessibilityRole="button"
                hitSlop={6}
              >
                <FontAwesomeIcon icon={faListUl} size={14} color="#fff" />
              </Pressable>
            ) : null}
          </View>
        </View>
      </Animated.View>

      {/* Collapsed state — compact strip */}
      <Animated.View
        style={[styles.collapsedContent, { opacity: collapsedOpacity }]}
        pointerEvents={isCollapsed ? 'auto' : 'none'}
      >
        <View style={[styles.collapsedInner, onShare ? { paddingRight: 68 } : null]}>
          <View style={styles.collapsedPoster}>
            {coverImageUri ? (
              <ImageWithFallback
                source={{ uri: coverImageUri }}
                style={styles.collapsedPosterImage}
                resizeMode="cover"
              />
            ) : (
              <View style={[styles.collapsedPosterImage, { backgroundColor: elevatedBg }]} />
            )}
          </View>
          <View style={styles.collapsedTextBlock}>
            <SmartTitle title={title} maxLines={1} className="text-white" singleLine />
            <View style={styles.collapsedMetadata}>
              {formatScore10(averageScore) != null && (
                <Text style={styles.collapsedMetaText}>★ {formatScore10(averageScore)}</Text>
              )}
              {episodes != null && (
                <Text style={styles.collapsedMetaMuted}>· {episodes} eps</Text>
              )}
              {status != null && (
                <Text style={styles.collapsedMetaMuted}>· {status.replace(/_/g, ' ')}</Text>
              )}
            </View>
          </View>
        </View>
      </Animated.View>

      {/* Back button — on top so it always receives touches */}
      <TouchableOpacity
        onPress={onBack}
        activeOpacity={0.8}
        style={[styles.backBtn, { top: 8, zIndex: 10 }]}
        hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
        accessibilityLabel="Go back"
        accessibilityRole="button"
      >
        <FontAwesomeIcon icon={faChevronLeft} size={20} color="#fff" />
      </TouchableOpacity>
      {onShare && (
        <TouchableOpacity
          onPress={onShare}
          activeOpacity={0.8}
          style={[styles.backBtn, { top: 8, left: undefined, right: 16, zIndex: 10 }]}
          hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
          accessibilityLabel="Share"
          accessibilityRole="button"
        >
          <FontAwesomeIcon icon={faShareNodes} size={18} color="#fff" />
        </TouchableOpacity>
      )}
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  heroWrapper: {
    overflow: 'hidden',
    flexShrink: 0,
  },
  heroContent: {
    overflow: 'hidden',
    position: 'relative',
  },
  backBtn: {
    position: 'absolute',
    left: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  expandedContent: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
  },
  expandedInner: {
    paddingHorizontal: 16,
    paddingBottom: 20,
  },
  expandedRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 14,
  },
  expandedTextBlock: {
    flex: 1,
    minWidth: 0,
  },
  heroPosterCard: {
    width: 100,
    height: 150,
    borderRadius: RADIUS.poster,
    overflow: 'hidden',
  },
  heroPosterImage: {
    width: '100%',
    height: '100%',
  },
  metadataRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    gap: 4,
  },
  metadataText: {
    color: '#ffffff',
    fontSize: TYPOGRAPHY.metadata.fontSize,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  metadataTextMuted: {
    color: 'rgba(244,244,245,0.88)',
    fontSize: TYPOGRAPHY.metadata.fontSize,
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  genresRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 10,
    gap: 6,
  },
  ctaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
    gap: 10,
  },
  primaryCta: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: RADIUS.button,
    backgroundColor: '#fff',
  },
  primaryCtaDisabled: {
    backgroundColor: 'rgba(0,0,0,0.44)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  primaryCtaTextDisabled: { color: 'rgba(255,255,255,0.85)', marginLeft: 0 },
  heroTitle: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '800',
    letterSpacing: -0.4,
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  primaryCtaText: { flexShrink: 1, color: '#0a0a0b', fontSize: 15, fontWeight: '600', marginLeft: 8 },
  secondaryCta: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: RADIUS.button,
    backgroundColor: 'rgba(0,0,0,0.44)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.45)',
  },
  iconCta: { paddingHorizontal: 14 },
  iconCtaActive: { borderColor: '#fff', backgroundColor: 'rgba(74,124,124,0.75)' },
  secondaryCtaText: { color: '#fff', fontSize: 13, fontWeight: '600', marginLeft: 6 },
  collapsedContent: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  collapsedInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 68, // clear the 40px back button at left: 16
    paddingRight: 16,
    paddingBottom: 12,
    paddingTop: 8,
    gap: 12,
  },
  collapsedPoster: {
    width: 44,
    height: 62,
    borderRadius: 6,
    overflow: 'hidden',
  },
  collapsedPosterImage: {
    width: '100%',
    height: '100%',
    borderRadius: 6,
  },
  collapsedTextBlock: {
    flex: 1,
    minWidth: 0,
  },
  collapsedMetadata: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    gap: 4,
  },
  collapsedMetaText: { color: 'rgba(255,255,255,0.9)', fontSize: TYPOGRAPHY.caption.fontSize },
  collapsedMetaMuted: { color: 'rgba(255,255,255,0.7)', fontSize: TYPOGRAPHY.caption.fontSize },
});
