# State Management Audit

Focused audit of state management in FeatherNeko. Evidence from `src/state/`, `src/context/`, and usage in `app/` and `src/components/`.

**Key finding (second-pass):** Redux `animeSlice` (animeDetails, recommendedAnime, characters) is **never written to**. No component dispatches `setAnimeDetails`, `setRecommendedAnime`, or `setCharacters`. Selectors `selectAnimeDetails`, `selectRecommendedAnime`, `selectCharacters` are never imported. Details/characters/recommendations use cache + Context or local state. **Evidence:** repo-wide grep for these action dispatches and selector imports.

---

## 1. State systems

| System | Purpose | Persistence | Scope |
|--------|---------|-------------|--------|
| **Redux (RTK)** | Auth, anime details cache (in-memory), watchlist, continue watching, watch history, settings, episode progress | redux-persist (AsyncStorage) for all | Global |
| **React Context** | Selected anime, selected episode | None | (root) tree |
| **Cache (async)** | API response cache, entity cache | AsyncStorage (via cache layer) | Global (async) |
| **localDb** | Normalized anime/episode records, episode repair state | AsyncStorage | Global (async) |
| **Component state** | Loading, error, modal, tab, scroll collapse | None | Per component |

---

## 2. Redux slices (source of truth for durable UI state)

| Slice | Key state | Actions | Persisted |
|-------|-----------|---------|-----------|
| **user** | `isAuthenticated: boolean` | `authenticate`, `logout` | Yes |
| **anime** | `animeDetails[id]`, `recommendedAnime[id]`, `characters[id]`, `lastUpdated[id]` | `setAnimeDetails`, `setRecommendedAnime`, `setCharacters`, `updateLastUpdated` — **never dispatched** (dead write path) | Yes (empty objects persisted) |
| **watchlist** | `items: WatchlistItem[]` | `addToWatchlist`, `removeFromWatchlist`, `clearWatchlist` | Yes |
| **continueWatching** | `entries: ContinueWatchingEntry[]`, `maxEntries: 20` | `upsertContinueWatching`, `removeContinueWatching`, `clearContinueWatching` | Yes (with sanitize transform) |
| **watchHistory** | `byAnime: Record<string, number[]>` (episode numbers per malId) | `markEpisodeWatched`, `clearHistoryForAnime`, `clearAllHistory` | Yes |
| **settings** | `theme`, `defaultStreamingApi`, `defaultStreamingProvider`, `defaultStreamingServer` | `setTheme`, `setDefaultStreamingApi`, `setDefaultStreamingProvider`, `setDefaultStreamingServer` | Yes |
| **episodeProgress** | `byKey: Record<string, number>` (key = `malId-episodeNumber`, value = seconds) | `setEpisodeProgress`, `clearProgressForAnime` | Yes |

**Files:** `src/state/rootReducer.ts`, `src/state/store.ts`, `src/state/*Slice.ts`.

---

## 3. Context (transient selection)

| Context | Value | Set by | Consumed by |
|---------|--------|--------|-------------|
| **SelectedAnimeProvider** | `selectedAnime: Partial<Anime> \| null`, `setSelectedAnime` | details/[id].tsx (after fetch), watch-episode.tsx (resume params) | details, watch-episode, EpisodesList, ContinueWatchingRow, etc. |
| **EpisodeProvider** | `selectedEpisode: Episode \| null`, `setSelectedEpisode` | details (EpisodesList tap), watch-episode (resume params) | watch-episode, EpisodesList |

**Files:** `src/context/anime-provider.tsx`, `src/context/episode-provider.tsx`. Mounted in `app/(root)/_layout.tsx`.

---

## 4. Selectors (reselect)

| Selector | Input | Output |
|----------|--------|--------|
| `selectAuthState` | state | `state.user.isAuthenticated` |
| `selectAnimeDetails` | state, animeId | `state.anime.animeDetails[animeId]` or null |
| `selectRecommendedAnime` | state, animeId | `state.anime.recommendedAnime[animeId]` or [] |
| `selectCharacters` | state, animeId | `state.anime.characters[animeId]` or [] |
| `selectLastUpdated` | state, animeId | `state.anime.lastUpdated[animeId]` or null |
| `selectWatchlistMalIds` | state | `state.watchlist.items.map(i => i.malId)` |
| `selectWatchedEpisodeIdsForAnime` | state, animeMalId | `state.watchHistory.byAnime[animeMalId]` or [] |

