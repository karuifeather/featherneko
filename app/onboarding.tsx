import { useRouter } from 'expo-router';
import {
  View,
  Text,
  FlatList,
  Pressable,
  Animated,
  useWindowDimensions,
  NativeSyntheticEvent,
  NativeScrollEvent,
  FlatListProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import {
  faSearch,
  faHeart,
  faPlay,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { completeOnboarding } from '@/state/userSlice';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/designTokens';

interface Slide {
  id: string;
  title: string;
  description: string;
  icon: IconDefinition;
}

const slides: Slide[] = [
  {
    id: '1',
    title: 'Search & discover',
    description: 'Find any anime by title. Browse trending, this season, and top picks.',
    icon: faSearch,
  },
  {
    id: '2',
    title: 'Track what you love',
    description: 'Save to your watchlist and keep a history of what you’ve watched.',
    icon: faHeart,
  },
  {
    id: '3',
    title: 'Watch and continue',
    description: 'Stream episodes and pick up exactly where you left off.',
    icon: faPlay,
  },
];

export default function OnboardingScreen() {
  const router = useRouter();
  const dispatch = useDispatch();
  const finish = () => {
    dispatch(completeOnboarding());
    router.replace('/(root)/(tabs)/home');
  };
  const { width, height } = useWindowDimensions();
  const isCompactHeight = height < 500;
  const { bg, text, subtext } = useThemeColors();
  const insets = useSafeAreaInsets();
  const scrollX = useRef(new Animated.Value(0)).current;
  const flatListRef = useRef<FlatList<Slide> | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);

  const handleScroll = Animated.event<NativeSyntheticEvent<NativeScrollEvent>>(
    [{ nativeEvent: { contentOffset: { x: scrollX } } }],
    { useNativeDriver: false }
  );

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: Parameters<NonNullable<FlatListProps<Slide>['onViewableItemsChanged']>>[0]) => {
      const idx = viewableItems[0]?.index;
      if (idx != null) {
        setCurrentIndex(idx);
      }
    },
  ).current;

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 50 }).current;

  const goToNext = () => {
    if (currentIndex < slides.length - 1) {
      flatListRef.current?.scrollToIndex({ index: currentIndex + 1 });
    } else {
      finish();
    }
  };

  return (
    <View className={`flex-1 ${bg}`}>
      <View className="absolute inset-0">
        <View className="absolute top-[-10%] right-[-5%] w-64 h-64 rounded-full opacity-[0.06]" style={{ backgroundColor: ACCENT.primary }} />
      </View>

      <Animated.FlatList
        ref={flatListRef}
        data={slides}
        keyExtractor={(item) => item.id}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={handleScroll}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        getItemLayout={(_, index) => ({
          length: width,
          offset: width * index,
          index,
        })}
        renderItem={({ item }) => (
          <View style={{ width }} className="flex-1 items-center justify-center px-10">
            <View
              className={`${isCompactHeight ? 'w-20 h-20 mb-4' : 'w-28 h-28 mb-8'} rounded-3xl items-center justify-center`}
              style={{ backgroundColor: `${ACCENT.primary}18` }}
            >
              <FontAwesomeIcon icon={item.icon} size={isCompactHeight ? 32 : 44} color={ACCENT.primary} />
            </View>
            <Text className={`${text} text-2xl font-bold text-center max-w-[360px]`}>
              {item.title}
            </Text>
            <Text className={`${subtext} text-base text-center mt-3 max-w-[380px] leading-6`}>
              {item.description}
            </Text>
          </View>
        )}
      />

      {/* Progress bar */}
      <View
        className="absolute left-0 right-0 items-center"
        style={{ bottom: insets.bottom + (isCompactHeight ? 64 : 80) }}
      >
        <View style={{ width: '100%', maxWidth: 560, paddingHorizontal: 40 }}>
          <View className="h-1 rounded-full overflow-hidden" style={{ backgroundColor: `${ACCENT.primary}22` }}>
            <Animated.View
              className="h-full rounded-full"
              style={{
                width: `${((currentIndex + 1) / slides.length) * 100}%`,
                backgroundColor: ACCENT.primary,
              }}
            />
          </View>
        </View>
      </View>

      <View
        className="absolute left-0 right-0 items-center"
        style={{ bottom: insets.bottom + 12 }}
      >
        <View
          className="flex-row justify-between items-center px-8"
          style={{ width: '100%', maxWidth: 560 }}
        >
        <Pressable
          onPress={() => finish()}
          className="py-3.5 px-5 rounded-xl active:opacity-70"
          style={{ minHeight: 48 }}
          android_ripple={{ color: 'rgba(0,0,0,0.1)' }}
        >
          <Text className={`text-base font-medium ${subtext}`}>Skip</Text>
        </Pressable>
        <Pressable
          onPress={goToNext}
          className="py-3.5 px-8 rounded-xl active:opacity-90"
          style={{ backgroundColor: ACCENT.primary, minHeight: 48 }}
          android_ripple={{ color: 'rgba(255,255,255,0.2)' }}
        >
          <Text className="text-base font-semibold text-white">
            {currentIndex === slides.length - 1 ? 'Continue' : 'Next'}
          </Text>
        </Pressable>
        </View>
      </View>
    </View>
  );
}
