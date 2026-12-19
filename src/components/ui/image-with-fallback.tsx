import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Image, type ImageContentFit } from 'expo-image';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faImage } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { IMAGE_CACHE_POLICY, type ImageCachePolicy } from '@/utils/imageCache';

interface ImageWithFallbackProps {
  source: { uri: string } | number;
  fallbackSource?: { uri: string } | number;
  className?: string;
  style?: object;
  resizeMode?: 'cover' | 'contain' | 'stretch';
  accessibilityLabel?: string;
  /** Fade-in duration (ms). 0 = no animation */
  fadeInDuration?: number;
  /** Kept for API compatibility (RN Image Android decode hint); expo-image sizes decodes itself. */
  resizeMethod?: 'auto' | 'resize' | 'scale';
  /**
   * Where the image is cached. Default: memory + disk (survives restarts, URL-keyed, ignores
   * CDN headers). Vault screens pass 'memory' so nothing lands on disk outside the encrypted store.
   */
  cachePolicy?: ImageCachePolicy;
}

const FIT: Record<NonNullable<ImageWithFallbackProps['resizeMode']>, ImageContentFit> = {
  cover: 'cover',
  contain: 'contain',
  stretch: 'fill',
};

/** Image with fallback placeholder and optional fade-in, disk-cached via expo-image. */
export function ImageWithFallback({
  source,
  fallbackSource,
  className = '',
  style = {},
  resizeMode = 'cover',
  accessibilityLabel,
  fadeInDuration = 280,
  cachePolicy = IMAGE_CACHE_POLICY,
}: ImageWithFallbackProps) {
  const [failed, setFailed] = React.useState(false);
  const [usingFallback, setUsingFallback] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const { hex } = useThemeColors();
  const sourceKey = typeof source === 'number' ? String(source) : source?.uri ?? '';

  React.useEffect(() => {
    setFailed(false);
    setUsingFallback(false);
    setLoaded(false);
  }, [sourceKey]);

  const rawHasUri = typeof source === 'number' || Boolean(source?.uri?.trim());
  const activeSource = (!rawHasUri || usingFallback) && fallbackSource ? fallbackSource : source;
  const activeHasUri = typeof activeSource === 'number' || Boolean(activeSource?.uri?.trim());

  if (failed || !activeHasUri) {
    return (
      <View
        className={className}
        style={[
          {
            backgroundColor: hex.elevated,
            alignItems: 'center',
            justifyContent: 'center',
          },
          style,
        ]}
        accessibilityLabel={accessibilityLabel}
      >
        <FontAwesomeIcon icon={faImage} size={24} color={hex.textTertiary} />
      </View>
    );
  }

  return (
    <View style={[style, { overflow: 'hidden' }]}>
      {!loaded && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: hex.skeletonBase }]} />
      )}
      <Image
        source={activeSource}
        style={StyleSheet.absoluteFill}
        contentFit={FIT[resizeMode]}
        cachePolicy={cachePolicy}
        recyclingKey={typeof activeSource === 'number' ? undefined : activeSource.uri}
        transition={fadeInDuration > 0 ? fadeInDuration : null}
        onError={() => {
          if (!usingFallback && fallbackSource) {
            setUsingFallback(true);
          } else {
            setFailed(true);
          }
        }}
        onLoad={() => setLoaded(true)}
        accessibilityLabel={accessibilityLabel}
      />
    </View>
  );
}
