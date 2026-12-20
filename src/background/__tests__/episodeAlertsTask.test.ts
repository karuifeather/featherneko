const mockDefineTask = jest.fn();
const mockIsRegistered = jest.fn();
const mockRegister = jest.fn(async () => {});
const mockUnregister = jest.fn(async () => {});
const mockRunSync = jest.fn(async () => {});
const mockGetItem = jest.fn();

jest.mock('expo-task-manager', () => ({
  defineTask: (...a: unknown[]) => mockDefineTask(...a),
  isTaskRegisteredAsync: (...a: unknown[]) => mockIsRegistered(...a),
}));
jest.mock('expo-background-task', () => ({
  registerTaskAsync: (...a: unknown[]) => (mockRegister as jest.Mock)(...a),
  unregisterTaskAsync: (...a: unknown[]) => (mockUnregister as jest.Mock)(...a),
  BackgroundTaskResult: { Success: 1, Failed: 2 },
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: (...a: unknown[]) => mockGetItem(...a) },
}));
jest.mock('@/utils/episodeAlertsSync', () => ({
  runEpisodeAlertSync: (...a: unknown[]) => (mockRunSync as jest.Mock)(...a),
}));

// Required (not imported) so the mocks above are initialised before the module-scope defineTask.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const task = require('../episodeAlertsTask') as typeof import('../episodeAlertsTask');
const { EPISODE_ALERTS_INTERVAL_MINUTES, EPISODE_ALERTS_TASK, runBackgroundAlertRefresh, setBackgroundAlertRefresh } =
  task;

const blob = (settings: object, items: object[] = []) =>
  JSON.stringify({ settings: JSON.stringify(settings), watchlist: JSON.stringify({ items }) });

beforeEach(() => {
  mockIsRegistered.mockReset();
  mockRegister.mockClear();
  mockUnregister.mockClear();
  mockRunSync.mockClear();
  mockGetItem.mockReset();
});

describe('episodeAlertsTask', () => {
  it('defines the task at module scope', () => {
    expect(mockDefineTask).toHaveBeenCalledWith(EPISODE_ALERTS_TASK, expect.any(Function));
  });

  it('registers with a 6h minimum interval only when not yet registered', async () => {
    mockIsRegistered.mockResolvedValue(false);
    await setBackgroundAlertRefresh(true);
    expect(mockRegister).toHaveBeenCalledWith(EPISODE_ALERTS_TASK, { minimumInterval: 360 });
    expect(EPISODE_ALERTS_INTERVAL_MINUTES).toBe(360);

    mockRegister.mockClear();
    mockIsRegistered.mockResolvedValue(true);
    await setBackgroundAlertRefresh(true);
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('unregisters when alerts are off and swallows native errors', async () => {
    mockIsRegistered.mockResolvedValue(true);
    await setBackgroundAlertRefresh(false);
    expect(mockUnregister).toHaveBeenCalledWith(EPISODE_ALERTS_TASK);

    mockIsRegistered.mockRejectedValue(new Error('restricted'));
    await expect(setBackgroundAlertRefresh(true)).resolves.toBeUndefined();
  });

  it('reconciles from persisted state in background mode', async () => {
    mockGetItem.mockResolvedValue(
      blob({ newEpisodeAlerts: true, alarmStyleAlerts: true }, [
        { malId: 5, status: 'watching' },
        { malId: 6, hidden: true },
      ])
    );
    await expect(runBackgroundAlertRefresh()).resolves.toBe(true);
    expect(mockGetItem).toHaveBeenCalledWith('persist:root');
    expect(mockRunSync).toHaveBeenCalledWith(true, [{ malId: 5, status: 'watching' }], {
      style: 'alarm',
      titleLanguage: 'english',
      background: true,
    });
  });

  it('cancels leftover alerts and unregisters itself when alerts were turned off', async () => {
    mockGetItem.mockResolvedValue(blob({ newEpisodeAlerts: false }, [{ malId: 5, status: 'watching' }]));
    mockIsRegistered.mockResolvedValue(true);
    await runBackgroundAlertRefresh();
    expect(mockRunSync).toHaveBeenCalledWith(false, [], { background: true });
    expect(mockUnregister).toHaveBeenCalled();
  });

  it('task executor maps outcomes to BackgroundTaskResult', async () => {
    const executor = mockDefineTask.mock.calls[0][1] as () => Promise<number>;
    mockGetItem.mockResolvedValue(blob({ newEpisodeAlerts: true }));
    await expect(executor()).resolves.toBe(1);
    mockGetItem.mockRejectedValue(new Error('io'));
    await expect(executor()).resolves.toBe(2);
  });
});
