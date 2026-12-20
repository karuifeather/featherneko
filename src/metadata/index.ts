/** Metadata repository: provider-neutral model + AniList primary with Jikan / Kitsu fallback. */
export * from "./types";
export {
  searchAnime,
  loadDetails,
  readCachedDetails,
  detailsFromLegacy,
  toLegacyMedia,
  type DetailsResult,
  type LegacyMedia,
} from "./repository";
export {
  useHomeFeed,
  useDiscoveryRecs,
  useTrendingSuggestions,
  type HomeFeedState,
} from "./hooks";
