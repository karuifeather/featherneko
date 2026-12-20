import { NativeModules } from "react-native";

const mockShowCastDialog = jest.fn(async () => true);
const mockCastButton = () => null;
const mockEndCurrentSession = jest.fn(async (stop?: boolean) => stop);

jest.mock("react-native-google-cast", () => ({
  __esModule: true,
  CastContext: {
    showCastDialog: () => mockShowCastDialog(),
    getSessionManager: () => ({
      endCurrentSession: (stop?: boolean) => mockEndCurrentSession(stop),
    }),
  },
  useCastState: () => "notConnected",
  useRemoteMediaClient: () => null,
  useCastDevice: () => null,
  useMediaStatus: () => null,
  useStreamPosition: () => null,
  CastButton: mockCastButton,
}));

describe("googleCast loader", () => {
  const original = NativeModules.RNGCCastContext;

  afterEach(() => {
    NativeModules.RNGCCastContext = original;
    jest.clearAllMocks();
  });

  function load(os?: string) {
    let mod!: typeof import("../googleCast");
    jest.isolateModules(() => {
      if (os)
        Object.defineProperty(require("react-native").Platform, "OS", {
          value: os,
          configurable: true,
        });
      mod = require("../googleCast");
    });
    return mod;
  }

  it("is a safe no-op without the native module", async () => {
    delete NativeModules.RNGCCastContext;
    const gc = load();
    expect(gc.loadGoogleCast()).toBeNull();
    expect(gc.isCastSupported()).toBe(false);
    await expect(gc.showCastDialog()).resolves.toBe(false);
    await expect(gc.endCastSession()).resolves.toBeUndefined();
    expect(gc.useCastState()).toMatchObject({
      supported: false,
      devicesAvailable: false,
      client: null,
    });
    expect(gc.getNativeCastButton()).toBeNull();
    expect(mockShowCastDialog).not.toHaveBeenCalled();
  });

  it("is unavailable on web even if a module is registered", () => {
    NativeModules.RNGCCastContext = {};
    expect(load("web").isCastSupported()).toBe(false);
  });

  it("loads the library when the native module is linked", async () => {
    NativeModules.RNGCCastContext = {};
    const gc = load();
    expect(gc.isCastSupported()).toBe(true);
    expect(gc.getNativeCastButton()).toBe(mockCastButton);
    await expect(gc.showCastDialog()).resolves.toBe(true);
    await gc.endCastSession();
    expect(mockEndCurrentSession).toHaveBeenCalledWith(true);
    expect(gc.useCastState()).toMatchObject({
      supported: true,
      devicesAvailable: true,
      client: null,
    });
  });

  it("reports no devices when discovery found none", () => {
    NativeModules.RNGCCastContext = {};
    jest.doMock("react-native-google-cast", () => ({
      CastContext: {},
      useCastState: () => "noDevicesAvailable",
      useRemoteMediaClient: () => null,
      useCastDevice: () => null,
      useMediaStatus: () => null,
      useStreamPosition: () => null,
    }));
    expect(load().useCastState()).toMatchObject({
      supported: true,
      devicesAvailable: false,
    });
    jest.dontMock("react-native-google-cast");
  });
});
