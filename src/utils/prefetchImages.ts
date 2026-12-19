import { prefetchImageUrls, type ImageCachePolicy } from './imageCache';

const seen = new Set<string>();

/** Warm the image cache (memory + disk) for upcoming full-screen cards. Failures are ignored. */
export function prefetchImages(
  urls: (string | null | undefined)[],
  cachePolicy?: ImageCachePolicy
): void {
  const fresh: string[] = [];
  for (const u of urls) {
    if (!u || seen.has(u)) continue;
    if (seen.size > 200) seen.clear();
    seen.add(u);
    fresh.push(u);
  }
  prefetchImageUrls(fresh, cachePolicy);
}
