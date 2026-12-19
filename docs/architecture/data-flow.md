# Data Flow

How data moves through FeatherNeko (client-only; no backend). Based on `app/`, `src/cache/`, `src/state/`, `src/utils/`, and component code. All paths cite exact files and line ranges where applicable.

---

## 1. Read flow (home feed)

1. User is authenticated; index redirects to `(root)/(tabs)/home`.
2. **home.tsx** mounts; `useEffect` runs `fetchAnime()`.
3. **fetchAnime():**
   - Calls `get('ANILIST_FEED', 'home')` (cache facade).
   - If miss: `fetchWithStaleFallback(getCached, fetchPayload, { source: 'anilist', allowStaleOnError: true, namespace: 'ANILIST_FEED' })`.
   - **fetchPayload:** POST to `https://graphql.anilist.co` with home query and `getSeasonsDynamic()` variables; retries on 429/5xx with backoff.
   - On success: `set('ANILIST_FEED', 'home', payload)`; for each media item `setAnimeMedia(malId, m)`; then `setTrendingAnime`, `setSeasonAnime`, etc. (local state).
4. UI renders from local state (trendingAnime, seasonAnime, nextSeasonAnime, popularAnime, topAnime).
5. Discovery recommendations: separate effect when `discoverySourceMalId` (first continue-watching or watchlist) is set; POST to AniList for recommendations; result in local state `discoveryRecs`.

**Files:** `app/(root)/(tabs)/home.tsx` (L134–212: get/set ANILIST_FEED 'home', fetchPayload, setAnimeMedia loop L188–193); `src/cache/index.ts`; `src/cache/fetchWithSourceHealth.ts`; `src/cache/animeMediaCache.ts`.

---

## 2. Read flow (anime details)

1. User navigates to `anime/details/[id]` (malId from route).
2. **details/[id].tsx** mounts; `useEffect` runs `fetchAnimeByMalId(Number(id))`.
3. **fetchAnimeByMalId:**
   - `getAnimeMedia(malId)` (cache: stable + volatile, or legacy ANILIST_MEDIA migration).
   - If hit and has enough meta: `setSelectedAnime(cached)`, setLoading(false), return.
   - Else: `fetchWithStaleFallback(() => getAnimeMedia(malId), fetchFresh, { source: 'anilist', allowStaleOnError: true, namespace: 'ANIME_MEDIA_STABLE' })`.
   - **fetchFresh:** POST to AniList with details query; `setAnimeMedia(malId, media)`; return media.
   - On success: `setSelectedAnime(media)`.
   - On 429: set rateLimited + cooldown timer; after cooldown call `fetchAnimeByMalId` again.
4. Tab content (Details, Episodes, Characters, etc.) reads from `selectedAnime` (Context) and Redux (e.g. watchlist via `selectWatchlistMalIds`).

**Files:** `app/(root)/anime/details/[id].tsx` (L96–155: fetchAnimeByMalId, getAnimeMedia, setSelectedAnime, 429 cooldown L134–148); `src/cache/animeMediaCache.ts`; `src/context/anime-provider.tsx`.

---

## 3. Read flow (episodes list)

1. User is on details screen; EpisodesList is mounted (or on watch-episode with variant="watch").
2. **EpisodesList** uses `selectedAnime` (Context) and loads pages (e.g. 10 episodes per page).
3. For each page:
   - `get('KITSU_EPISODES_PAGE', cacheKey)`, `getLocalEpisodes(id)`, `getEpisodeRepairState(id)`, `getLocalAnime(id)`.
   - Resolve Kitsu anime id via `resolveKitsuAnimeId({ idMal, anilistId, titleEnglish, titleRomaji })`.
   - If Kitsu id found: fetch Kitsu episodes for that page (or use cache); merge into localDb; build page from entities or API; update repair state.
   - Episodes shown with watched/progress from Redux (`selectWatchedEpisodeIdsForAnime`, `episodeProgress.byKey`).
4. On episode tap: `setSelectedEpisode(episode)`; if variant="details", router pushes to watch-episode (with or without params).

**Files:** `src/components/episodes-list.tsx` (L89–120+ loadEpisodes, cacheKey `${id}_${page}`, get KITSU_EPISODES_PAGE, getLocalEpisodes, resolveKitsuAnimeId, L246 Kitsu URL); `src/utils/localDb.ts`; `src/utils/kitsuResolver.ts`; `src/cache/utils/episodeEntityToPage.ts`; `src/state/selectors/index.ts` (selectWatchedEpisodeIdsForAnime).

---

## 4. Read flow (streaming)

1. User is on **watch-episode** with `selectedAnime` and `selectedEpisode` set (from details or from resume params).
2. **Provider pick:**
   - `getAnimeApiSeriesCache(malId)` (persisted AnimeAPI series cache).
   - If hit: set `selectedProviderAnime` (AnimeAPI id/title/image), close search drawer.
   - If miss: `streamingApi.search(query, 1, { malId })` (query from anime title); persist via `setAnimeApiSeriesCache`; set `selectedProviderAnime` from first result or show search drawer.
