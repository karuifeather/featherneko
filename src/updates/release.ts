/**
 * Pure helpers for reading GitHub Releases: tag -> version, version comparison, APK asset pick.
 * Tags follow the CI rule in .github/workflows/build-android.yml: v1 == 1.0.0, v1.2 == 1.2.0.
 */

export type Version = [number, number, number];

export interface AvailableUpdate {
  /** Normalized x.y.z of the release. */
  version: string;
  /** Tag as published, e.g. "v1.2". */
  tag: string;
  /** Release notes (markdown), may be empty. */
  notes: string;
  /** Direct download URL of the signed APK. */
  apkUrl: string;
  /** APK size in bytes, 0 when unknown. */
  apkSize: number;
  /** Release page, for a fallback "open in browser". */
  pageUrl: string;
}

/** "v1.2" / "1.2.0" / "1" -> [1, 2, 0]; null when it is not a version. */
export function parseVersion(raw: string | null | undefined): Version | null {
  if (!raw) return null;
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/i.exec(raw.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
}

export function formatVersion(v: Version): string {
  return v.join('.');
}

/** Negative when a < b, 0 when equal, positive when a > b. */
export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

interface GithubAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
  state?: string;
}

export interface GithubRelease {
  tag_name?: string;
  body?: string | null;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GithubAsset[];
}

export function pickApkAsset(assets: GithubAsset[] | undefined): GithubAsset | null {
  if (!Array.isArray(assets)) return null;
  return (
    assets.find(
      (a) =>
        typeof a?.name === 'string' &&
        a.name.toLowerCase().endsWith('.apk') &&
        typeof a.browser_download_url === 'string' &&
        (a.state == null || a.state === 'uploaded')
    ) ?? null
  );
}

/**
 * The update a release offers over `installedVersion`, or null when it offers none
 * (older or same version, draft/prerelease, unparsable tag, or the APK is not uploaded yet).
 */
export function updateFromRelease(
  release: GithubRelease | null | undefined,
  installedVersion: string | null | undefined
): AvailableUpdate | null {
  if (!release || release.draft || release.prerelease) return null;
  const latest = parseVersion(release.tag_name);
  const installed = parseVersion(installedVersion);
  if (!latest || !installed) return null;
  if (compareVersions(latest, installed) <= 0) return null;
  const apk = pickApkAsset(release.assets);
  if (!apk?.browser_download_url) return null;
  return {
    version: formatVersion(latest),
    tag: release.tag_name ?? `v${formatVersion(latest)}`,
    notes: (release.body ?? '').trim(),
    apkUrl: apk.browser_download_url,
    apkSize: typeof apk.size === 'number' ? apk.size : 0,
    pageUrl: release.html_url ?? '',
  };
}