**File:** `src/state/selectors/index.ts`. Used in `src/components/episodes-list.tsx`, `src/components/carasoul-hero.tsx`, and screens.

**Episode progress:** `selectEpisodeProgress(state, malId, episodeNumber)` is exported from `episodeProgressSlice.ts` and used in watch-episode and can be used in EpisodesList (currently EpisodesList derives key manually).

---

## 5. State mutation paths

- **Auth:** `app/(auth)/auth.tsx` → `dispatch(authenticate())` or `logout()`.
- **Watchlist:** Details screen, watchlist screen → `addToWatchlist` / `removeFromWatchlist`.
- **Continue watching / watch history / progress:** `app/(root)/anime/watch-episode.tsx` (and related) → `upsertContinueWatching`, `markEpisodeWatched`, `setEpisodeProgress`.
- **Settings:** Settings screen → `setTheme`, `setDefaultStreamingApi`, etc.
- **Selected anime/episode:** Details and watch-episode set Context via `setSelectedAnime` / `setSelectedEpisode` after async loads; EpisodesList sets `setSelectedEpisode` on episode tap.

---

## 6. Async and side effects

- **No Redux thunks.** All async work is in components (useEffect, callbacks) or inside the cache layer (`getOrFetch`, revalidate).
- **Pattern:** Component or screen calls API/cache; on success it may dispatch sync actions and/or set Context/local state.

---

## 7. Anti-patterns and risks

1. **Dead anime slice for details/recommendations/characters:** No caller dispatches `setAnimeDetails`, `setRecommendedAnime`, or `setCharacters`. Details use cache + Context (`app/(root)/anime/details/[id].tsx`); characters use `get('ANILIST_CHARACTERS', cacheKey)` + local state (`src/components/character-list.tsx` L29–30, L40–84); recommendations use `get('ANILIST_RECOMMENDATIONS', cacheKey)` (`src/components/recom-grid.tsx`). Selectors for anime slice (selectAnimeDetails, etc.) are defined in `src/state/selectors/index.ts` but never imported.
2. **watch-episode.tsx:** Many useEffects that depend on or set Context; resume-from-params effect (L204–272) intentionally omits `selectedAnime`/`selectedEpisode` from deps to avoid re-runs when they are set during fetch. **File:** `app/(root)/anime/watch-episode.tsx` L272 comment.
3. **No request-level deduplication in UI:** Cache coalescing is in `src/cache/revalidation/requestCoalescer.ts` (same namespace+key); multiple components can still trigger different keys or namespaces until conventions are strict.

---

## 8. Diagrams

### State management architecture

```mermaid
flowchart LR
  UserActions["User actions"] --> Redux["Redux store"]
  UserActions --> Context["Context"]
  ApiResponses["API responses"] --> Cache["Cache"]
  ApiResponses --> LocalDb["localDb"]
  ApiResponses --> Redux
  ApiResponses --> Context
  Redux --> Persist["redux-persist"]
  Cache --> Async["AsyncStorage"]
  LocalDb --> Async
  Persist --> Async
```

### Event/action flow (watch-episode)

```mermaid
sequenceDiagram
  participant User
  participant WatchScreen
  participant Context
  participant Redux
  participant Cache

  User->>WatchScreen: tap episode / open from continue
  WatchScreen->>Context: setSelectedEpisode / setSelectedAnime
  WatchScreen->>Cache: getAnimeApiSeriesCache / search
  Cache-->>WatchScreen: provider pick
  WatchScreen->>Cache: fetchStream
  Cache-->>WatchScreen: sources
  WatchScreen->>Redux: upsertContinueWatching, markEpisodeWatched, setEpisodeProgress
```

---

*See also: **docs/repo-architecture-audit.md** §6 (Frontend State Management Audit).*