3. **Stream fetch:**
   - When `selectedProviderAnime` and `selectedEpisode` and api are set, effect runs `fetchStreamingLinks()`.
   - `streamingApi.fetchStream(providerAnimeId, episodeNumber, { malId })` (uses in-memory or persisted series cache for episode list; returns sources + headers + episodeImage).
   - Optional: proxy URL via `getStreamProxyBase()` and `maybeProxyStreamUrl`.
   - Set local state: sources, headers, episodeImage; on success merge episode image into localDb for poster.
4. **VideoPlayerControls** receives sources, headers, posterUri, initialSeekToSeconds (from Redux `selectEpisodeProgress`), and onProgress callback.

**Files:** `app/(root)/anime/watch-episode.tsx` (L416–447 provider pick effect, L449–456 fetchStreamingLinks effect, getAnimeApiSeriesCache L424, streamingApi.search L437); `src/utils/streamingApi.ts`; `src/utils/animeApiSeriesCache.ts`; `src/utils/streamingPickCache.ts`; `src/utils/streamingEnv.ts`.

---

## 5. Write flow (watchlist)

1. User taps watchlist on details or watchlist screen.
2. Handler dispatches `addToWatchlist({ malId, anilistId, title, coverImage, addedAt })` or `removeFromWatchlist(malId)`.
3. Reducer updates `state.watchlist.items`.
4. redux-persist serializes and writes to AsyncStorage.
5. UI re-renders (e.g. icon, watchlist screen) via selectors.

**Files:** `src/state/watchlistSlice.ts`, `app/(root)/anime/details/[id].tsx`, `app/(root)/(tabs)/watchlist.tsx`.

---

## 6. Write flow (progress and continue watching)

1. **watch-episode:** When `selectedAnime` and `selectedEpisode` are set, effect dispatches `upsertContinueWatching(...)` and `markEpisodeWatched(...)` (and optionally syncs resume from URL params into `setEpisodeProgress`).
2. **VideoPlayerControls** (or equivalent) calls `onProgress(currentTimeSeconds)`; handler dispatches `setEpisodeProgress({ malId, episodeNumber, seconds })` and `upsertContinueWatching(...)` with updated progressSeconds.
3. All of these are sync Redux actions; redux-persist persists to AsyncStorage.

**Files:** `app/(root)/anime/watch-episode.tsx`, `src/state/continueWatchingSlice.ts`, `src/state/watchHistorySlice.ts`, `src/state/episodeProgressSlice.ts`.

---

## 7. Error and rate-limit flow

- **fetchWithSourceHealth:** On 429, calls `markRateLimited(source, retryMs)` and `recordCacheMetric('source_rate_limited')`. On other errors, `markFailure(source, err)`.
- **fetchWithStaleFallback:** If source is rate_limited and cached value exists, returns cached without calling fetcher. On fetcher throw and allowStaleOnError, returns cached.
- **Cache getOrFetch:** When result is stale and policy says background revalidate, kicks off revalidate in background. When source is rate_limited and allowStaleOnError, can serve stale on error.
- **Details screen:** On 429, sets rateLimited + cooldown (e.g. 60s) and shows message; after cooldown retries fetchAnimeByMalId.

**Files:** `src/cache/fetchWithSourceHealth.ts` (markFailure, markRateLimited on catch; fetchWithStaleFallback L104–113); `src/cache/source/sourceHealth.ts`; `src/cache/cacheService.ts`; `app/(root)/anime/details/[id].tsx` (L130–151: 429 → setRateLimited, setCooldownSecondsLeft, setInterval retry).

---

## 8. Sequence diagrams (summary)

### Read path (cache-first)

```mermaid
sequenceDiagram
  participant UI
  participant Cache
  participant API

  UI->>Cache: get(namespace, key) or getAnimeMedia(malId)
  alt hit
    Cache-->>UI: data
    opt stale + background revalidate
      Cache->>API: revalidate
      API-->>Cache: new data
      Cache->>Cache: set(...)
    end
  else miss
    UI->>API: fetch (with source health)
    API-->>UI: data
    UI->>Cache: set(...)
  end
```

### Write path (Redux)

```mermaid
sequenceDiagram
  participant User
  participant UI
  participant Redux
  participant Persist

  User->>UI: tap (watchlist / progress / etc.)
  UI->>Redux: dispatch(action)
  Redux->>Redux: reducer
  Redux->>Persist: persist (AsyncStorage)
  Redux-->>UI: new state
  UI->>User: re-render
```

---

*See also: **docs/repo-architecture-audit.md** §10 (Data Flow Audit).*
