import AsyncStorage from '@react-native-async-storage/async-storage';

const mockDownloadAsync = jest.fn();
const mockStartActivity = jest.fn();

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0' } } }));
jest.mock('expo-file-system/legacy', () => ({
  getContentUriAsync: jest.fn(async (uri: string) => uri.replace('file://', 'content://')),
}));
jest.mock('expo-intent-launcher', () => ({
  startActivityAsync: (...args: unknown[]) => mockStartActivity(...args),
}));
jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    name: string;
    exists = false;
    size: number | null = null;
    constructor(dir: { uri: string }, name: string) {
      this.name = name;
      this.uri = `${dir.uri}/${name}`;
    }
    delete() {
      this.exists = false;
    }
  }
  return {
    File,
    Paths: { cache: { uri: 'file:///cache', list: () => [] } },
    DownloadTask: jest.fn().mockImplementation((_url: string, dest: InstanceType<typeof File>, opts: { onProgress?: (p: { bytesWritten: number; totalBytes: number }) => void }) => ({
      downloadAsync: async () => {
        opts.onProgress?.({ bytesWritten: 617, totalBytes: 1234 });
        return mockDownloadAsync(dest);
      },
    })),
  };
});

import {
  __resetAppUpdateForTests,
  checkForUpdate,
  downloadAndInstallUpdate,
  getUpdateState,
  skipUpdateVersion,
} from '../appUpdate';

const release = {
  tag_name: 'v1.1',
  body: 'notes',
  html_url: 'https://github.com/karuifeather/featherneko/releases/tag/v1.1',
  assets: [
    {
      name: 'featherneko-v1.1.apk',
      browser_download_url: 'https://example.invalid/featherneko-v1.1.apk',
      size: 1234,
      state: 'uploaded',
    },
  ],
};

function mockFetch(body: unknown, status = 200) {
  (global as any).fetch = jest.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
}

beforeEach(async () => {
  __resetAppUpdateForTests();
  await AsyncStorage.clear();
  mockDownloadAsync.mockReset();
  mockStartActivity.mockReset();
  (global as any).__DEV__ = false;
});

describe('checkForUpdate', () => {
  it('opens the prompt when a newer release has an APK', async () => {
    mockFetch(release);
    await checkForUpdate();
    const s = getUpdateState();
    expect(s.status).toBe('available');
    expect(s.update?.version).toBe('1.1.0');
    expect(s.promptOpen).toBe(true);
  });

  it('throttles automatic checks but not manual ones', async () => {
    mockFetch(release);
    await checkForUpdate();
    await checkForUpdate();
    expect((global as any).fetch).toHaveBeenCalledTimes(1);
    await checkForUpdate({ manual: true });
    expect((global as any).fetch).toHaveBeenCalledTimes(2);
  });

  it('does not auto-prompt a skipped version, but a manual check does', async () => {
    mockFetch(release);
    await checkForUpdate({ manual: true });
    await skipUpdateVersion();
    await AsyncStorage.removeItem('appUpdate:lastCheckAt');
    await checkForUpdate();
    expect(getUpdateState().promptOpen).toBe(false);
    await checkForUpdate({ manual: true });
    expect(getUpdateState().promptOpen).toBe(true);
  });

  it('is silent on errors for auto checks and reports them for manual checks', async () => {
    mockFetch({}, 403);
    await checkForUpdate();
    expect(getUpdateState()).toMatchObject({ status: 'idle', error: null });
    await checkForUpdate({ manual: true });
    expect(getUpdateState().status).toBe('error');
    expect(getUpdateState().error).toMatch(/rate limiting/);
  });

  it('reports up to date when the latest release is the installed one', async () => {
    mockFetch({ ...release, tag_name: 'v1' });
    await checkForUpdate({ manual: true });
    expect(getUpdateState().status).toBe('up-to-date');
  });
});

describe('downloadAndInstallUpdate', () => {
  it('downloads the APK and opens the package installer with a content URI', async () => {
    mockFetch(release);
    await checkForUpdate({ manual: true });
    mockDownloadAsync.mockImplementation(async (dest) => Object.assign(dest, { exists: true, size: 1234 }));
    mockStartActivity.mockResolvedValue({ resultCode: 0 });

    await downloadAndInstallUpdate();

    expect(mockStartActivity).toHaveBeenCalledWith('android.intent.action.VIEW', {
      data: 'content:///cache/featherneko-update-1.1.0.apk',
      type: 'application/vnd.android.package-archive',
      flags: 1,
    });
    expect(getUpdateState().status).toBe('ready');
  });

  it('rejects a truncated download and lets the user retry', async () => {
    mockFetch(release);
    await checkForUpdate({ manual: true });
    mockDownloadAsync.mockImplementation(async (dest) => Object.assign(dest, { exists: true, size: 10 }));

    await downloadAndInstallUpdate();

    expect(mockStartActivity).not.toHaveBeenCalled();
    expect(getUpdateState()).toMatchObject({ status: 'available', promptOpen: true });
    expect(getUpdateState().error).toMatch(/incomplete/);
  });
});
