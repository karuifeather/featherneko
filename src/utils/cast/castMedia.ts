/**
 * Pure helpers for Chromecast: decide whether a stream can be handed to a Cast receiver and build
 * the MediaInfo the receiver loads. No runtime import of react-native-google-cast here (types
 * only), so this file is safe on web and in Jest.
 */
import type { MediaInfo, MediaTrack } from "react-native-google-cast";
import type { DirectSubtitle } from "@/utils/direct/types";

/** Google's Default Media Receiver (plays HLS / DASH / MP4 without a custom receiver app). */
export const DEFAULT_CAST_RECEIVER_APP_ID = "CC1AD845";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "10.0.2.2"]);

/** Request headers the receiver cannot send; a stream that needs one can't be cast. */
const BLOCKING_HEADERS = ["referer", "origin", "authorization", "cookie"];

/** `/proxy` query params that carry such headers (`ua` is ignored, see isCastableUrl). */
const BLOCKING_PROXY_PARAMS = ["referer", "origin", "auth"];

export type CastUrlResult =
  | { ok: true; url: string }
  | { ok: false; reason: string };

export const CAST_REASON = {
  torrent:
    "Torrent streams play through the in-app server on this phone, so a Chromecast cannot reach them.",
  headers:
    "This source needs request headers (Referer / Origin / auth) that a Chromecast cannot send. Try another source to cast.",
  local:
    "This source is served from the in-app server on this phone, so a Chromecast cannot reach it.",
  file: "Downloaded episodes are stored on this phone and cannot be cast.",
  embed: "Embedded web players cannot be cast.",
  invalid: "This stream has no URL a Chromecast can open.",
} as const;

function parseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function hostOf(u: URL): string {
  return u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
}

export function isLoopbackUrl(url: string): boolean {
  const u = parseUrl(url);
  return !!u && LOOPBACK_HOSTS.has(hostOf(u));
}

function needsBlockingHeaders(
  headers?: Record<string, string | undefined> | null,
): boolean {
  if (!headers) return false;
  return Object.entries(headers).some(
    ([k, v]) =>
      typeof v === "string" &&
      v.trim() !== "" &&
      BLOCKING_HEADERS.includes(k.toLowerCase()),
  );
}

/**
 * Whether `url` (as the local player sees it) can be loaded by a Cast receiver, and if so which
 * URL to send it.
 *
 * The in-app LocalHttpServer only listens on 127.0.0.1, so loopback URLs are unreachable from a
 * Chromecast. A loopback `/proxy?url=X` that only exists for HLS rewriting / a User-Agent is
 * unwrapped to `X`; one that injects Referer / Origin / auth is refused. User-Agent alone is not
 * treated as blocking: providers attach a browser UA by default and CDNs rarely enforce it.
 */
export function isCastableUrl(
  url: string | null | undefined,
  headers?: Record<string, string | undefined> | null,
  streamType?: "hls" | "dash" | "mp4" | "embed",
): CastUrlResult {
  if (!url) return { ok: false, reason: CAST_REASON.invalid };
  if (streamType === "embed") return { ok: false, reason: CAST_REASON.embed };
  if (/^file:/i.test(url)) return { ok: false, reason: CAST_REASON.file };
  const u = parseUrl(url);
  if (!u || (u.protocol !== "http:" && u.protocol !== "https:")) {
    return { ok: false, reason: CAST_REASON.invalid };
  }
  if (needsBlockingHeaders(headers))
    return { ok: false, reason: CAST_REASON.headers };

  if (LOOPBACK_HOSTS.has(hostOf(u))) {
    const path = u.pathname.replace(/\/+$/, "");
    if (path.startsWith("/torrent"))
      return { ok: false, reason: CAST_REASON.torrent };
    if (path === "/proxy") {
      if (
        BLOCKING_PROXY_PARAMS.some(
          (p) => (u.searchParams.get(p) ?? "").trim() !== "",
        )
      ) {
        return { ok: false, reason: CAST_REASON.headers };
      }
      const inner = u.searchParams.get("url");
      // Recurse once: the wrapped URL must itself be a reachable http(s) URL.
      if (inner && !isLoopbackUrl(inner))
        return isCastableUrl(inner, null, streamType);
      return { ok: false, reason: CAST_REASON.local };
    }
    return { ok: false, reason: CAST_REASON.local };
  }
  return { ok: true, url };
}

