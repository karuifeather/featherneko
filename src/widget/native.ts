import { NativeModules, Platform } from 'react-native';

type HomeWidgetNative = { setData: (json: string) => Promise<boolean> };

function getModule(): HomeWidgetNative | null {
  if (Platform.OS !== 'android') return null;
  const mod = (NativeModules as { HomeWidget?: HomeWidgetNative }).HomeWidget;
  return mod && typeof mod.setData === 'function' ? mod : null;
}

/** True on Android builds that include the widget plugin (false on iOS/web/Expo Go). */
export function isHomeWidgetAvailable(): boolean {
  return getModule() != null;
}

/** Hands the snapshot JSON to the widget. Never throws. */
export async function pushHomeWidgetData(json: string): Promise<void> {
  const mod = getModule();
  if (!mod) return;
  try {
    await mod.setData(json);
  } catch {
    // widget refresh is best-effort
  }
}
