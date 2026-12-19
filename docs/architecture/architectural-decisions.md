# Architectural Decisions Inferred from Code

Decisions inferred from repository structure, imports, and implementation. Each entry cites evidence (with file paths) and notes tradeoffs. **Cross-check:** See `docs/repo-architecture-audit.md` §12.1 for contradictions between intended and actual behavior (e.g. anime slice never written to).

---

## 1. Policy-driven cache with namespaces

**Decision:** Cache behavior (TTL, revalidation, storage tier, source) is defined per namespace in a central policy registry; a policy engine resolves effective TTLs from context (e.g. airing vs finished).

**Evidence:** `src/cache/policies.ts` (POLICIES), `src/cache/policyEngine.ts`, `src/cache/cacheService.ts` (resolvePolicy before get/set), `src/cache/types.ts` (CachePolicy, CacheContext).

**Tradeoff:** Clear, auditable behavior per bucket; more concepts and code than a single global TTL.

**Assessment:** Good; supports different lifecycles for feed vs media vs streaming and rate-limit-aware behavior.

---

## 2. Stable/volatile split for anime media

**Decision:** Anime media is split into “stable” (long-lived, immutable) and “volatile” (refreshable) segments; cache has ANIME_MEDIA_STABLE and ANIME_MEDIA_VOLATILE; getAnimeMedia merges both.

**Evidence:** `src/cache/animeMediaCache.ts`, `src/cache/utils/anilistMediaSplit.ts`, policies ANIME_MEDIA_STABLE / ANIME_MEDIA_VOLATILE.

**Tradeoff:** Avoids overwriting stable data with stale volatile data; requires a consistent split and merge.

**Assessment:** Good; matches domain (e.g. next airing vs static metadata).

---

## 3. Context for “current” anime and episode

**Decision:** The anime and episode currently “selected” for the detail/watch flow live in React Context (SelectedAnimeProvider, EpisodeProvider), not in Redux.

**Evidence:** `src/context/anime-provider.tsx`, `src/context/episode-provider.tsx`, `app/(root)/_layout.tsx` (wraps with both providers), usage in details and watch-episode and EpisodesList.

**Tradeoff:** Avoids prop drilling and keeps “transient selection” out of persisted state; duplicates logical “current” with cache/Redux in some flows.

**Assessment:** Reasonable; risk is dual source of truth with cache/Redux (see audit §13).

---

## 4. Redux for all durable state

**Decision:** One Redux store holds auth, watchlist, continue watching, watch history, settings, episode progress, and (partially) anime details; all persisted via redux-persist with AsyncStorage.

**Evidence:** `src/state/store.ts`, `src/state/rootReducer.ts`, slices, persist config with sanitize transform for continueWatching.

**Tradeoff:** Single place for durable state and clear persistence story; no thunks so async and side effects live in UI/cache.

**Assessment:** Good; sanitization for continueWatching shows awareness of persisted shape.

---

## 5. No Redux thunks

**Decision:** Async work (fetch, cache, API) is done in components (useEffect, callbacks) or inside the cache layer (getOrFetch, revalidate); no createAsyncThunk or custom middleware for API.

**Evidence:** No createAsyncThunk in slices; home, details, watch-episode, EpisodesList all call cache/API and dispatch sync actions after.

**Tradeoff:** Simpler Redux; loading/error/retry logic lives in screens and can grow (e.g. watch-episode).

**Assessment:** Acceptable; introducing thunks for heavy flows could improve testability and centralize loading state.

---

## 6. File-based routing (expo-router)

**Decision:** Routes are defined by the file tree under `app/`; groups like (auth) and (root) and (tabs) define layout and stack/tabs.

**Evidence:** `app/` structure, `app/_layout.tsx` Stack.Screen name="(root)" and "(auth)", `app/(root)/_layout.tsx` Stack.Screen name="(tabs)", no central route config.

**Tradeoff:** Convention over configuration; easy to add screens; layout hierarchy is implicit in folder nesting.

**Assessment:** Good.

---

## 7. Password-only auth with hash in env

**Decision:** Access is gated by a single password; hash stored in env (PASSWORD_HASH); bcrypt.compare in auth screen; Redux authenticate() and persist; no server session.

**Evidence:** `app/(auth)/auth.tsx`, `src/state/userSlice.ts`, `.env.example` PASSWORD_HASH, `scripts/generate-password-hash.js`.

**Tradeoff:** Simple for a small audience; if env is leaked, hash is exposed (attackers still need to guess password).

**Assessment:** Fits product; document env security and avoid committing .env.

---

## 8. localDb merge “fill empty only”

**Decision:** When merging anime or episode data from multiple sources (AniList, Kitsu, AnimeAPI), only empty fields are filled; existing non-empty values are not overwritten.

**Evidence:** `src/utils/localDb.ts` (mergeInto, isEmpty, mergeLocalAnime, mergeLocalEpisode).

**Tradeoff:** Local DB accumulates the “best” data over time; requires consistent notion of “empty.”

**Assessment:** Good for multi-source enrichment.

---

## 9. Resume from URL params (watch-episode)

**Decision:** watch-episode can be opened with query params (malId, episodeNumber, resumeSeconds); screen loads anime and episode by id and sets Context, then syncs resume into Redux progress.

**Evidence:** `app/(root)/anime/watch-episode.tsx` (useLocalSearchParams, hasResumeParams, loadingResumeParams, effect that fetches AniList + Kitsu and setSelectedAnime/setSelectedEpisode).

**Tradeoff:** Enables deep links from continue watching; implementation is complex (many effects, intentional dep omissions).

**Assessment:** Good feature; refactor effects into hooks to reduce complexity.

---

## 10. Optional stream proxy

**Decision:** When STREAM_PROXY_URL is set, stream URLs are rewritten to go through a local proxy (e.g. to avoid 403 on some CDNs); proxy is a separate script (stream-proxy.js).

**Evidence:** `app/(root)/anime/watch-episode.tsx` (getStreamProxyBase, maybeProxyStreamUrl), `.env.example` STREAM_PROXY_URL, `scripts/stream-proxy.js`.

**Tradeoff:** Workaround without changing upstream API or app logic beyond URL rewriting.

**Assessment:** Practical.

---

*See also: **docs/repo-architecture-audit.md** §12 (Architectural Decisions Inferred from Code).*
