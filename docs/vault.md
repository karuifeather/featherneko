# Vault (private area) — foundation

Code name `vault`. User-visible name: `VAULT_LABEL` in `src/vault/label.ts` (currently "Archive"). Opt-in, locked,
isolated holder for AniList `isAdult: true` anime. Phase 2 = screens, phase 3 = playback.

## Hard rules
- Main-app queries keep `isAdult: false`, never conditional on settings. Adult data comes only from
  `src/vault/queries.ts`. `src/vault/__tests__/guard.test.ts` fails if any non-vault source under `app/` or `src/`
  contains `isAdult: <anything but false>`.
- UI copy is neutral. Use constants from `label.ts`; explicit wording is allowed only in `VAULT_AGE_CONFIRM`.
- No notifications for vault items (episode alerts, reminders, inbox). Do not call reminder/notification utilities with vault ids.
- Never write vault ids into `watchlist`, `watchHistory`, `continueWatching`, `searchHistory`, `taste`, `episodeProgress`.
- Setting off (`settings.vaultEnabled === false`, default) => no UI, `/vault` redirects home.
- Don't route vault fetches through `cachedQuery` (persistent caches would keep vault responses outside the encrypted
  store) unless you use a vault-only namespace and clear it in `disableVault`.

## API
- `@/vault/label`: `VAULT_LABEL`, `VAULT_SETTINGS_SUBTITLE`, `VAULT_LOCK_PROMPT`, `VAULT_AGE_CONFIRM`, `VAULT_DISABLE_CONFIRM`.
- `@/vault/types`: `VaultCard` (primary key `anilistId`; `malId` nullable), `VaultPoolSpec`.
- `@/vault/queries`: `buildVaultPoolQuery(spec)` (page/perPage/sort/search/genreIn/genreNotIn/tagIn/minScore),
  `VAULT_DETAILS_QUERY`, `normalizeVaultMedia(raw)` (null unless `isAdult === true`; no idMal needed),
  `fetchVaultPool(spec)` (uncached, via `anilistGraphql`, namespace `VAULT_POOL_PAGE`).
- `@/state/vaultSlice` (`state.vault`): watchlist, history (cap 100), progress/durations keyed `"anilistId-episode"`,
  recentSearches (cap 10), likes/dismissed. Actions: `addToVaultWatchlist`, `removeFromVaultWatchlist`,
  `setVaultWatchStatus`, `recordVaultProgress`, `removeVaultHistory`, `clearVaultHistory`, `addVaultSearch`,
  `clearVaultSearches`, `likeVaultTitle`, `unlikeVaultTitle`, `dismissVaultTitle`, `wipeVault`.
  Helpers: `vaultProgressKey`, `selectVaultTasteWeights`.
- `settings.vaultEnabled` + `setVaultEnabled`.
- `@/vault/actions`: `disableVault(dispatch)` wipes state, encrypted blob, key, PIN, lock.
- `@/vault/VaultGate`: wrap vault routes (done in `app/(root)/vault/_layout.tsx`). `@/vault/useVaultLock`: `{unlocked, lock, touch}`.
  `@/vault/vaultLock`: singleton; `@/vault/lock`: injectable `createVaultLock(deps)` (tests).
  Phase 3 player: if it runs outside the gate subtree, call `vaultLock.touch()` on interaction (or while playing) so
  the 2 min idle timer doesn't lock mid-episode; the gate resets it on touches inside its subtree only.

## Persistence / encryption
`vault` has its own redux-persist config (key `vault`, throttle 1s) in `rootReducer.ts` and is blacklisted from the
root blob (`store.ts`). Storage engine `src/vault/secureStorage.ts`: AES-256-GCM (node-forge, deep-imported
`lib/aes` only, Metro-safe) over AsyncStorage; the random 256-bit key is in `expo-secure-store`. Tampered or
undecryptable blobs rehydrate as empty. `destroyVaultStorage()` removes blob and key.

## Lock
Cold start is always locked (unlock state is memory only). Unlock: device biometric/credential via
`expo-local-authentication`, else/also in-app PIN (>=4 digits; salted, 20k-round SHA-256 in secure-store; exponential
lockout after 5 failures: 30s doubling, max 1h). Re-locks on app `background` (hook) and after 2 min idle
(`DEFAULT_IDLE_MS`). **Exit re-locks**: `vault/_layout.tsx` calls `vaultLock.lock()` when the layout unmounts
(back/pop/redirect) or when `useSegments()` leaves `vault` (`isInVaultSegments`, `src/vault/lockPolicy.ts`), so a fresh
entry always authenticates; in-vault navigation (tabs, details, watch/fullscreen/orientation, settings) keeps the layout
mounted and never re-locks, and the system auth dialog only backgrounds while still locked (lock() is a no-op then).
Children render only while unlocked, so back-stack/deep-link entry cannot show content before auth; `VaultShell`
unmounts on lock and clears `memCache`. Header icon reflects state (lock-open when unlocked): tapping locks and leaves
the vault (otherwise the gate would re-prompt at once); when locked it starts unlock. Gate shows a blank cover whenever the app is not `active`, and uses `expo-screen-capture`
(`FLAG_SECURE` on Android, blur on iOS app switcher).

## Known limits
- PIN hash can be brute-forced offline by someone with device root; device auth is the real protection.
- RN `<Image>` uses the OS HTTP cache; there is no vault-specific image cache to clear (hook it into `disableVault` if added).
- Needs a dev-client/native rebuild (new native modules: secure-store, local-authentication, screen-capture, crypto).

## Phase 2 screens
Routes: `vault/(tabs)/{index,discover,search,genres,library}` (top segmented nav, `tabBarPosition: 'top'`), `vault/genre/[genre]`
(`?kind=genre|tag|list`), `vault/anime/[id]` (AniList id). Episode taps push `/vault/watch/[id]?episode=N` (playback module).
Data: `src/vault/ui/hooks.ts` over `fetchVaultPool`/`fetchVaultDetail`, cached only in `src/vault/memCache.ts`
(in-memory, `vault:` keys, cleared when the vault layout unmounts). Feed: `src/vault/discover/engine.ts` (pure; reuses
`@/discover/rng` + `profile` cosine; reads only `state.vault`). Genre `Hentai` is hidden from lists (redundant flag).
Genres tab is tag-centric: curated `VAULT_TAG_SECTIONS` (real AniList tag names, each verified 20+ adult titles) plus a dynamic 'popular' row (`useVaultPopularTags`, memCache); generic genres only as a small secondary group (`VAULT_BROWSE_GENRES`).