export function castContentType(
  url: string,
  isM3U8?: boolean,
  streamType?: "hls" | "dash" | "mp4" | "embed",
): string {
  if (streamType === "dash" || /\.mpd(\?|$)/i.test(url))
    return "application/dash+xml";
  if (isM3U8 || streamType === "hls" || /\.m3u8(\?|$)/i.test(url))
    return "application/x-mpegURL";
  if (/\.webm(\?|$)/i.test(url)) return "video/webm";
  return "video/mp4";
}

function isVttSubtitle(sub: DirectSubtitle): boolean {
  const fmt = (sub.format ?? "").toLowerCase();
  if (fmt) return fmt === "vtt" || fmt === "webvtt";
  return /\.vtt(\?|$)/i.test(sub.url);
}

export interface CastSubtitleTrack {
  /** Index into the original `subtitles` array (matches the player's `ext:<i>` ids). */
  sourceIndex: number;
  track: MediaTrack;
}

/** External WebVTT tracks the receiver can fetch itself (no required headers, not loopback). */
export function castSubtitleTracks(
  subtitles: DirectSubtitle[] | null | undefined,
): CastSubtitleTrack[] {
  const out: CastSubtitleTrack[] = [];
  (subtitles ?? []).forEach((sub, i) => {
    if (!sub?.url || !isVttSubtitle(sub)) return;
    if (needsBlockingHeaders(sub.headers)) return;
    const res = isCastableUrl(sub.url);
    if (!res.ok) return;
    out.push({
      sourceIndex: i,
      track: {
        id: out.length + 1,
        type: "text",
        subtype: "subtitles",
        contentId: res.url,
        contentType: "text/vtt",
        name: sub.label || sub.srclang || `Subtitle ${i + 1}`,
        ...(sub.srclang ? { language: sub.srclang } : {}),
      },
    });
  });
  return out;
}

export interface BuildCastMediaInfoInput {
  url: string;
  isM3U8?: boolean;
  streamType?: "hls" | "dash" | "mp4" | "embed";
  animeTitle?: string | null;
  episodeTitle?: string | null;
  episodeNumber?: number | null;
  posterUri?: string | null;
  subtitles?: DirectSubtitle[] | null;
  durationSeconds?: number;
}

/** MediaInfo for RemoteMediaClient.loadMedia. `url` must already be castable (see isCastableUrl). */
export function buildCastMediaInfo(input: BuildCastMediaInfoInput): MediaInfo {
  const {
    url,
    isM3U8,
    streamType,
    animeTitle,
    episodeTitle,
    episodeNumber,
    posterUri,
  } = input;
  const series = animeTitle?.trim() || undefined;
  const epTitle = episodeTitle?.trim() || undefined;
  const title =
    epTitle ??
    (episodeNumber != null
      ? `Episode ${episodeNumber}`
      : (series ?? "FeatherNeko"));
  const poster =
    posterUri && /^https?:\/\//i.test(posterUri) && !isLoopbackUrl(posterUri)
      ? posterUri
      : null;
  const tracks = castSubtitleTracks(input.subtitles).map((t) => t.track);
  const info: MediaInfo = {
    contentUrl: url,
    contentId: url,
    contentType: castContentType(url, isM3U8, streamType),
    streamType: "buffered" as MediaInfo["streamType"],
    metadata: {
      type: "tvShow",
      title,
      ...(series ? { seriesTitle: series } : {}),
      ...(episodeNumber != null ? { episodeNumber } : {}),
      ...(poster ? { images: [{ url: poster }] } : {}),
    },
  };
  if (tracks.length > 0) info.mediaTracks = tracks;
  if (input.durationSeconds && input.durationSeconds > 0)
    info.streamDuration = input.durationSeconds;
  return info;
}

/**
 * Cast track id for the player's active subtitle id (`ext:<i>`), or null when the active track is
 * off, embedded, or not castable.
 */
export function castTrackIdForSubtitle(
  activeSubId: string | null | undefined,
  subtitles: DirectSubtitle[] | null | undefined,
): number | null {
  const m = /^ext:(\d+)$/.exec(activeSubId ?? "");
  if (!m) return null;
  const idx = Number(m[1]);
  return (
    castSubtitleTracks(subtitles).find((t) => t.sourceIndex === idx)?.track
      .id ?? null
  );
}
