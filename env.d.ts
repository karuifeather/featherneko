/**
 * Type declaration for react-native-dotenv (@env).
 * Values are injected at build time from .env; all are optional at compile time.
 */
/** Side-effect stylesheet imports (processed by NativeWind/Metro). */
declare module '*.css';

declare module '@env' {
  export const MAL_CLIENT_ID: string | undefined;
  export const STREAM_PROXY_URL: string | undefined;
  export const DEV_STREAM_URL: string | undefined;
  export const DEV_STREAM_REFERER: string | undefined;
  export const DEV_STREAM_ORIGIN: string | undefined;
  export const DEV_STREAM_USER_AGENT: string | undefined;
  /** Dev-only fallback; user token in Settings takes precedence. */
  export const REALDEBRID_API_TOKEN: string | undefined;
  export const ALLDEBRID_API_TOKEN: string | undefined;
  export const TORBOX_API_TOKEN: string | undefined;
  export const PREMIUMIZE_API_TOKEN: string | undefined;
  /** Optional Kuhi / aryaniiil/anime-api backend URL. */
  export const KUHI_API_URL: string | undefined;
  export const ANIMEAPI_URL: string | undefined;
  /** Nyaa CORS proxy for web dev (e.g. http://localhost:3333/nyaa). */
  export const NYAA_PROXY_URL: string | undefined;
  /** Real-Debrid API CORS proxy for web dev (e.g. http://localhost:3333/realdebrid). */
  export const REALDEBRID_PROXY_URL: string | undefined;
}

declare namespace NodeJS {
  interface ProcessEnv {
    /** Optional Sentry DSN (inlined at build time). Empty = crash reporting unavailable. */
    EXPO_PUBLIC_SENTRY_DSN?: string;
    EXPO_PUBLIC_ANILIST_CLIENT_ID?: string;
    EXPO_PUBLIC_MAL_CLIENT_ID?: string;
  }
}
