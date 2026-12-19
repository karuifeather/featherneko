# FeatherNeko — Repository Architecture Audit

**Document version:** 2.0 (second-pass refinement)  
**Audit date:** 2025-03-12  
**Scope:** Full repository; frontend-only (no backend).

---

## 1. Executive Summary

### What this repository is

**FeatherNeko** is a **cross-platform anime discovery and streaming client** (React Native via Expo) for iOS, Android, and Web. It is a **single application repository** (not a monorepo). The app lets users browse anime (AniList GraphQL), view details and episodes (AniList + Kitsu), manage a watchlist and continue-watching, and play streams via an external AnimeAPI (animeapi.net) integration. Access is gated by a **password** (bcrypt); there is no traditional user backend or server—auth is local (Redux + redux-persist).

### Product/domain purpose

- **Discovery:** Home feed (trending, season, popular, top), search, genre browse, calendar, upcoming.
- **Detail:** Anime metadata, episodes list (Kitsu), characters, recommendations, reviews (AniList/MAL/Jikan).
- **Playback:** HLS streaming via AnimeAPI, resume progress, optional stream proxy for banned CDNs.
- **Personalization:** Watchlist, continue watching, watch history, per-episode progress (resume), theme (dark/light/system).

### High-level architecture pattern

- **Frontend:** React 19 + React Native 0.81 + Expo 54, with **expo-router** (file-based routing).
- **State:** **Redux Toolkit** (slices) + **redux-persist** (AsyncStorage) for auth, watchlist, continue watching, watch history, settings, episode progress; **React Context** for transient UI state (selected anime, selected episode).
- **Data/caching:** A **policy-driven cache layer** (memory + persistent AsyncStorage, TTL/revalidation by namespace) plus a **local DB** (AsyncStorage) for normalized anime/episode entities. External data: AniList (GraphQL), Kitsu (REST), AnimeAPI (REST), Jikan/MAL (forum/reviews).
- **No backend:** All API calls are from the client to public/configured APIs; optional local stream proxy script.

### Overall maturity assessment

**Moderate–high.** The codebase shows intentional structure: clear cache policies, source health tracking, migrations from an older cache shape, and consistent use of Redux for durable state. The watch-episode and episodes-list flows are complex and carry the most risk (many effects, context + Redux, multiple data sources). Auth is minimal (single password, hash in env) and appropriate for a small-audience app.

### Biggest strengths

1. **Cache architecture:** Policy engine, namespaces, memory + persistent, revalidation, source health, and coalescing are well thought out and documented (`src/cache/`).
2. **Persistence discipline:** redux-persist with sanitization for continue-watching; local DB merge rules; cache eviction on app foreground.
3. **Reselect selectors** for derived state (watchlist IDs, watched episodes); clear slice boundaries.

### Biggest risks

1. **watch-episode.tsx** size and complexity (~680 lines): many `useEffect` hooks, mixed Context + Redux, resume-from-params and streaming logic—hard to maintain and test. **Evidence:** `app/(root)/anime/watch-episode.tsx` (single file, 15+ `useEffect` calls).
2. **Auth:** Password hash in env (PASSWORD_HASH); if env leaks, access is compromised. No server-side session. **Evidence:** `app/(auth)/auth.tsx` L41–42 (`PASSWORD_HASH_RAW` from `@env`), `src/state/userSlice.ts`.
3. **Dead and duplicated state:** Redux `animeSlice` (details/recommended/characters) is **never written to**—no component dispatches `setAnimeDetails`, `setRecommendedAnime`, or `setCharacters`. Details/characters/recommendations use cache + Context or local state. **Evidence:** repo-wide grep for `dispatch(.*setAnimeDetails|setRecommendedAnime|setCharacters` returns no matches outside the slice definition; `src/state/selectors/index.ts` exports `selectAnimeDetails`, `selectRecommendedAnime`, `selectCharacters` but no file imports them.

### Architectural style

- **UI:** Component-based React with route-based screens (expo-router); layout hierarchy (root → auth vs root → tabs + stacked anime routes).
- **State:** Centralized durable state (Redux) + scoped transient state (Context for selection); no global event bus.
- **Data:** Client-side cache-as-layer (read-through, background revalidation) plus local entity store; no BFF—direct API usage from the app.

### Cohesion vs fragmentation

**Mostly cohesive.** Routing, theme, and API usage are consistent. Fragmentation: (1) “Current anime” lives in Context + cache; Redux anime slice exists but is **dead** for details/recommendations/characters (see §12.1 and §13). (2) Episode loading duplicated: `src/components/episodes-list.tsx` (Kitsu + cache + localDb + repair) and `app/(root)/anime/watch-episode.tsx` (resume-from-params: AniList + Kitsu fetch inline L224–262). (3) Streaming spread across `src/utils/streamingApi.ts`, `src/utils/streamingPickCache.ts`, `src/utils/animeApiSeriesCache.ts`, `src/utils/streamingSlugResolver.ts`, `src/utils/streamingEnv.ts`, and watch-episode.

---

## 2. Repository Topology

### Monorepo or single app?

**Single app.** One `package.json` at the repo root; no `packages/` or `apps/` split.

### Workspace/build system

- **Package manager:** npm/yarn (lockfiles present).
- **Build/bundling:** Expo (Metro for native, web export for web).
- **Config:** `app.config.js`, `babel.config.js`, `metro.config.js`, `tailwind.config.js`, `tsconfig.json`.

### Package/app/library structure

```
featherneko/
├── app/                    # Expo Router entry and all routes
│   ├── _layout.tsx         # Root layout (Provider, PersistGate, Stack)
│   ├── index.tsx           # Entry: redirect by auth
│   ├── style.css           # Global styles (NativeWind)
│   ├── (auth)/             # Auth group: welcome, onboarding, auth
│   └── (root)/             # Main app group
│       ├── _layout.tsx     # SelectedAnimeProvider, EpisodeProvider, Stack
│       ├── (tabs)/         # Tab navigator: home, search, watchlist, settings
│       ├── anime/          # Stack screens: details/[id], watch-episode, genre/[genre], etc.
│       ├── watch-history.tsx
│       └── cache-insights.tsx
├── src/
│   ├── cache/             # Policy-driven cache (see §4, §6)
│   ├── components/        # Shared UI and feature components
│   ├── constants/         # Colors, design tokens
│   ├── content/           # Rich text (BBcode/HTML parse and render)
│   ├── context/           # Anime and episode selection context
│   ├── entities/          # Entity stores (anime, episode, mapping) over localDb/cache
│   ├── hooks/             # useThemeColors, useEdgeToEdgeInsets
│   ├── state/             # Redux store, slices, selectors
│   ├── types/             # Shared TypeScript types
│   └── utils/              # API helpers, localDb, streaming, env, etc.
├── plugins/               # Expo config plugins (Android transition, immersive)
├── scripts/               # stream-proxy, build-release-android, generate-password-hash
├── docs/                  # Documentation (this audit, architecture)
├── patches/               # patch-package (e.g. tailwindcss-react-native)
└── assets/                # Images, icons
```

### Directory purpose map

| Directory    | Purpose |
|-------------|---------|
| `app/`      | **Core.** Expo Router file-based routes and root layout; all screens live here. |
| `src/cache/`| **Core.** Cache service, policies, memory/persistent storage, revalidation, metrics, migrations. |
| `src/state/`| **Core.** Redux store, slices, selectors. |
| `src/context/` | **Core.** React Context for selected anime and episode (transient). |
| `src/entities/` | **Core.** Normalized entity access (anime, episode, ID mapping) atop localDb/cache. |
| `src/components/` | **Core.** Reusable and feature components (player, episodes, hero, forum, etc.). |
| `src/utils/` | **Core.** API clients (streaming, MAL, Kitsu), localDb, env, slug resolution, etc. |
| `src/hooks/` | **Support.** Theme, safe area / edge-to-edge. |
| `src/constants/` | **Support.** Colors, design tokens. |
| `src/content/` | **Support.** Rich text parsing/rendering (BBcode, HTML). |
| `src/types/` | **Support.** Shared types (Anime, Episode, etc.). |
| `plugins/`  | **Support.** Expo config plugins. |
| `scripts/`  | **Support.** Dev/proxy and release build. |
| `docs/`     | **Support.** This audit and architecture docs. |
| `patches/`  | **Generated/support.** patch-package. |

### Important config files

| File | Role |
|------|------|
| `app.config.js` | Expo app config: scheme, name, Android/iOS/Web, plugins (font, router, navigation-bar, custom Android). |
| `tsconfig.json` | BaseUrl `"."`, path `@/*` → `src/*`; extends expo base. |
| `babel.config.js` | Expo preset; react-native-dotenv for `@env`. |
| `metro.config.js` | Metro bundler config. |
| `tailwind.config.js` | NativeWind/Tailwind. |
| `.env.example` | Documents MAL_CLIENT_ID, ANIMEAPI_URL, PASSWORD_HASH, optional proxy and dev stream. |

---

## 3. Technology Stack Inventory

