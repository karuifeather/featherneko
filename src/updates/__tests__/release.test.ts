import { compareVersions, parseVersion, pickApkAsset, updateFromRelease } from '../release';

const apk = (name = 'featherneko-v1.1.apk') => ({
  name,
  browser_download_url: `https://github.com/x/y/releases/download/v1.1/${name}`,
  size: 1234,
  state: 'uploaded',
});

describe('parseVersion', () => {
  it('normalizes tags the same way CI does', () => {
    expect(parseVersion('v1')).toEqual([1, 0, 0]);
    expect(parseVersion('v1.2')).toEqual([1, 2, 0]);
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3]);
    expect(parseVersion(' V10.0.1 ')).toEqual([10, 0, 1]);
  });
  it('rejects non-versions', () => {
    expect(parseVersion('')).toBeNull();
    expect(parseVersion(null)).toBeNull();
    expect(parseVersion('nightly')).toBeNull();
    expect(parseVersion('v1.2-beta')).toBeNull();
  });
});

describe('compareVersions', () => {
  it('compares numerically, not as strings', () => {
    expect(compareVersions([1, 10, 0], [1, 9, 0])).toBeGreaterThan(0);
    expect(compareVersions([1, 0, 0], [1, 0, 0])).toBe(0);
    expect(compareVersions([0, 9, 9], [1, 0, 0])).toBeLessThan(0);
  });
});

describe('pickApkAsset', () => {
  it('picks the uploaded .apk asset', () => {
    expect(pickApkAsset([{ name: 'notes.txt', browser_download_url: 'u' }, apk()])?.name).toBe(
      'featherneko-v1.1.apk'
    );
  });
  it('ignores assets still uploading', () => {
    expect(pickApkAsset([{ ...apk(), state: 'starter' }])).toBeNull();
    expect(pickApkAsset(undefined)).toBeNull();
  });
});

describe('updateFromRelease', () => {
  const release = { tag_name: 'v1.1', body: '## Changes\n- stuff', html_url: 'page', assets: [apk()] };

  it('returns the update when the release is newer', () => {
    expect(updateFromRelease(release, '1.0.0')).toEqual({
      version: '1.1.0',
      tag: 'v1.1',
      notes: '## Changes\n- stuff',
      apkUrl: apk().browser_download_url,
      apkSize: 1234,
      pageUrl: 'page',
    });
  });
  it('returns null when installed is same or newer', () => {
    expect(updateFromRelease(release, '1.1.0')).toBeNull();
    expect(updateFromRelease(release, '2.0.0')).toBeNull();
  });
  it('returns null when the APK is not attached yet (CI still building)', () => {
    expect(updateFromRelease({ ...release, assets: [] }, '1.0.0')).toBeNull();
  });
  it('returns null for drafts, prereleases and missing data', () => {
    expect(updateFromRelease({ ...release, draft: true }, '1.0.0')).toBeNull();
    expect(updateFromRelease({ ...release, prerelease: true }, '1.0.0')).toBeNull();
    expect(updateFromRelease({}, '1.0.0')).toBeNull();
    expect(updateFromRelease(release, null)).toBeNull();
  });
});
