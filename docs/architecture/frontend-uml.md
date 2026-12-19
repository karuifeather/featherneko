# Frontend UML and Diagrams

This document collects frontend-specific UML-style diagrams for FeatherNeko. All diagrams are based on actual code inspection. File-path evidence is given for each diagram.

**Source root:** `app/`, `src/`  
**See also:** `docs/repo-architecture-audit.md` §5 (Frontend UMLs), §5.7 (Dependency direction), §5.8 (Error propagation).

---

## 1. High-level frontend module diagram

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

**Justification:** `app/_layout.tsx`, `app/(root)/_layout.tsx`, `app/(root)/(tabs)/_layout.tsx`, `src/state/store.ts`, `src/context/*`, imports in screens and components.

---

## 2. Component relationship (major screens)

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
  end

  HomeScreen --> CarouselHero
  HomeScreen --> ContinueWatchingRow
  HomeScreen --> AnimeRow
  DetailsScreen --> CollapsibleHero
  DetailsScreen --> PremiumTabNav
  DetailsScreen --> AnimeDetails
  DetailsScreen --> EpisodesList
  WatchScreen --> VideoPlayerControls
  WatchScreen --> EpisodesListW
  WatchScreen --> AnimeForum
  DetailsScreen --> useSelectedAnime
  WatchScreen --> useSelectedAnime
  WatchScreen --> useEpisodeContext
  EpisodesList --> useSelectedAnime
  EpisodesList --> useEpisodeContext
```

**Justification:** Component imports and Context usage in `app/(root)/(tabs)/home.tsx`, `app/(root)/anime/details/[id].tsx`, `app/(root)/anime/watch-episode.tsx`, `src/components/episodes-list.tsx`.

---

## 3. Routing / navigation flow

```mermaid
flowchart TD
  A[index] --> B{authenticated?}
  B -->|no| C[(auth)/welcome]
  B -->|yes| D[(root)/(tabs)]
  C --> E[onboarding]
  E --> F[auth]
  F -->|login| D
  D --> G[home]
  D --> H[search]
  D --> I[watchlist]
  D --> J[settings]
  G --> K[anime/details/id]
  K --> L[anime/watch-episode]
  D --> M[watch-history]
  D --> N[cache-insights]
  D --> O[anime/genre, trending, ...]
```

**Justification:** `app/index.tsx` redirects; `app/(auth)/_layout.tsx` Stack order; `app/(root)/_layout.tsx` Stack; navigation calls (router.push, href) in components.

---

## 4. State ownership (Redux vs Context vs Cache)

```mermaid
flowchart TB
  subgraph Redux["Redux (persisted)"]
    user["user"]
    watchlist["watchlist"]
    continueWatching["continueWatching"]
    watchHistory["watchHistory"]
    settings["settings"]
    episodeProgress["episodeProgress"]
    anime["anime\n(details, recommended, characters)"]
  end

  subgraph Context["Context (transient)"]
    selectedAnime["selectedAnime"]
    selectedEpisode["selectedEpisode"]
  end

  subgraph Async["Async storage / cache"]
    persist["redux-persist\nAsyncStorage"]
    cache["Cache service\n(namespaces)"]
    localDb["localDb\n(anime, episodes)"]
  end

  Redux --> persist
  Screens["Screens"] --> Redux
  Screens --> Context
  Screens --> cache
  Screens --> localDb
```

**Justification:** `src/state/rootReducer.ts`, `src/state/store.ts`, `src/context/anime-provider.tsx`, `src/context/episode-provider.tsx`, `src/cache/index.ts`, `src/utils/localDb.ts`.

---

## 5. API interaction (simplified)

```mermaid
sequenceDiagram
  participant Screen
  participant Cache
  participant Anilist
  participant Kitsu
  participant AnimeAPI

  Screen->>Cache: get / getAnimeMedia
  alt cache miss
    Screen->>Anilist: POST GraphQL
    Anilist-->>Screen: media
    Screen->>Cache: set / setAnimeMedia
  end
  Screen->>Kitsu: GET episodes
  Kitsu-->>Screen: episodes
  Screen->>AnimeAPI: search + fetchStream
  AnimeAPI-->>Screen: sources
```

**Justification:** Home uses cache + AniList; details use getAnimeMedia + AniList; episodes-list uses Kitsu + cache; watch-episode uses AnimeAPI (`src/utils/streamingApi.ts`).

---

## 6. Auth flow

```mermaid
sequenceDiagram
  participant User
  participant AuthScreen
  participant Redux
  participant Persist

  User->>AuthScreen: password + Sign in
  AuthScreen->>AuthScreen: bcrypt.compare(password, PASSWORD_HASH)
  alt match
    AuthScreen->>Redux: dispatch(authenticate())
    Redux->>Persist: persist
    AuthScreen->>AuthScreen: router.replace('/home')
  else no match
    AuthScreen->>User: Wrong password
  end
```

**Justification:** `app/(auth)/auth.tsx`, `src/state/userSlice.ts`, `app/index.tsx` (redirect by isAuthenticated).

---

## 7. Dependency direction (summary)

Screens (`app/`) and components (`src/components/`) import directly from `@/state`, `@/cache`, `@/context`, `@/utils`, `@/hooks`, `@/constants`, `@/types`. No intermediate service layer; domain logic lives in UI. **Evidence:** `app/(root)/(tabs)/home.tsx`; `app/(root)/anime/details/[id].tsx`; `src/components/character-list.tsx`. Full diagram and problems: **docs/repo-architecture-audit.md** §5.7, §13.1.

---

## 8. Error propagation (summary)

API errors: `fetchWithSourceHealth` → `markFailure`/`markRateLimited` in `src/cache/source/sourceHealth.ts`; throw to screen; screens set error state or use `fetchWithStaleFallback`. **Evidence:** `src/cache/fetchWithSourceHealth.ts`; `app/(root)/anime/details/[id].tsx` L130–151 (429 cooldown). Full diagram: **docs/repo-architecture-audit.md** §5.8.