| Category | Technology | Where used | Centrality |
|----------|------------|------------|------------|
| **Frontend framework** | React 19.1, React Native 0.81 | All UI | Core |
| **Expo** | ~54 (SDK) | App shell, native modules, build | Core |
| **Routing** | expo-router ~6 | `app/` file-based routes | Core |
| **State (global)** | Redux Toolkit 2.5, react-redux 9 | `src/state/` | Core |
| **State (persist)** | redux-persist 6 | `store.ts` | Core |
| **State (transient)** | React Context | `src/context/anime-provider.tsx`, `episode-provider.tsx` | Core |
| **Selectors** | reselect 5 | `src/state/selectors/index.ts` | Core |
| **Styling** | NativeWind 4, Tailwind 3, tailwindcss-react-native | ClassNames across components | Core |
| **HTTP** | axios 1.7, axios-cache-interceptor 1.6 | Cache layer; some direct axios in screens | Core |
| **Data (APIs)** | AniList GraphQL, Kitsu REST, AnimeAPI REST, Jikan/MAL | `src/utils/`, `app/` screens, cache | Core |
| **Auth** | bcryptjs 2.4, Redux user slice | `app/(auth)/auth.tsx` | Core |
| **Storage** | @react-native-async-storage/async-storage | Redux persist, cache, localDb | Core |
| **Video** | expo-video ~3, hls.js 1.6 | `src/components/video-player-controls.tsx`, web HLS | Core |
| **Icons** | @expo/vector-icons, @fortawesome/* | Tabs, buttons, UI | Support |
| **Animations** | react-native-reanimated 4, LayoutAnimation | Hero, welcome, details | Support |
| **Rate limiting** | bottleneck 2.19 | Not observed in current code paths | Optional |
| **Testing** | Jest 29, jest-expo 54, react-test-renderer | `src/cache/__tests__/`, `src/content/rich-text/__tests__/` | Support |
| **Lint/format** | ESLint 8, Prettier 3, TypeScript 5.9 | Scripts in package.json | Support |
| **Build** | Expo CLI, Metro | `expo start`, `expo run:android`, `expo export -p web` | Core |

**Not used (in package.json but not central):** `@consumet/extensions` (likely legacy or planned), `@tutkli/jikan-ts` (Jikan types may be used in anime slice).

---

## 4. Frontend Architecture

### App shell

- **Entry:** `app/index.tsx` — reads `state.user.isAuthenticated`; redirects to `/(root)/(tabs)/home` or `/(auth)/welcome`. No splash logic here (Expo handles splash).
- **Root layout:** `app/_layout.tsx` — wraps app in `GestureHandlerRootView` → `Provider(store)` → `PersistGate(persistor)` → `SafeAreaProvider` → `ThemeAwareBackground` + `ThemeAwareSystemBars` → `Stack` with `(root)` and `(auth)` (no header). Subscribes to `AppState` and runs `cleanupPersistentCache()` when app becomes active.
- **Auth group:** `app/(auth)/_layout.tsx` — Stack with welcome, onboarding, auth (no header).
- **Root (main) group:** `app/(root)/_layout.tsx` — `SelectedAnimeProvider` → `EpisodeProvider` → `Stack` with single screen `(tabs)` (header hidden). All other (root) routes (e.g. `anime/details/[id]`, `anime/watch-episode`) are file-based siblings and push onto this stack.

### Routing structure

Expo Router (file-based):

- **Auth:** `(auth)/welcome` → onboarding → `(auth)/auth`; after login, `router.replace('/home')`.
- **Main:** Default stack screen is `(tabs)`. Tabs: home, search, watchlist, settings.
- **Stacked (root):** `anime/details/[id]`, `anime/watch-episode`, `anime/genre/[genre]`, `anime/trending`, `anime/popular`, `anime/top`, `anime/this-season`, `anime/upcoming`, `anime/calendar`, `watch-history`, `cache-insights`.

No explicit `Stack.Screen` for each anime route; Expo discovers them from the file tree.

### Screen hierarchy

- **index** → redirect.
- **(auth):** welcome → onboarding → auth (replace to /home).
- **(root)/(tabs):** home | search | watchlist | settings.
- **(root):** (tabs) | anime/details/[id] | anime/watch-episode | anime/genre/[genre] | … | watch-history | cache-insights.

### Layout system

- **Safe area:** `SafeAreaProvider` at root; `useSafeAreaInsets()` and `useEdgeToEdgeInsets()` in screens/components where needed.
- **Theme:** `ThemeAwareSystemBars`, `ThemeAwareBackground`; `useThemeColors()` (hook) for `bg`, `text`, `cardBg`, etc. (Tailwind classes).
- **Tabs:** Custom `TranslucentTabBar`; tabs are absolute, transparent style; content uses bottom padding for tab bar height.

### Feature/module organization

- **Route-based:** Each route file is the “screen”; data loading and Redux/Context usage live in the screen or in shared components (e.g. `EpisodesList`, `AnimeDetails`).
- **Shared UI:** `src/components/ui/` (buttons, skeleton, metadata row, etc.); `src/components/` for feature components (player, episodes, forum, hero).
- **No formal feature folders:** No per-feature `features/search/` or `features/player/`; components and state are global under `src/`.

### Component layering

- **Screens:** `app/(root)/**/*.tsx` — own state (loading, error, local UI state), dispatch Redux, use Context, call cache/API.
- **Containers/layouts:** `EdgeToEdgeScreen`, `OverlayHeader`, `CollapsibleHero`, `PremiumTabNav` — layout and overlay behavior.
- **Feature components:** `EpisodesList`, `AnimeDetails`, `VideoPlayerControls`, `AnimeForum`, `ContinueWatchingRow` — use Context + Redux + cache/utils.
- **Presentational:** `AnimeRow`, `EpisodeRow`, `BrandButton`, `ErrorMessage` — props-driven, minimal side effects.

Boundaries are **mixed:** some “presentational” components still use `useSelector` or hooks that touch cache (e.g. theme); feature components contain both UI and data-fetch logic.

### Hooks / composables

- **useThemeColors:** Returns theme-derived class names and hex values (`src/hooks/useThemeColors`).
- **useEdgeToEdgeInsets:** Tab bar height and edge-to-edge insets (`src/hooks/useEdgeToEdgeInsets`).

No generic data-fetch or cache hooks; screens and components call cache/API and `useState`/`useEffect` directly.

### Services / API clients

- **Cache facade:** `@/cache` — `get`, `set`, `getBucket`, `remove`, `clearBuckets`, `getAnimeMedia`, `setAnimeMedia`, etc. Used by screens and components.
- **Fetch with health:** `@/cache/fetchWithSourceHealth` — `postJsonWithSourceHealth`, `fetchWithSourceHealth`, `fetchWithStaleFallback`. Used for AniList, Kitsu, and integrated with cache/source health.
- **Streaming:** `@/utils/streamingApi` — `createStreamingApi`, `IStreamingApi` (search, fetchStream). AnimeAPI adapter registered in same file.
- **MAL/Jikan/Kitsu:** `@/utils/malClient`, Jikan/Kitsu via axios or `fetchWithSourceHealth` in screens/utils.
- **localDb:** `@/utils/localDb` — get/merge anime and episodes; episode repair state. Used by entities and by watch-episode/episodes-list.

### Domain logic placement

- **In screens:** Home feed assembly, details fetch and cache, watch-episode stream resolution and progress.
- **In cache:** Policy resolution, TTL, revalidation, coalescing (cache layer is domain-aware by namespace).
- **In utils:** Slug resolution, Kitsu ID resolution, episode repair decisions, AnimeAPI series cache.
- **In Redux:** Only state updates; no thunks. Async work is in components/screens or (implicitly) in cache `getOrFetch`.

Business logic is **spread** between screens, cache, and utils rather than in a dedicated domain layer.

### Summary: frontend organization

- **Route-based** for entry and navigation.
- **Layer-based** only loosely: components vs state vs utils; no strict “no UI in state” or “no API in components” enforcement.
- **Feature-based** only by route (e.g. “anime details” = one screen + shared components); no feature slices in state.
- **Mixed:** Some shared UI, some feature components, and heavy data logic in a few screens (home, details, watch-episode).

What the code **actually** does: screens own loading/error and trigger fetches; cache and localDb are the data layer; Redux holds durable user/app state; Context holds current anime/episode for the active flow; streaming is orchestrated in watch-episode with AnimeAPI and optional proxy.

---

## 5. Frontend UMLs

### 5.1 High-level frontend module diagram

```mermaid
graph TB
  subgraph App["app/"]
    Index["index.tsx\n(redirect)"]
    RootLayout["_layout.tsx\n(Provider, PersistGate, Stack)"]
    AuthLayout["(auth)/_layout"]
    RootGroup["(root)/_layout\n(Providers, Stack)"]
    TabsLayout["(tabs)/_layout\n(Tabs)"]
    Screens["Screens\n(home, search, details, watch-episode, ...)"]
  end

  subgraph State["src/state/"]
    Store["store.ts\n(persist)"]
    Slices["slices\n(user, anime, watchlist, continueWatching, ...)"]
    Selectors["selectors"]
  end

  subgraph Context["src/context/"]
    AnimeProvider["SelectedAnimeProvider"]
    EpisodeProvider["EpisodeProvider"]
  end

  subgraph Data["src/cache + utils"]
    Cache["cache/\n(facade, service, policies)"]
    LocalDb["utils/localDb"]
    Streaming["utils/streamingApi"]
  end

  subgraph UI["src/components/"]
    Components["Shared + feature components"]
  end

  Index --> RootLayout
  RootLayout --> AuthLayout
  RootLayout --> RootGroup
  RootGroup --> TabsLayout
  RootGroup --> Screens
  TabsLayout --> Screens

  RootLayout --> Store
  RootGroup --> AnimeProvider
  RootGroup --> EpisodeProvider
  Screens --> Store
  Screens --> AnimeProvider
  Screens --> EpisodeProvider
  Screens --> Cache
  Screens --> LocalDb
  Screens --> Streaming
  Screens --> Components
  Components --> Store
  Components --> Cache
  Components --> Context
