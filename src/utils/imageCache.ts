/**
 * App-wide image caching (expo-image). Images are cached by URL in memory and on disk
 * (Android: Glide, ~250 MB LRU; iOS: SDWebImage), independent of CDN cache headers, so a
 * cover or avatar is downloaded once and reused across screens and app restarts.
 */

import { Image } from 'expo-image';

export type ImageCachePolicy = 'none' | 'disk' | 'memory' | 'memory-disk';

/** Default for every app image. Vault screens use 'memory' (never written to disk). */
export const IMAGE_CACHE_POLICY: ImageCachePolicy = 'memory-disk';

/** Warm the cache for URLs about to be shown. Failures are ignored. */
export function prefetchImageUrls(urls: string[], cachePolicy: ImageCachePolicy = IMAGE_CACHE_POLICY): void {
  if (urls.length === 0) return;
  Image.prefetch(urls, cachePolicy === 'none' ? 'memory' : cachePolicy).catch(() => {});
}

/** Settings "clear cache everything": drop downloaded images too. */
export async function clearImageCaches(): Promise<void> {
  await Promise.all([Image.clearMemoryCache().catch(() => false), Image.clearDiskCache().catch(() => false)]);
}

/** Vault lock/disable: vault images only ever live in memory. */
export async function clearImageMemoryCache(): Promise<void> {
  await Image.clearMemoryCache().catch(() => false);
}
