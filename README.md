# FeatherNeko 👋

From **Karuifeather** — same family as Featherly and FeatherPad and FeatherLane.

**What it is** — A mobile anime app for discovering, tracking, and streaming anime episodes.

**What it does** — Lets you build a watchlist, track progress, pick up where you left off, and stream episodes. Data from AniList, MyAnimeList, and Kitsu.

**Who it's for** — Anime fans who want their watchlist, progress, and episodes in one place.

I had this project sitting in my drive for years. Finally got around to publishing it.

Website: [featherneko.karuifeather.com](https://featherneko.karuifeather.com) · Downloads: [Releases](https://github.com/karuifeather/featherneko/releases)

| Discover feed | Search → details | Home + airing schedule |
| :---: | :---: | :---: |
| <img src="docs/images/discover-feed.gif" alt="Swiping through the Discover feed" width="240"> | <img src="docs/images/search-details.gif" alt="Searching, opening details and browsing episodes" width="240"> | <img src="docs/images/home-browse.gif" alt="Browsing Home shelves and the airing schedule" width="240"> |

---

## Features

- Discover feed that learns from likes, saves and skips, with a taste summary; Home shelves for trending, this season, upcoming, popular and top; genre browse
- Search with relevance ranking, recent searches and "did you mean" suggestions; sort and genre filters
- Details with seasons and sequels, related anime, characters and voice actors, reviews and recommendations
- Watchlist with statuses, hidden titles, continue watching and watch history
- Episode progress and resume, filler guide (animefillerlist.com) and AniSkip intro/outro skipping
- Video player with provider fallback, quality picker, subtitles, playback speed and Picture-in-Picture
- Episode alerts with an in-app notifications inbox, airing calendar in local time, MAL forum discussions per episode
- Offline downloads, backup / restore, and optional AniList / MyAnimeList sync (needs `EXPO_PUBLIC_ANILIST_CLIENT_ID` / `EXPO_PUBLIC_MAL_CLIENT_ID` at build time)

<p>
  <img src="docs/images/home.jpg" alt="Home" width="160">
  <img src="docs/images/anime-detail.jpg" alt="Anime details" width="160">
  <img src="docs/images/filler-guide.jpg" alt="Filler guide" width="160">
  <img src="docs/images/watchlist.jpg" alt="Watchlist" width="160">
  <img src="docs/images/calendar.jpg" alt="Airing schedule" width="160">
</p>

## Tech stack

Expo (React Native) + Expo Router · TypeScript · Redux Toolkit · NativeWind · Jest

## Get started

1. `yarn install`
2. Copy `.env.example` to `.env` and fill in required values (`MAL_CLIENT_ID` — create one at [myanimelist.net/apiconfig](https://myanimelist.net/apiconfig))
3. `yarn start`

Optional values (stream proxy, debrid tokens, dev streams) are documented in `.env.example`. Never commit `.env`.

## Scripts

| Command                     | What it does                                                       |
| --------------------------- | ------------------------------------------------------------------ |
| `yarn start`                | Start the Expo dev server                                          |
| `yarn android` / `yarn ios` | Build and run a native dev build                                   |
| `yarn stream-proxy`         | Local CORS / HLS proxy for web development                         |
| `yarn build:android`        | Local release APK (see below)                                      |
| `yarn test`                 | Jest in watch mode (`yarn test --watchAll=false` for a single run) |
| `yarn lint`                 | ESLint + Prettier                                                  |

## Local build (APK)

**Prerequisites:** Java 17, Android SDK. The build script looks for `JAVA_HOME` or Java 17 in `/usr/lib/jvm/`. `ANDROID_HOME` defaults to `~/Android/Sdk`.

1. `yarn install`
2. Copy `.env.example` to `.env`; set `MAL_CLIENT_ID`, and your Real-Debrid token in Settings (or `REALDEBRID_API_TOKEN` for dev)
3. Put the release signing key in `credentials/` (see below)
4. `npx expo prebuild --platform android --no-install` (once, or when native config/plugins change)
5. `yarn build:android`

Output: `featherneko.apk` at repo root.

**Gotchas:** "Error resolving plugin" → use Java 17 and set `JAVA_HOME`. Re-run prebuild if you change `app.config.js` or Expo plugins. `android/` and `ios/` are gitignored — they exist only after prebuild.

## Signing and secrets

Local builds and CI builds use the **same inputs**, so every APK has the same signature and installs over the previous one:

| Local file (gitignored)                                                                    | GitHub Actions secret        |
| ------------------------------------------------------------------------------------------ | ---------------------------- |
| `.env`                                                                                     | `ENV_FILE`                   |
| `credentials/release.keystore`                                                             | `ANDROID_KEYSTORE_BASE64`    |
| `credentials/signing.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`) | `ANDROID_SIGNING_PROPERTIES` |

After changing any of them, run `yarn secrets:sync` to push them to the repo. Keep a backup of `credentials/` — GitHub secrets can't be read back, and APKs signed with a different key can't update an installed app.

## Releases (CI)

1. Bump `version` in `package.json` (Android `versionCode` is derived from it and must increase).
2. Commit, push, then tag: `git tag v1.0.1 && git push origin v1.0.1`

The tag must match `package.json` (`v1` = `1.0.0`). `.github/workflows/build-android.yml` typechecks, tests, builds the signed APK, verifies its signature and attaches it to a GitHub Release. Run the workflow manually to build an APK artifact without releasing.

## Disclaimer

FeatherNeko does not host any media. Metadata comes from public APIs (AniList, MyAnimeList, Kitsu, Jikan); playback relies on third-party providers or services you configure yourself. Respect the laws and terms of service that apply where you live.
