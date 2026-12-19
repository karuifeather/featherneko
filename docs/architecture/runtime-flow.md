# Software Runtime Flow

How the FeatherNeko app starts and what runs “under the hood.” No backend; client-only.

**Sources:** `app/index.tsx`, `app/_layout.tsx`, `app/(root)/_layout.tsx`, `src/state/store.ts`, `src/cache/index.ts`, and related. File-path evidence is cited in each subsection.

---

## 1. Build / install

- **Install:** `yarn` or `npm install`; `postinstall` runs `patch-package` (applies `patches/`).
- **Dev:** `expo start` → Metro bundler; app entry is Expo’s resolution of `app/` (index and _layout).
- **Web:** `expo export -p web`; output can be deployed (e.g. GitHub Pages with baseUrl in app.config).

---

## 2. Bootstrap order

1. **Expo** loads the app; root layout is `app/_layout.tsx`.
2. **_layout.tsx** mounts:
   - `GestureHandlerRootView`
   - `Provider` with `store` (created at module load in `src/state/store.ts`)
   - `PersistGate` with `persistor` (persistStore(store)); **loading={null}** so nothing is shown while rehydrating
   - After rehydration, children render: `SafeAreaProvider` → `ThemeAwareBackground` + `ThemeAwareSystemBars` → `Stack` with screens `(root)` and `(auth)`
3. **AppState listener** registered: on `change` to `active`, `cleanupPersistentCache()` is called (fire-and-forget). Subscription is removed on unmount.
4. **Initial route:** Expo Router resolves initial URL; typically index is shown first.
5. **index.tsx** runs:
   - `useSelector((state: RootState) => state.user.isAuthenticated)`
   - If true: return `<Redirect href={'/(root)/(tabs)/home'} />`
   - If false: return `<Redirect href="/(auth)/welcome" />`
6. **(root) _layout** (when authenticated): mounts `SelectedAnimeProvider` → `EpisodeProvider` → `Stack` with screen `(tabs)`. Other (root) routes (e.g. anime/details/[id]) are file-based and push onto this stack when navigated to.
7. **(tabs) _layout:** Renders `Tabs` with custom `TranslucentTabBar`; tab screens are home, search, watchlist, settings.

---

## 3. Dependency order

- **Store:** Created when `src/state/store.ts` is first imported (root layout imports it). `persistReducer` wraps `rootReducer`; `persistStore(store)` creates persistor.
- **Rehydration:** redux-persist reads from AsyncStorage and dispatches rehydrate; PersistGate waits for it then renders children. So **Redux state is available** after PersistGate children mount.
- **Context providers:** Mounted when (root) layout mounts (only after user is authenticated and index has redirected to (root)).
- **Cache:** No init at startup. First call to `get`/`set`/etc. in `src/cache/index.ts` triggers `ensureMigration()`, which runs:
  - `migrateAnitoerKeysIfNeeded()`
  - `initCacheMetrics()`
  - `migrateIfNeeded()` (legacy cache migration)
  - `cleanupPersistentCache()` (fire-and-forget)
  Migration is guarded by a single `migrationPromise` so it runs only once and all callers await the same promise.

---

## 4. Hidden / supporting layers

- **redux-persist:** Rehydration must complete before PersistGate renders children; otherwise initial auth check in index could run before `user.isAuthenticated` is restored.
- **Cache migration:** Lazy; first cache access blocks until migration and initial cleanup complete.
- **Source health:** In-memory state in `src/cache/source/sourceHealth.ts` (healthy / degraded / rate_limited per source). Not persisted; resets on app restart.
- **Torrent search:** Nyaa results are fetched on demand in `watch-episode.tsx`; Real-Debrid magnet/cache state is not persisted across sessions in v1.
- **Theme:** ThemeAwareSystemBars and ThemeAwareBackground read theme (e.g. from Redux settings or system); no separate “theme init” step beyond store rehydration.

---

## 5. Side effects at runtime

- **AppState → cleanupPersistentCache:** On every transition to `active`, persistent cache eviction runs (fire-and-forget). **File:** `app/_layout.tsx`.
- **LayoutAnimation (Android):** In details screen, `UIManager.setLayoutAnimationEnabledExperimental(true)` is called in useEffect. **File:** `app/(root)/anime/details/[id].tsx`.
- **Navigation bar (watch-episode):** On focus (Android), expo-navigation-bar and optional native `ImmersiveMode` hide the nav bar; on blur they restore. **File:** `app/(root)/anime/watch-episode.tsx`.
- **Tab persistence (watch-episode):** Last selected tab (episodes, comments, discussion, etc.) is read from AsyncStorage on mount and written on tab change. **File:** `app/(root)/anime/watch-episode.tsx`.

---

## 6. Flow diagram (bootstrap)

```mermaid
flowchart TD
  A[Expo loads app] --> B[_layout.tsx]
  B --> C[Provider store]
  C --> D[PersistGate]
  D --> E[Rehydrate from AsyncStorage]
  E --> F[SafeAreaProvider + Stack]
  F --> G[index.tsx]
  G --> H{isAuthenticated?}
  H -->|yes| I[(root) _layout]
  H -->|no| J[(auth) _layout]
  I --> K[SelectedAnimeProvider]
  K --> L[EpisodeProvider]
  L --> M[Stack: (tabs) or pushed route]
  M --> N[(tabs) or anime/details, watch-episode, ...]
  N --> O[First cache use]
  O --> P[ensureMigration]
  P --> Q[migrateAnitoerKeys, initCacheMetrics, migrateLegacy, cleanupPersistentCache]
```

---

## 7. Episode streaming (Real-Debrid only)

Playback is resolved in `app/(root)/anime/watch-episode.tsx` via `createStreamingApi` → `RealDebridAdapter`. Token from Settings (`realDebridApiToken`) or dev env `REALDEBRID_API_TOKEN` (`src/utils/streamingEnv.ts`).

**Flow:**

1. **Search** — `searchNyaa` (`src/utils/nyaaSearch.ts`), rate-limited via Bottleneck; results ranked by `rankTorrentsForEpisode` (`src/utils/torrentMatcher.ts`).
2. **Magnet** — User picks a torrent (or top match); adapter resolves magnet from hash/cache.
3. **Real-Debrid API** (`src/utils/realDebridClient.ts`) — `addMagnet` → `selectFiles` (best video, MP4 preferred) → `pollUntilReady` → `unrestrictLink`.
4. **Playback** — Direct HTTPS URL (`isM3U8: false`) passed to `expo-video`; no on-device P2P.

Errors from Real-Debrid are mapped to user-facing messages (invalid token, overload, dead magnet, no video file). API tokens are never logged.

---

*See also: **docs/repo-architecture-audit.md** §11 (Software Runtime Flow).*
