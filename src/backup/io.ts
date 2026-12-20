/**
 * Platform I/O for backups.
 *  - web: Blob download + <input type=file>
 *  - native: real .json files. Export writes to the cache dir and opens the share sheet
 *    (Files/Drive/etc.), Android can also save straight to a chosen folder via SAF.
 *    Import uses the system document picker. Clipboard copy/paste remain as fallbacks.
 */
import { Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { File, Paths } from 'expo-file-system';
import * as LegacyFS from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';

export const IS_WEB = Platform.OS === 'web';
export const CAN_SAVE_TO_FOLDER = Platform.OS === 'android';

/** Returns true when the content was handed off to the user. */
export async function exportBackupText(json: string, fileName: string): Promise<boolean> {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  }
  const file = new File(Paths.cache, fileName);
  file.create({ overwrite: true });
  await file.write(json);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/json',
    dialogTitle: 'Save FeatherNeko backup',
    UTI: 'public.json',
  });
  return true;
}

/** Android only: let the user pick a folder and write the backup there. False if cancelled. */
export async function saveBackupToFolderAndroid(json: string, fileName: string): Promise<boolean> {
  const perm = await LegacyFS.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!perm.granted) return false;
  const uri = await LegacyFS.StorageAccessFramework.createFileAsync(
    perm.directoryUri,
    fileName.replace(/\.json$/i, ''),
    'application/json',
  );
  await LegacyFS.writeAsStringAsync(uri, json, { encoding: LegacyFS.EncodingType.UTF8 });
  return true;
}

/** Native only: open the system document picker and resolve with the file text (null if cancelled). */
export async function pickBackupFileNative(): Promise<string | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
  });
  if (res.canceled || !res.assets?.length) return null;
  return new File(res.assets[0].uri).text();
}

export async function copyBackupText(json: string): Promise<void> {
  await Clipboard.setStringAsync(json);
}

export async function readClipboardText(): Promise<string> {
  return Clipboard.getStringAsync();
}

/** Web only: open a file chooser and resolve with the file text (null if cancelled). */
export function pickBackupFileWeb(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') return resolve(null);
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      file.text().then(resolve, reject);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export interface PickedFile {
  name: string;
  text: string;
}

const isGzName = (name: string) => /\.gz$/i.test(name);

/** Native: pick a MAL (.xml) / AniList (.json) list export. Gzip files are not read (see parseListImport). */
export async function pickListExportNative(): Promise<PickedFile | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: ['text/xml', 'application/xml', 'application/json', 'application/gzip', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
  });
  if (res.canceled || !res.assets?.length) return null;
  const asset = res.assets[0];
  const name = asset.name ?? '';
  return { name, text: isGzName(name) ? '' : await new File(asset.uri).text() };
}

/** Web: same as pickListExportNative via <input type=file>. */
export function pickListExportWeb(): Promise<PickedFile | null> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') return resolve(null);
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xml,.json,.gz,application/xml,text/xml,application/json';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      if (isGzName(file.name)) return resolve({ name: file.name, text: '' });
      file.text().then((text) => resolve({ name: file.name, text }), reject);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}
