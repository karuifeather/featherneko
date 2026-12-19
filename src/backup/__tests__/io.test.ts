const mockShare = jest.fn(async () => undefined);
const mockWrite = jest.fn(async () => undefined);
const mockCreate = jest.fn();
jest.mock('expo-clipboard', () => ({}));
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: (...a: unknown[]) => mockShare(...(a as [])) }));
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///c/b.json' }] })),
}));
jest.mock('expo-file-system/legacy', () => ({ StorageAccessFramework: {}, EncodingType: { UTF8: 'utf8' } }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: class {
    uri: string;
    constructor(...p: string[]) {
      this.uri = p.join('/');
    }
    create = mockCreate;
    write = mockWrite;
    text = async () => '{"ok":1}';
  },
}));

import { exportBackupText, pickBackupFileNative } from '../io';

describe('native backup io', () => {
  it('writes a cache file and shares it as json', async () => {
    await exportBackupText('{}', 'featherneko-backup-2026-01-01.json');
    expect(mockCreate).toHaveBeenCalledWith({ overwrite: true });
    expect(mockWrite).toHaveBeenCalledWith('{}');
    expect(mockShare).toHaveBeenCalledWith('file:///cache/featherneko-backup-2026-01-01.json', expect.objectContaining({ mimeType: 'application/json' }));
  });
  it('reads the picked document', async () => {
    expect(await pickBackupFileNative()).toBe('{"ok":1}');
  });
});
