# FeatherNeko 👋

From **Karuifeather** — same family as Featherly and FeatherPad and FeatherLane.

**What it is** — A mobile anime app for discovering, tracking, and streaming anime episodes.

**What it does** — Lets you build a watchlist, track progress, pick up where you left off, and stream episodes. Data from AniList, MyAnimeList, and Kitsu.

**Who it's for** — Anime fans who want their watchlist, progress, and episodes in one place.

I had this project sitting in my drive for years. Finally got around to publishing it.

Website: [featherneko.karuifeather.com](https://featherneko.karuifeather.com) · Downloads: [Releases](https://github.com/karuifeather/featherneko/releases)

---

## Features

- Discover feed, trending, seasonal, genre browse and search
- Watchlist with statuses, hidden titles and continue-watching
- Episode progress, resume, filler guide and AniSkip intro/outro skipping
- Video player with provider fallback, quality picker, subtitles and Picture-in-Picture
- Episode alerts, airing calendar, MAL forum discussions and reviews
- Offline downloads, backup / restore and account sync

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