```

*Source: `app/_layout.tsx`, `app/(root)/_layout.tsx`, `app/(root)/(tabs)/_layout.tsx`, `src/state/store.ts`, `src/context/*`.*

### 5.2 Component relationship (major screens/features)

```mermaid
graph LR
  subgraph Home
    HomeScreen["home.tsx"]
    CarouselHero["CarouselHeroSection"]
    ContinueWatchingRow["ContinueWatchingRow"]
    AnimeRow["AnimeRow"]
  end

  subgraph Details
    DetailsScreen["details/[id].tsx"]
    CollapsibleHero["CollapsibleHero"]
    PremiumTabNav["PremiumTabNav"]
    AnimeDetails["AnimeDetails"]
    EpisodesList["EpisodesList"]
    CharacterList["CharacterList"]
    AnimeRecommendation["AnimeRecommendation"]
    ReviewsComponent["ReviewsComponent"]
  end

  subgraph Watch
    WatchScreen["watch-episode.tsx"]
    VideoPlayerControls["VideoPlayerControls"]
    EpisodesListW["EpisodesList\nvariant=watch"]
    AnimeForum["AnimeForum"]
    ReviewsComponentW["ReviewsComponent"]
  end

  HomeScreen --> CarouselHero
  HomeScreen --> ContinueWatchingRow
  HomeScreen --> AnimeRow

  DetailsScreen --> CollapsibleHero
  DetailsScreen --> PremiumTabNav
  DetailsScreen --> AnimeDetails
  DetailsScreen --> EpisodesList
  DetailsScreen --> CharacterList
  DetailsScreen --> AnimeRecommendation
  DetailsScreen --> ReviewsComponent

  WatchScreen --> VideoPlayerControls
  WatchScreen --> EpisodesListW
  WatchScreen --> AnimeForum
  WatchScreen --> ReviewsComponentW

  EpisodesList --> EpisodeRow
  EpisodesList --> EpisodeRangeNav
  DetailsScreen --> useSelectedAnime
  WatchScreen --> useSelectedAnime
  WatchScreen --> useEpisodeContext
  EpisodesList --> useSelectedAnime
  EpisodesList --> useEpisodeContext
```

*Source: `app/(root)/(tabs)/home.tsx`, `app/(root)/anime/details/[id].tsx`, `app/(root)/anime/watch-episode.tsx`, `src/components/*`.*

### 5.3 Routing / navigation flow

```mermaid
stateDiagram-v2
  [*] --> index
  index --> auth_flow: !authenticated
  index --> root_tabs: authenticated

  auth_flow: welcome --> onboarding
  auth_flow: onboarding --> auth
  auth_flow: auth --> root_tabs: login success

  root_tabs: home
  root_tabs: search
  root_tabs: watchlist
  root_tabs: settings

  root_tabs --> details: tap anime
  details --> watch_episode: tap episode
  root_tabs --> watch_episode: continue watching (params)
  watch_episode --> details: back
  details --> root_tabs: back

  root_tabs --> watch_history
  root_tabs --> cache_insights
  root_tabs --> genre
  root_tabs --> trending
  root_tabs --> popular
  root_tabs --> top
  root_tabs --> this_season
  root_tabs --> upcoming
  root_tabs --> calendar
```

*Source: `app/index.tsx`, `app/(auth)/*`, `app/(root)/_layout.tsx`, `app/(root)/(tabs)/_layout.tsx`, navigation calls in components.*

### 5.4 State ownership diagram

```mermaid
flowchart TB
  subgraph Redux["Redux (persisted)"]
    user["user\n(isAuthenticated)"]
    anime["anime\n(details, recommended, characters)"]
    watchlist["watchlist\n(items)"]
    continueWatching["continueWatching\n(entries)"]
    watchHistory["watchHistory\n(byAnime)"]
    settings["settings\n(theme, streaming API)"]
    episodeProgress["episodeProgress\n(byKey)"]
  end

  subgraph Context["React Context (transient)"]
    selectedAnime["selectedAnime"]
    selectedEpisode["selectedEpisode"]
  end

  subgraph Cache["Cache + localDb (async)"]
    anilist_feed["ANILIST_FEED\nhome feed"]
    anime_media["getAnimeMedia\nstable/volatile"]
    local_anime["localDb anime"]
    local_episodes["localDb episodes"]
    streaming_pick["streaming pick cache"]
  end

  UI["Screens / Components"] --> Redux
  UI --> Context
  UI --> Cache
  details_screen["details/[id]"] --> selectedAnime
  watch_episode["watch-episode"] --> selectedAnime
  watch_episode --> selectedEpisode
  episodes_list["EpisodesList"] --> selectedAnime
  episodes_list --> selectedEpisode
```

*Source: `src/state/rootReducer.ts`, `src/state/store.ts`, `src/context/anime-provider.tsx`, `src/context/episode-provider.tsx`, usage in screens.*

### 5.5 API interaction diagram

```mermaid
sequenceDiagram
  participant Screen
  participant Cache
  participant Fetch
  participant Anilist
  participant Kitsu
  participant AnimeAPI

  Screen->>Cache: get(bucket, key)
  alt hit
    Cache-->>Screen: data
  else miss
    Cache->>Fetch: fetcher()
    Fetch->>Anilist: POST graphql.anilist.co
    Anilist-->>Fetch: media
    Fetch->>Cache: set(...)
    Cache-->>Screen: data
  end

  Screen->>Cache: getAnimeMedia(malId)
  Cache->>Cache: stable + volatile
  alt hit
    Cache-->>Screen: media
  else miss
    Screen->>Fetch: postJsonWithSourceHealth(AniList)
    Fetch->>Anilist: POST
    Anilist-->>Fetch: media
    Fetch->>Cache: setAnimeMedia
    Cache-->>Screen: media
  end

  Screen->>Fetch: fetchWithSourceHealth(Kitsu episodes)
  Fetch->>Kitsu: GET api/edge/episodes
  Kitsu-->>Fetch: episodes
  Fetch-->>Screen: episodes

  Screen->>AnimeAPI: createStreamingApi().search() / fetchStream()
  AnimeAPI->>AnimeAPI: memory + series cache
  AnimeAPI->>AnimeAPI: GET /anime/:query (if needed)
  AnimeAPI-->>Screen: sources
```

*Source: `app/(root)/(tabs)/home.tsx`, `app/(root)/anime/details/[id].tsx`, `src/cache/index.ts`, `src/cache/fetchWithSourceHealth.ts`, `src/utils/streamingApi.ts`.*

### 5.6 Auth/session flow

```mermaid
sequenceDiagram
  participant User
  participant Welcome
  participant Auth
  participant Redux
  participant Persist

  User->>Welcome: Get started
  Welcome->>Auth: onboarding → auth
  User->>Auth: password + Sign in
  Auth->>Auth: bcrypt.compare(password, PASSWORD_HASH)
  alt match
    Auth->>Redux: dispatch(authenticate())
    Redux->>Persist: persist state
    Auth->>Auth: router.replace('/home')
  else no match
    Auth->>User: Wrong password
  end
```

*Source: `app/(auth)/welcome.tsx`, `app/(auth)/auth.tsx`, `src/state/userSlice.ts`, `app/index.tsx`.*

### 5.7 Dependency direction

```mermaid
flowchart LR
  subgraph app["app/"]
    screens["Screens"]
  end
  subgraph src["src/"]
    state["state/"]
    cache["cache/"]
    context["context/"]
    utils["utils/"]
    components["components/"]
    hooks["hooks/"]
    constants["constants/"]
    types["types/"]
  end
  screens --> state
  screens --> cache
  screens --> context
  screens --> components
  screens --> hooks
  screens --> constants
  components --> state
  components --> cache
  components --> context
  components --> utils
  components --> hooks
  components --> constants
  components --> types
  utils --> cache
  cache --> utils
```

**Evidence:** All app imports use `@/` (src). No app file imports from another app file except relative `../style.css`. Components import from `@/state`, `@/cache`, `@/context`, `@/utils`, `@/hooks`, `@/constants`, `@/types` (e.g. `src/components/episodes-list.tsx`, `src/components/character-list.tsx`). **Dependency direction problems:** (1) No forbidden edges—screens and components can reach state, cache, and utils directly, so domain logic easily lives in UI. (2) `src/utils/streamingApi.ts` imports `@/cache/fetchWithSourceHealth` (utils → cache); acceptable. (3) `src/utils/streamingPickCache.ts` imports `@/cache/cacheService` (utils → cache). No cycle detected; main issue is **lack** of a layer that prevents UI from containing fetch/cache/retry logic.

### 5.8 Error propagation flow

```mermaid
flowchart TD
  API["API (AniList/Kitsu/AnimeAPI)"]
  Fetch["fetchWithSourceHealth\nor postJsonWithSourceHealth"]
  Health["sourceHealth\n(markFailure, markRateLimited)"]
  Screen["Screen / Component"]
  Cache["Cache\n(get / set)"]
  Stale["fetchWithStaleFallback"]
  UI["setError / setRateLimited\nErrorMessage / retry"]

  API -->|4xx/5xx/429| Fetch
  Fetch --> Health
  Fetch -->|throw| Screen
  Screen -->|try/catch| UI
  Screen -->|allowStaleOnError| Stale
  Stale --> Cache
  Cache -->|cached| Screen
  Stale -->|return cached| Screen
```

**Evidence:** `src/cache/fetchWithSourceHealth.ts` (markFailure, markRateLimited on catch); `src/cache/source/sourceHealth.ts`; screens e.g. `app/(root)/(tabs)/home.tsx` L199–207 (setError, status check), `app/(root)/anime/details/[id].tsx` L130–151 (429 → setRateLimited, setCooldownSecondsLeft, interval retry); `fetchWithStaleFallback` returns cached on throw when allowStaleOnError (L104–113).

---

## 6. Frontend State Management Audit

### State systems

| System | Purpose | Persistence | Scope |
|--------|---------|-------------|--------|
| **Redux (RTK)** | Auth, anime details cache (in-memory), watchlist, continue watching, watch history, settings, episode progress | redux-persist (AsyncStorage) for all | Global |
| **React Context** | Selected anime, selected episode | None | (root) tree |
| **Cache (async)** | API response cache, entity cache (e.g. anime media stable/volatile) | AsyncStorage (via cache layer) | Global (async) |
| **localDb** | Normalized anime/episode records, episode repair state | AsyncStorage | Global (async) |
| **Component state** | Loading, error, modal, tab, scroll collapse, etc. | None | Per component |

### Canonical sources of truth

- **Auth:** Redux `state.user.isAuthenticated` (persisted).
- **Watchlist / continue watching / watch history / episode progress:** Redux slices (persisted).
- **Settings (theme, streaming API):** Redux `state.settings` (persisted).
- **“Current anime for this flow”:** Context `selectedAnime` (set by details or watch-episode). **Evidence:** `app/(root)/anime/details/[id].tsx` L100, L129; `app/(root)/anime/watch-episode.tsx` L238.
- **“Current episode for this flow”:** Context `selectedEpisode` (set by episodes list or watch-episode). **Evidence:** `src/components/episodes-list.tsx` (setSelectedEpisode on tap); `app/(root)/anime/watch-episode.tsx` L259.
- **Anime media (detail view):** **Cache** (`getAnimeMedia`/`setAnimeMedia` from `src/cache/animeMediaCache.ts`) plus Context. **Redux `animeSlice` is never written to for details/recommendations/characters:** grep for `dispatch(.*setAnimeDetails|setRecommendedAnime|setCharacters` finds no call sites. Characters use cache `ANILIST_CHARACTERS` + local state in `src/components/character-list.tsx` (L29–30 `useState<Character[]>`, L40–84 get/set cache). Recommendations use cache `ANILIST_RECOMMENDATIONS` in `src/components/recom-grid.tsx`. So anime slice for this data is **dead code**.

### Transient vs persistent

- **Persistent:** All Redux state (via redux-persist); cache and localDb (AsyncStorage).
- **Transient:** Context (selectedAnime, selectedEpisode); all component useState.

### Local vs shared vs server

- **Shared (global):** Redux, cache, localDb.
- **Shared (scoped):** Context under (root).
- **Local:** useState in each screen/component.
- **Server:** No server state; “server” is external APIs; cache mirrors API responses.

### Derived state

- **Reselect:** `selectWatchlistMalIds`, `selectWatchedEpisodeIdsForAnime` are **used** (e.g. `src/components/carasoul-hero.tsx` L72, `src/components/episodes-list.tsx` L63–66). `selectAnimeDetails`, `selectRecommendedAnime`, `selectCharacters`, `selectLastUpdated` are **defined** in `src/state/selectors/index.ts` (L15–33) but **never imported** anywhere in app or src—they read from `state.anime`, which is never populated for those keys. `selectAuthState` is defined but usage not audited here.

### State mutation paths

- **Auth:** `auth.tsx` → `dispatch(authenticate())` or `dispatch(logout())`.
- **Watchlist:** Details/watchlist screens → `dispatch(addToWatchlist(...))` / `removeFromWatchlist(malId)`.
- **Continue watching / watch history / progress:** watch-episode and related → `upsertContinueWatching`, `markEpisodeWatched`, `setEpisodeProgress`.
- **Settings:** Settings screen → `setTheme`, `setDefaultStreamingApi`, etc.
- **Selected anime/episode:** Details screen and watch-episode set Context via `setSelectedAnime` / `setSelectedEpisode`; EpisodesList sets `setSelectedEpisode` on tap.

### Async side effects

- **No Redux thunks:** Async work is in components (useEffect, callbacks) or inside cache `getOrFetch`/revalidate.
- **Pattern:** Component calls `get()`/`getAnimeMedia()`/fetch; on success updates local state and/or cache and/or Context; Redux updates are synchronous dispatches after async work.

### Store/service boundaries

- **Redux:** Only sync actions; no API calls inside reducers.
- **Cache:** Async; used by components and by fetch wrappers (e.g. fetchWithStaleFallback).
- **Context:** Sync setState; values set after async loads in screens.

### Anti-patterns and risks

1. **Dead Redux anime slice for details/recommendations/characters:** No component dispatches `setAnimeDetails`, `setRecommendedAnime`, or `setCharacters`; selectors `selectAnimeDetails`, `selectRecommendedAnime`, `selectCharacters` are never used. Details screen uses cache + Context; character-list and recom-grid use cache + local state. **Evidence:** grep `dispatch\(.*setAnimeDetails` etc. (no matches); grep `selectAnimeDetails|selectRecommendedAnime|selectCharacters` (only selectors/index.ts and docs).
2. **Heavy use of useEffect in watch-episode:** Many interdependent effects (resume params L204–272, provider pick L416–447, stream fetch L449–456, progress/continue-watching L364–388, forum topic L354–364, tab persistence L276–282); order and cancellation are critical. **Evidence:** `app/(root)/anime/watch-episode.tsx`.
3. **Stale closure risk:** Resume-from-params effect (L204–272) intentionally omits `selectedAnime`/`selectedEpisode` from deps to avoid re-runs when they are set during fetch; comment on L272. Fragile if deps are later added.
4. **No request deduplication at screen level:** Multiple components can trigger similar fetches until cache is warm; cache coalescing (`src/cache/revalidation/requestCoalescer.ts`) applies only to identical namespace+key in cache layer.

### State management architecture diagram

```mermaid
flowchart LR
  subgraph Inputs
    UserActions["User actions"]
    ApiResponses["API responses"]
    CacheHits["Cache hits"]
  end

  subgraph Sync["Synchronous"]
    Redux["Redux store"]
    Context["Context\n(selectedAnime, selectedEpisode)"]
    Redux --> Persist["redux-persist\nAsyncStorage"]
  end

  subgraph Async["Asynchronous"]
    Cache["Cache service"]
    LocalDb["localDb"]
  end

  UserActions --> Redux
  UserActions --> Context
  ApiResponses --> Cache
  ApiResponses --> LocalDb
  ApiResponses --> Redux
  CacheHits --> Context
  CacheHits --> Redux
```

### Event/action flow (simplified)

```mermaid
sequenceDiagram
  participant User
  participant Component
  participant Redux
  participant Context
  participant Cache

  User->>Component: tap episode
  Component->>Context: setSelectedEpisode(ep)
  Component->>Router: push watch-episode
  Note over Component: effects run: provider pick, fetchStream
  Component->>Cache: getAnimeApiSeriesCache / search
  Cache-->>Component: provider pick
  Component->>Cache: fetchStream (AnimeAPI)
  Cache-->>Component: sources
  Component->>Redux: upsertContinueWatching, markEpisodeWatched, setEpisodeProgress
```

### State transition flow (watch-episode)

```mermaid
stateDiagram-v2
  [*] --> ResolvingProvider: selectedAnime + selectedEpisode set
  ResolvingProvider --> ProviderPicked: series cache hit or search success
  ResolvingProvider --> SearchDrawer: search empty / error
  ProviderPicked --> LoadingStream: fetchStreamingLinks()
  LoadingStream --> Playing: sources set
  LoadingStream --> Error: fetchStream fail
  Error --> LoadingStream: Retry
  SearchDrawer --> ProviderPicked: user picks result
  Playing --> Playing: onProgress → setEpisodeProgress, upsertContinueWatching
```

*Source: `app/(root)/anime/watch-episode.tsx` (resolvingProvider, selectedProviderAnime, sources, streamError, searchDrawerVisible).*

### Persistence/rehydration

```mermaid
sequenceDiagram
  participant App
  participant PersistGate
  participant Redux
  participant AsyncStorage

  App->>PersistGate: mount
  PersistGate->>Redux: subscribe to rehydrate
  Redux->>AsyncStorage: getItem('persist:root')
  AsyncStorage-->>Redux: serialized state
  Redux->>Redux: parse + sanitize (e.g. continueWatching)
  Redux->>Redux: dispatch REHYDRATE
  Redux-->>PersistGate: rehydrated
  PersistGate->>App: render children (index, then redirect)
```

*Source: `src/state/store.ts` (persistConfig, sanitizeContinueWatchingTransform), `app/_layout.tsx` (PersistGate).*

---

## 7. Backend Architecture

**There is no backend in this repository.** All network calls are from the client to:

- **AniList** (graphql.anilist.co)
- **Kitsu** (kitsu.io/api/edge)
- **AnimeAPI** (configurable, default animeapi.net)
- **Jikan/MAL** (forum/reviews)

Optional **local script:** `scripts/stream-proxy.js` — proxy for stream URLs (e.g. to avoid 403 on some CDNs). It is a separate process, not part of the Expo app.

---

## 8. Backend UMLs

Not applicable (no backend). The only “server-side” behavior is the optional stream proxy script, which is a simple HTTP proxy and not documented as a service architecture here.

---

## 9. Domain Model / Business Concepts

### Major entities (inferred from code)

| Concept | Representation | Where |
|--------|----------------|-------|
| **Anime** | AniList `Media`, MAL id, title, cover, banner, status, episodes, scores, etc. | `src/types/index.ts` (Anime), cache `AnilistMediaFull`, localDb `LocalAnime`, Redux `animeSlice` (partial) |
| **Episode** | Kitsu `Episode` (id, attributes.number, canonicalTitle, thumbnail, etc.) | `src/types/index.ts` (Episode, EpisodesResponse), localDb `LocalEpisode` |
| **Watchlist item** | malId, anilistId, title, coverImage, addedAt | `src/state/watchlistSlice.ts` |
| **Continue watching entry** | malId, title, coverImage, episodeNumber, lastWatchedAt, progressSeconds | `src/state/continueWatchingSlice.ts` |
| **Watch history** | byAnime: malId → episode numbers watched | `src/state/watchHistorySlice.ts` |
| **Episode progress** | (malId, episodeNumber) → resume seconds | `src/state/episodeProgressSlice.ts` |
| **Streaming provider pick** | malId + api → { id, title, image } (AnimeAPI id) | `src/utils/streamingPickCache.ts`, watch-episode state |
| **ID mapping** | mal/anilist/kitsu/provider IDs | `src/entities/mappingEntityStore.ts` |

### Relationships

- **Anime** has many **Episodes** (Kitsu); anime is keyed by MAL id across the app.
- **User** (implicit) has one **Watchlist**, one **Continue watching** list, one **Watch history**, and **Episode progress** per (malId, episodeNumber).
- **Anime** can have a **Streaming pick** per API (e.g. AnimeAPI series id) for resolving stream links.

### Domain invariants (visible in code)

- Continue watching entries are capped (`maxEntries: 20`) and ordered by recency; sanitized on persist (valid malId, title, episodeNumber, coverImage).
- Watch history is a set of episode numbers per anime (no duplicates).
- Episode progress is stored only when seconds > 0.

### Terminology

- **MAL id / idMal:** Primary key for anime in this app.
- **AnimeAPI id:** External provider’s anime id (UUID or slug); used for `fetchStream(animeId, episodeNumber)`.
- **Stable/volatile:** Cache split for anime media (long-lived vs refreshable fields).

### Domain logic encapsulation

- **Cache:** Policies and TTL are domain-aware (e.g. airing vs finished).
- **localDb:** Merge rules (“fill empty only”) are domain logic.
- **Episode repair:** `episodeCacheValidation` and repair state in localDb encapsulate “when to refetch” and “what to trust.”
- **Leakage:** Screens still contain a lot of “what to fetch when” and “how to map API → UI”; this could be moved into services or hooks for clearer boundaries.

---

## 10. Data Flow Audit

### Read flow (e.g. home feed)

1. User opens app → index redirects to home (if authenticated).
2. Home mounts → `useEffect` runs `fetchAnime()`.
3. `fetchAnime()` calls `get('ANILIST_FEED', 'home')`; on miss, calls `fetchWithStaleFallback(getCached, fetchPayload, { source: 'anilist', allowStaleOnError: true })`.
4. `fetchPayload` POSTs to graphql.anilist.co with home query and variables; retries on 429/5xx.
5. On success: `set('ANILIST_FEED', 'home', payload)`; for each media item `setAnimeMedia(malId, m)`; `setTrendingAnime(...)` etc. (local state).
6. UI renders from local state (trendingAnime, seasonAnime, …).

*Source: `app/(root)/(tabs)/home.tsx`.*

### Write flow (e.g. add to watchlist)

1. User taps watchlist on details screen.
2. Handler dispatches `addToWatchlist({ malId, anilistId, title, coverImage, addedAt })`.
3. Redux reducer adds to `state.watchlist.items` (if not already present).
4. redux-persist serializes and writes to AsyncStorage.
5. UI re-renders (e.g. watchlist icon state) via `selectWatchlistMalIds` or direct selector.

### Authenticated request flow

- **Auth:** Password compared to PASSWORD_HASH; on success `authenticate()` is dispatched; state is persisted; redirect to /home.
- **API requests:** No auth tokens for AniList/Kitsu/AnimeAPI; requests are unauthenticated. Only “auth” is the in-app gate (index redirect). So “authenticated request” in this app means “request made after user has passed the password screen.”

### Error flow

- **Network/API errors:** Caught in try/catch in screens or in fetchWithSourceHealth (markFailure / markRateLimited). Screens set local error state and show ErrorMessage or inline message; some use fetchWithStaleFallback to serve stale cache on error.
- **429:** Source health set to rate_limited; some screens show “Too many requests” and retry after cooldown (e.g. details screen).

### Cache/data synchronization

- **Stale-while-revalidate:** Cache returns stale data and triggers background revalidation when policy says so (e.g. `revalidationMode: 'background'`).
- **Rate limit:** When source is rate_limited, fetchWithStaleFallback and cache getOrFetch can return cached data without hitting the network.
- **Eviction:** On app foreground, `cleanupPersistentCache()` runs (persistent eviction). Memory cache is size-bounded (500 entries).

### Read flow sequence (summary)

```mermaid
sequenceDiagram
  participant UI
  participant Cache
  participant API

  UI->>Cache: get(namespace, key)
  alt hit (fresh/stale)
    Cache-->>UI: data
    opt stale + background
      Cache->>API: revalidate
      API-->>Cache: new data
      Cache->>Cache: set(...)
    end
  else miss
    UI->>API: fetch (with health)
    API-->>UI: data
    UI->>Cache: set(...)
  end
```

### Write flow sequence (summary)

```mermaid
sequenceDiagram
  participant User
  participant UI
  participant Redux
  participant Persist

  User->>UI: tap (e.g. watchlist)
  UI->>Redux: dispatch(action)
  Redux->>Redux: reducer
  Redux->>Persist: persist (AsyncStorage)
  Persist-->>Redux: (async)
  Redux-->>UI: new state
  UI->>User: re-render
```

---

## 11. Software Runtime Flow

### Build-time

- **Install:** `yarn`/`npm install`; `postinstall` runs `patch-package`.
- **Start (dev):** `expo start` → Metro bundler; app loads from `app/index.tsx` (and _layout).
- **Web:** `expo export -p web` produces static output (e.g. for GitHub Pages; baseUrl in app.config).

### Bootstrap / runtime init

1. **Expo** loads entry (index.tsx).
2. **Root _layout** mounts: GestureHandlerRootView → Redux Provider(store) → PersistGate(persistor). PersistGate waits for rehydration from AsyncStorage, then renders children.
3. **Children:** SafeAreaProvider → ThemeAwareBackground → ThemeAwareSystemBars → Stack. AppState listener registered for `cleanupPersistentCache` on active.
4. **index.tsx** runs: selector `state.user.isAuthenticated`; redirect to (root)/(tabs)/home or (auth)/welcome.
5. **(root) _layout** (if authenticated): SelectedAnimeProvider → EpisodeProvider → Stack; initial screen (tabs) shows.
6. **Cache:** First use of cache triggers `ensureMigration()` in `@/cache/index.ts` (migrateAnitoerKeys, initCacheMetrics, migrateLegacyCache, cleanupPersistentCache). Subsequent cache calls use already-migrated state.

### Dependency order

- Store is created at module load (`store.ts`); persistor is created immediately after.
- Context providers are mounted when (root) layout mounts.
- Cache migration is lazy on first get/set.

### Hidden layers

- **redux-persist:** Rehydration runs before PersistGate renders children; without it, initial render would show loading=null (root layout uses `loading={null}`).
- **Cache migration:** Single `migrationPromise` ensures one-time migration and blocks first cache access until done.
- **Source health:** In-memory state in `source/sourceHealth.ts`; no persistence; resets on app restart.
- **AnimeAPI in-memory caches:** `animeApiQueryCache`, `animeApiIdToResult` in streamingApi.ts; not persisted; warm only for current session.

### Side effects at runtime

- **AppState listener:** Cleanup persistent cache on every transition to active.
- **LayoutAnimation:** Android enabled in details screen via UIManager.
- **Navigation bar:** watch-episode uses expo-navigation-bar and optional native immersive module when focused.

---

## 12. Architectural Decisions Inferred from Code

| Decision | Evidence | Tradeoff | Assessment |
|----------|----------|----------|------------|
| **Policy-driven cache** | `src/cache/policies.ts`, `policyEngine.ts`, namespace-based get/set | Clear TTL/revalidation per namespace; more code and concepts | Good |
| **Stable/volatile split for anime media** | `animeMediaCache.ts`, `anilistMediaSplit` | Long-lived vs refreshable; avoids overwriting stable with stale | Good |
| **Context for selection** | anime-provider, episode-provider | Avoids prop drilling from details → episodes → watch; not in Redux so not persisted | Reasonable; risk of dual source with cache/Redux |
| **Redux for all durable state** | Single store, slices, persist | One place for watchlist, progress, auth; serialization and sanitization (e.g. continue watching) | Good |
| **No thunks** | No createAsyncThunk in slices | Async in components/cache; simpler Redux but more logic in UI layer | Acceptable; could add thunks for heavy flows later |
| **File-based routing** | expo-router, app/* structure | Convention over config; easy to add screens | Good |
| **Password auth only** | auth.tsx, userSlice, PASSWORD_HASH in env | Simple for small audience; hash in env is a risk if repo/env leaks | Fits product; document env security |
| **localDb merge “fill empty only”** | localDb.ts mergeInto | Multiple sources (AniList, Kitsu, AnimeAPI) enrich same entity over time | Good |
| **Resume from URL params** | watch-episode params malId, episodeNumber, resumeSeconds | Deep link from continue watching; requires loading anime/episode by id | Good; implementation is complex (many effects) |
| **Stream proxy optional** | getStreamProxyBase(), maybeProxyStreamUrl, STREAM_PROXY_URL | Workaround for banned CDNs without changing API | Practical |

---

## 12.1 Contradictions: Intended vs Actual Architecture

| Intended (inferred) | Actual (code evidence) | Evidence |
|---------------------|-------------------------|----------|
| Redux anime slice holds anime details/recommendations/characters for the app. | **No caller ever writes to it.** Details, characters, and recommendations use cache + Context or local state. | Grep: `dispatch(.*setAnimeDetails|setRecommendedAnime|setCharacters` → no matches. `src/components/character-list.tsx` uses `get('ANILIST_CHARACTERS', cacheKey)` and local `useState<Character[]>`. `src/components/recom-grid.tsx` uses `get('ANILIST_RECOMMENDATIONS', cacheKey)`. `app/(root)/anime/details/[id].tsx` uses `getAnimeMedia`/`setAnimeMedia` and `setSelectedAnime`. |
| Selectors selectAnimeDetails, selectRecommendedAnime, selectCharacters are used to read anime data. | **They are never imported.** Only selectWatchlistMalIds and selectWatchedEpisodeIdsForAnime are used. | Grep: `selectAnimeDetails|selectRecommendedAnime|selectCharacters` in src/ and app/ → only definition in `src/state/selectors/index.ts`. |
| Single cache implementation for API response caching. | **Two cache implementations exist.** The active path is `src/cache/cacheService.ts` + `src/cache/index.ts` (facade). `src/cache/cacheStore.ts` (blob store, key `featherneko_cache_v1`) is **never imported** anywhere. | Grep: `from.*cacheStore|require.*cacheStore` → no matches. `src/cache/index.ts` imports only `./cacheService`, not cacheStore. |
| Legacy cache fully migrated to policy-driven cache. | **Legacy blob migration** runs from `src/cache/migration/migrateLegacyCache.ts` (reads `featherneko_cache_v1`, writes to responseCache). Old **cacheStore.ts** is dead code; migration populates the **new** cache from the old blob if present. | `src/cache/index.ts` L37–39 calls `migrateIfNeeded()`. `src/cache/animeMediaCache.ts` L55–61 migrates legacy `ANILIST_MEDIA` on read to stable/volatile then removes legacy key. |
| Search uses a single Anime type. | **Search uses Jikan types** (`Anime`, `JikanResponse` from `@tutkli/jikan-ts`); rest of app uses `src/types/index.ts` Anime or local shapes. | `app/(root)/(tabs)/search.tsx` L13: `import { AnimeClient, Anime, JikanResponse } from '@tutkli/jikan-ts'`. |

---

## 13. Deep Audit Findings

### Structure

| Finding | Severity | Why it matters | Files | Recommendation |
|---------|----------|----------------|-------|----------------|
| **Anime slice is dead for details/recommendations/characters** | High | Redux `animeSlice` (animeDetails, recommendedAnime, characters) is **never written to**; no component dispatches these actions. Selectors for them are never used. Details/characters/recommendations use cache + Context or local state. Slice and selectors are dead code; persist still serializes empty objects. | `src/state/animeSlice.ts` (reducers L22–54), `src/state/selectors/index.ts` (L15–33), `src/state/rootReducer.ts` (anime reducer), `app/(root)/anime/details/[id].tsx`, `src/components/character-list.tsx`, `src/components/recom-grid.tsx` | Remove anime reducer from rootReducer and delete unused selectors; or introduce a single write path (e.g. details screen dispatches setAnimeDetails from cache) and use selectors. Prefer removal/deprecation to avoid duplicate source. |
| **watch-episode.tsx size and complexity** | High | ~680 lines, many useEffects; hard to test and refactor; easy to introduce bugs when changing deps or order. | `app/(root)/anime/watch-episode.tsx` | Extract: (1) resume-from-params hook, (2) provider-pick + stream-fetch hook, (3) progress/continue-watching sync hook; keep screen as composition. |
| **No dedicated selectors for episode progress by anime** | Low | EpisodesList and watch-episode both derive progress key from malId+episodeNumber; small duplication. | `src/state/episodeProgressSlice.ts`, `src/components/episodes-list.tsx` | Use `selectEpisodeProgress` from slice everywhere; or add `selectProgressMapForAnime(state, malId)`. |
| **Folder structure flat under src/** | Low | Components, utils, state are top-level; no feature folders. Not wrong, but scaling may require grouping. | `src/` | Optional: introduce `src/features/` or keep current structure and enforce boundaries via imports (e.g. screens only import from @/state, @/cache, @/components). |

### Frontend

| Finding | Severity | Why it matters | Files | Recommendation |
|---------|----------|----------------|-------|----------------|
| **Heavy data logic in home.tsx** | Medium | Home feed fetch, cache read/write, retry, discovery recs all in one screen; ~300 lines. | `app/(root)/(tabs)/home.tsx` | Extract `useHomeFeed()` and/or move fetch + cache logic to a small “homeFeed” service or hook. |
| **Details screen fetches and rate-limit cooldown in one component** | Medium | fetchAnimeByMalId, 429 handling, interval for cooldown all inline. | `app/(root)/anime/details/[id].tsx` | Extract `useAnimeDetail(malId)` returning { anime, loading, error, rateLimited, retry }. |
| **Prop drilling mostly avoided via Context** | Low | selectedAnime/selectedEpisode are in Context; some components still receive many props (e.g. scrollProps, variant). | Various | Acceptable; consider smaller Contexts if needed. |
| **useEffect dependency comments** | Medium | watch-episode explicitly omits selectedAnime/selectedEpisode from deps to avoid re-runs; correct but fragile. | `app/(root)/anime/watch-episode.tsx` | Document in a short comment at top of effect; or move to a ref-based “initial params” and depend only on params. |

### Data/Contracts

| Finding | Severity | Why it matters | Files | Recommendation |
|---------|----------|----------------|-------|----------------|
| **Anime type vs Anilist shape** | Low | `src/types/index.ts` Anime type; many places cast or use `as` for AniList response (e.g. coverImage.large). | `src/types/index.ts`, details, watch-episode | Add a small `AnilistMedia` type and mapper to app-level `Anime` or use a single source of truth type. |
| **Episode: Kitsu vs localDb** | Low | Episode from Kitsu (id, attributes) vs LocalEpisode (malId, number, thumbnail, image); mapping in episodes-list and watch-episode. | `src/types/index.ts`, `src/utils/localDb.ts`, episodes-list | Keep types; ensure one place that maps Kitsu → LocalEpisode so logic doesn’t drift. |
| **env vars typed via @env** | Low | react-native-dotenv exposes env; typings may be partial. | `@env`, .env.example | Document all used env vars in .env.example and ensure env.d.ts or similar lists them. |

### Quality

| Finding | Severity | Why it matters | Files | Recommendation |
|---------|----------|----------------|-------|----------------|
| **animeSlice guards** | Low | Reducers do `if (!state.animeDetails) state.animeDetails = {}` etc. Suggests possible misuse or hydration edge case. | `src/state/animeSlice.ts` | Keep guards if persist rehydration can leave undefined; otherwise simplify and add tests. |
| **Tests only in cache and content** | Medium | No tests for screens, Redux flows, or streaming. | `src/cache/__tests__/`, `src/content/rich-text/__tests__/` | Add unit tests for selectors and key reducers; integration tests for cache + fetchWithStaleFallback; consider one smoke test for watch-episode flow. |
| **TODO/FIXME** | Low | Not audited exhaustively; worth a grep. | — | Grep and track or resolve. |
| **Dead code** | Low | `@consumet/extensions` in package.json may be unused. **cacheStore.ts** is never imported; legacy blob cache was superseded by cacheService + responseCache. | package.json, `src/cache/cacheStore.ts` | Remove cacheStore.ts or document as legacy; remove @consumet/extensions if unused. |

### 13.1 Dependency direction problems

- **Screens and components import state, cache, utils, context directly:** No intermediate “service” or “use case” layer. Domain logic (what to fetch, when to retry, cache key construction) lives in UI files. **Evidence:** `app/(root)/(tabs)/home.tsx` imports `@/cache`, `@/cache/fetchWithSourceHealth`, `@/utils/getSeasonsDynamic`; `app/(root)/anime/details/[id].tsx` imports `@/cache`, `@/cache/fetchWithSourceHealth`, `@/state/watchlistSlice`, `@/context/anime-provider`; `src/components/character-list.tsx` imports `@/cache`, `@/cache/fetchWithSourceHealth`, `@/context/anime-provider`.
- **No dependency rule forbidding UI → cache or UI → utils:** So “domain” and “transport” are not isolated from UI. **Desired direction:** UI → hooks/services → cache/API; actual: UI → cache/API and UI → utils directly.
- **utils depend on cache:** `src/utils/streamingApi.ts` imports `@/cache/fetchWithSourceHealth`; `src/utils/streamingPickCache.ts` imports `@/cache/cacheService`. Acceptable; no cycle.

### 13.2 Domain logic leaks into UI or transport

| Location | Domain logic in UI/transport | File:lines (approx) |
|----------|------------------------------|----------------------|
| Home feed: query, variables, retry, cache key, setAnimeMedia loop | Screen contains GraphQL query, retry loop, cache key `'home'`, and per-item setAnimeMedia | `app/(root)/(tabs)/home.tsx` L19–77 (query), L134–212 (fetchAnime), L188–193 (setAnimeMedia loop) |
| Details: fetch by malId, cache read/write, rate-limit cooldown (60s), retry | fetchAnimeByMalId in screen; 429 handling with setInterval | `app/(root)/anime/details/[id].tsx` L96–155, L134–148 |
| Watch-episode: resume-from-params (AniList + Kitsu fetch), provider pick, stream fetch, progress sync | Multiple effects implement “load anime by malId,” “resolve provider,” “fetch stream,” “sync progress”; GraphQL and Kitsu URLs inline | `app/(root)/anime/watch-episode.tsx` L75–92 (query), L224–262 (resume fetch), L416–447 (provider), L449–456 (stream), L364–388 (progress) |
| Character-list: GraphQL query, cache key, fetchWithStaleFallback | Query and cache namespace in component | `src/components/character-list.tsx` L47–65 (query), L38–86 (loadCharacters) |
| Recom-grid: cache key, GraphQL, filter logic | Cache key by malId, query, and response filtering in component | `src/components/recom-grid.tsx` L77–108 |
| Review: cache key, GraphQL, pagination | Cache and query in component | `src/components/review.tsx` L57–58, L98–109, L182+ |
| Episodes-list: cache keys, Kitsu URL, repair logic, entity build | loadEpisodes builds cache key, calls resolveKitsuAnimeId, get/set cache, getEpisodeRepairState, buildPageFromEntities | `src/components/episodes-list.tsx` L89–120+, L246 (Kitsu URL) |
| Genre page: cache key construction, GraphQL, set | Cache key from genre/sort/status/format/page; fetch and set in screen | `app/(root)/anime/genre/[genre].tsx` L128–185 |
| Calendar: AniList URL, query, date logic | Hardcoded `ANILIST = 'https://graphql.anilist.co'`; query and variables in screen | `app/(root)/anime/calendar.tsx` L25+ |
| Infinte-scroll-list: AniList URL, query, pagination | Hardcoded endpoint; query in component | `src/components/infinte-scroll-list.tsx` L47+ |

**Transport layer:** `src/cache/fetchWithSourceHealth.ts` is transport-only (axios + source health); no domain logic. Domain leaks are in **UI and feature components**, not in fetchWithSourceHealth.

### 13.3 Duplicated state, types, API contracts, partial migrations

**Duplicated state:**

| Concept | Stored in | Evidence |
|---------|-----------|----------|
| “Current anime” for detail/watch | Context `selectedAnime`; cache `getAnimeMedia(malId)`; never Redux animeSlice | `src/context/anime-provider.tsx`; `src/cache/animeMediaCache.ts`; no dispatch(setAnimeDetails) |
| Characters for anime | Cache `ANILIST_CHARACTERS` + local state in CharacterList | `src/components/character-list.tsx` L29–30, L40, L84 |
| Recommendations for anime | Cache `ANILIST_RECOMMENDATIONS` + local state in recom-grid | `src/components/recom-grid.tsx` (cached + state) |

**Duplicated types:**

| Concept | Definitions | Evidence |
|---------|-------------|----------|
| Anime (media) | `src/types/index.ts` (Anime); `src/utils/localDb.ts` (LocalAnime); `src/cache/utils/anilistMediaSplit.ts` (AnilistMediaStable, AnilistMediaVolatile, AnilistMediaFull); `src/components/anime-row.tsx` L10–16 (local interface Anime); `src/components/carasoul-hero.tsx` L33–40 (local interface Anime); `src/state/animeSlice.ts` uses `Anime` from `@tutkli/jikan-ts` | Multiple shapes for “anime”; row and hero use minimal inline types |
| Episode | `src/types/index.ts` (Episode, EpisodesResponse, EpisodeAttributes); `src/utils/localDb.ts` (LocalEpisode); `src/cache/utils/episodeEntityToPage.ts` (localToEpisode); `src/utils/streamingApi.ts` (AnimeAPIEpisode); `src/utils/animeApiSeriesCache.ts` (AnimeAPICachedEpisode) | Kitsu Episode vs LocalEpisode vs AnimeAPI episode |
| Character | `src/components/character-list.tsx` L10–20 (local interface Character with node/role) | Not in src/types |

**Duplicated API contracts (base URLs / endpoints):**

| API | Occurrences | Evidence |
|-----|-------------|----------|
| AniList GraphQL | 8+ files with `'https://graphql.anilist.co'` or similar | `app/(root)/(tabs)/home.tsx` L148; `app/(root)/anime/details/[id].tsx` L112; `app/(root)/anime/watch-episode.tsx` L226; `app/(root)/anime/calendar.tsx` L25; `app/(root)/anime/genre/[genre].tsx` L177; `src/components/review.tsx` L103, L182; `src/components/character-list.tsx` L78; `src/components/recom-grid.tsx` L85; `src/components/infinte-scroll-list.tsx` L47 |
| Kitsu REST | 3 files with `kitsu.io/api/edge` | `app/(root)/anime/watch-episode.tsx` L251; `src/components/episodes-list.tsx` L246; `src/utils/kitsuResolver.ts` L47, L66 |

**Partial migrations:**

| Migration | Status | Evidence |
|-----------|--------|----------|
| Legacy blob cache (featherneko_cache_v1) → policy cache | Migrator runs; old **reader** (cacheStore.ts) is dead. New code uses cache/index.ts → cacheService. | `src/cache/migration/migrateLegacyCache.ts`; `src/cache/index.ts` (does not import cacheStore); `src/cache/cacheStore.ts` (no imports from rest of repo) |
| ANILIST_MEDIA → ANIME_MEDIA_STABLE + ANIME_MEDIA_VOLATILE | On read: getAnimeMedia reads legacy ANILIST_MEDIA, migrates to stable/volatile, removes legacy key. | `src/cache/animeMediaCache.ts` L55–61 |
| Anitoer key rename | migrateAnitoerKeysIfNeeded runs from cache index. | `src/cache/index.ts` L37; `src/cache/migration/migrateAnitoerKeys.ts` |

---

## 14. Security / Performance / Reliability Review

### Security

- **PASSWORD_HASH in env:** If .env is committed or leaked, anyone with the hash can verify passwords (bcrypt is one-way; they still need to guess the password, but risk increases). **Recommendation:** Keep .env out of repo; use a secret manager or build-time injection for production.
- **Auth is client-only:** No server session; “logout” only clears local state. The app remains usable until persist is cleared. Acceptable for a small-audience app.
- **No sensitive data in logs:** __DEV__ logs are mostly structural; avoid logging tokens or PASSWORD_HASH.

### Performance

- **N+1:** Episodes list loads pages; each page can trigger Kitsu + cache; coalescing in cache helps for identical keys. No obvious N+1 on a single screen for the same key.
- **Re-renders:** Reselect selectors limit re-renders from Redux; Context changes (selectedAnime/selectedEpisode) can re-render all consumers—acceptable for current tree size.
- **Heavy work on JS thread:** No evidence of heavy computation in render; list virtualization (FlatList) used in episodes and search.
- **Cache memory:** Memory cache capped at 500 entries; eviction on app foreground for persistent tier.

### Reliability

- **Rate limiting:** Source health and fetchWithStaleFallback reduce load when rate-limited; good.
- **Retries:** Home feed has explicit retry with backoff for 429/5xx; other screens vary.
- **Cleanup:** PersistGate and cache migration ensure consistent startup; watch-episode uses cancellation (cancelled) in async effects to avoid setState after unmount.
- **Stream proxy:** Optional; if proxy is down, stream may still work without proxy for some URLs.

---

## 15. Testability and Observability

### Testability

- **Redux:** Pure reducers and selectors are easy to unit test; currently only cache and content have tests.
- **Screens:** Hard to test in isolation due to navigation, Context, and many effects; extracting hooks (e.g. useHomeFeed, useAnimeDetail, useWatchEpisodeStream) would allow testing logic without mounting the full screen.
- **Cache:** Already well covered (policyEngine, cacheStatus, requestCoalescer, anilistMediaSplit, etc.).
- **Mocking:** API and cache can be mocked; no global dependency injection, so tests would replace modules or use Jest mocks.

### Observability

- **Logging:** Mostly `__DEV__` console.log/warn; no structured logger or log levels in production.
- **Metrics:** Cache metrics exist (`recordCacheMetric`, cacheMetricsStore, cache insights screen); no general app metrics or error reporting service.
- **Debugging:** Redux DevTools and cache insights (cache-insights screen) help; tracing “why did this component re-render” or “why did this effect run” is manual.

---

## 16. Prioritized Recommendations

### Quick wins

1. **Document env and auth:** Add a short README section on .env (never commit), PASSWORD_HASH generation, and stream proxy.
2. **Use selectEpisodeProgress everywhere:** Replace ad-hoc progress key in EpisodesList with the selector from episodeProgressSlice.
3. **Add selectors for anime detail:** If keeping anime slice, add a single “current anime detail” selector used by one place (e.g. details screen) to avoid multiple sources.

### Medium improvements

1. **Extract hooks from watch-episode:** useResumeFromParams, useStreamingProviderPick, useStreamingLinks, useProgressSync; keep screen as orchestrator.
2. **Extract useHomeFeed and useAnimeDetail:** Reduce screen size and make fetch/cache logic testable.
3. **Clarify anime “source of truth”:** Either deprecate anime slice for current-detail and use cache + Context only, or document and enforce a single write path.

### Larger architecture improvements

1. **Optional Redux thunks for heavy flows:** e.g. “load anime detail” or “resolve stream” as thunks so loading/error/retry live in one place.
2. **Feature folders or boundaries:** If the team grows, consider `src/features/discovery/`, `src/features/player/`, etc., with clear “screens only import from feature + shared.”
3. **Structured logging and optional error reporting:** Replace __DEV__ logs with a small logger (dev vs prod); consider Sentry or similar for production errors.

### Long-term strategy

1. **Keep cache and localDb as the data layer:** Avoid adding more “anime state” in Redux for server-state-like data; use cache + Context (or a future data-fetch library) as the source for “current” anime/episode.
2. **Migrate watch-episode to smaller modules:** Hooks + a thin screen; add integration test for “resume from params → stream plays.”
3. **Review anime slice usage:** Remove or repurpose (e.g. only for “recently viewed” or search results) so that details and watch flows rely on cache + Context only.

---

## 17. Top 10 Most Architecturally Important Files

| Rank | File | Why it matters |
|------|------|----------------|
| 1 | `src/cache/cacheService.ts` | Central cache: get/set/getOrFetch/revalidate; policy resolution; memory + persistent; coalescing and revalidation. All cache reads/writes (except legacy migration) go through this or the facade. |
| 2 | `src/state/store.ts` | Single Redux store and persist config; sanitize transform for continueWatching. Entry point for all durable app state. |
| 3 | `app/(root)/anime/watch-episode.tsx` | Largest and most complex screen; resume-from-params, provider pick, stream fetch, progress/continue-watching sync; tight coupling of Context, Redux, cache, localDb, and streaming utils. |
| 4 | `src/cache/index.ts` | Cache facade used by app and components; ensures migration (legacy + anitoer) on first use; re-exports get, set, getAnimeMedia, setAnimeMedia, clearBuckets, etc. |
| 5 | `src/cache/animeMediaCache.ts` | Canonical anime media read/write: stable/volatile split, legacy ANILIST_MEDIA migration on read. Details screen and home feed depend on it. |
| 6 | `src/components/episodes-list.tsx` | Episode loading for details and watch; orchestrates Kitsu, cache (KITSU_EPISODES_PAGE), localDb, episode repair, and entity→page build. Single place that owns “episode list” fetch and cache semantics. |
| 7 | `app/(root)/anime/details/[id].tsx` | Detail screen: drives getAnimeMedia/setAnimeMedia and Context; rate-limit handling; tab content (details, episodes, characters, recommendations, reviews). |
| 8 | `src/utils/streamingApi.ts` | AnimeAPI adapter (search, fetchStream); in-memory and persisted series cache; only streaming implementation in use. |
| 9 | `src/utils/localDb.ts` | Normalized anime and episode storage; merge rules (“fill empty only”); episode repair state. Entity stores and watch-episode/episodes-list depend on it. |
| 10 | `app/_layout.tsx` | Root layout: Provider, PersistGate, SafeAreaProvider, theme, Stack; AppState→cleanupPersistentCache. Determines bootstrap and global side effects. |

---

## 18. Appendix

### File index (architecturally important)

| File | Role |
|------|------|
| `app/index.tsx` | Entry redirect by auth |
| `app/_layout.tsx` | Root layout, Provider, PersistGate, Stack, cache cleanup |
| `app/(root)/_layout.tsx` | SelectedAnimeProvider, EpisodeProvider, Stack |
| `app/(root)/(tabs)/_layout.tsx` | Tabs (home, search, watchlist, settings) |
| `app/(root)/(tabs)/home.tsx` | Home feed fetch and UI |
| `app/(root)/anime/details/[id].tsx` | Anime detail screen, cache + Context |
| `app/(root)/anime/watch-episode.tsx` | Watch screen, streaming, progress, Context |
| `app/(auth)/auth.tsx` | Password auth, bcrypt, Redux authenticate |
| `src/state/store.ts` | Redux store, persist config, sanitize transform |
| `src/state/rootReducer.ts` | combineReducers |
| `src/state/userSlice.ts` | isAuthenticated |
| `src/state/continueWatchingSlice.ts` | entries, maxEntries |
| `src/state/watchHistorySlice.ts` | byAnime |
| `src/state/episodeProgressSlice.ts` | byKey, selectEpisodeProgress |
| `src/state/settingsSlice.ts` | theme, streaming API config |
| `src/state/selectors/index.ts` | Reselect selectors |
| `src/context/anime-provider.tsx` | selectedAnime Context |
| `src/context/episode-provider.tsx` | selectedEpisode Context |
| `src/cache/index.ts` | Cache facade, migration |
| `src/cache/cacheService.ts` | get, set, getOrFetch, revalidate |
| `src/cache/policies.ts` | POLICIES by namespace |
| `src/cache/fetchWithSourceHealth.ts` | Axios + source health |
| `src/cache/animeMediaCache.ts` | getAnimeMedia, setAnimeMedia |
| `src/utils/streamingApi.ts` | AnimeAPI adapter, createStreamingApi |
| `src/utils/localDb.ts` | getLocalAnime, mergeLocalAnime, getLocalEpisodes, mergeLocalEpisode |
| `src/components/episodes-list.tsx` | Episode loading, Kitsu + cache + localDb |
| `src/types/index.ts` | Anime, Episode, EpisodesResponse, etc. |

### Glossary

- **MAL / idMal:** MyAnimeList id; primary anime key in the app.
- **AnimeAPI:** External REST API (default animeapi.net) for stream links (search by slug, fetchStream by anime id + episode number).
- **Stable/volatile:** Cache split for anime media; stable = long-lived fields, volatile = refreshable (e.g. next airing).
- **Source health:** In-memory state (healthy / degraded / rate_limited) per API source; used to avoid requests when rate-limited and to serve stale.
- **Continue watching:** Redux slice of recent (malId, title, cover, episodeNumber, progressSeconds); capped and sanitized on persist.
- **Streaming pick:** User or auto-picked AnimeAPI anime id for a given MAL id; cached so we don’t re-search every time.

### Unknowns / assumptions

- **PASSWORD_HASH:** Assumed to be bcrypt; generated by `scripts/generate-password-hash.js`; must be in .env and not committed.
- **AnimeAPI base URL:** From settings or ANIMEAPI_URL env; default animeapi.net.
- **MAL_CLIENT_ID:** In .env.example; usage not traced in this audit (may be for a future MAL API).
- **Expo Router:** Assumed to discover all routes under app/ from file system; (root) stack shows (tabs) and other routes as siblings.

### Files that appear legacy / duplicate / suspicious

- **`src/cache/cacheStore.ts`:** Legacy blob cache (key `featherneko_cache_v1`). **Never imported.** Superseded by cacheService + responseCache. Migration in `migrateLegacyCache.ts` reads this blob and writes to new cache; the **module** cacheStore is dead. Remove or mark legacy.
- **Redux animeSlice (animeDetails, recommendedAnime, characters):** No component dispatches setAnimeDetails, setRecommendedAnime, or setCharacters. Selectors selectAnimeDetails, selectRecommendedAnime, selectCharacters are never imported. Slice is dead for this data; details/characters/recommendations use cache + Context or local state.
- **`@consumet/extensions` in package.json:** Not referenced in codebase; may be legacy or planned.
- **`patches/tailwindcss-react-native+1.7.10.patch`:** Indicates a patch; ensure upgrade path is documented.

---

*End of architecture audit (v2.0 second-pass refinement).*
