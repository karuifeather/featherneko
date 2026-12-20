import React, { useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDispatch, useStore } from 'react-redux';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import { backupFileName, buildBackup, parseBackup, serializeBackup, type BackupFile } from '@/backup/format';
import { planRestore, summarizeBackup, type RestoreMode } from '@/backup/merge';
import { applyBackup } from '@/backup/applyAction';
import {
  CAN_SAVE_TO_FOLDER,
  IS_WEB,
  copyBackupText,
  exportBackupText,
  pickBackupFileNative,
  pickBackupFileWeb,
  pickListExportNative,
  pickListExportWeb,
  readClipboardText,
  saveBackupToFolderAndroid,
} from '@/backup/io';
import { parseListImport } from '@/backup/import/parse';
import { importToRestoreSlices, planImport, type ImportSummary } from '@/backup/import/plan';
import { fillMissingCovers, resolveMissingMalIds } from '@/backup/import/resolve';
import type { ImportEntry, ImportSource } from '@/backup/import/types';
import type { RootState } from '@/state/store';

interface ListImport {
  source: ImportSource;
  entries: ImportEntry[];
  malformed: number;
  summary: ImportSummary;
}

const SOURCE_LABEL: Record<ImportSource, string> = { mal: 'MyAnimeList', anilist: 'AniList' };

export default function BackupRestoreScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { bg, hex } = useThemeColors();
  const store = useStore<RootState>();
  const dispatch = useDispatch();
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [pasted, setPasted] = useState('');
  const [backup, setBackup] = useState<BackupFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<RestoreMode>('merge');
  const [listImport, setListImport] = useState<ListImport | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importBusy, setImportBusy] = useState(false);

  const makeJson = () =>
    serializeBackup(buildBackup(store.getState() as never, { includeSecrets }));

  const handleExport = async () => {
    try {
      await exportBackupText(makeJson(), backupFileName());
    } catch {
      Alert.alert('Export failed', 'Could not share the backup. Try "Copy to clipboard" instead.');
    }
  };

  const handleSaveToDevice = async () => {
    try {
      const ok = await saveBackupToFolderAndroid(makeJson(), backupFileName());
      if (ok) Alert.alert('Saved', 'Backup saved to the folder you chose.');
    } catch {
      Alert.alert('Save failed', 'Could not save to that folder. Try "Share / save backup" instead.');
    }
  };

  const handleCopy = async () => {
    await copyBackupText(makeJson());
    Alert.alert('Copied', 'Backup copied to the clipboard. Paste it into a note or file to keep it.');
  };

  const load = (text: string) => {
    const res = parseBackup(text);
    if (res.ok) {
      setBackup(res.backup);
      setError(null);
    } else {
      setBackup(null);
      setError(res.error);
    }
  };

  const handlePick = async () => {
    try {
      const text = IS_WEB ? await pickBackupFileWeb() : await pickBackupFileNative();
      if (text != null) load(text);
    } catch {
      setError('Could not read that file.');
    }
  };

  const handlePasteClipboard = async () => {
    const text = await readClipboardText();
    setPasted(text);
    load(text);
  };

  const doRestore = () => {
    if (!backup) return;
    dispatch(applyBackup(planRestore(store.getState() as never, backup, mode)));
    setBackup(null);
    setPasted('');
    Alert.alert('Restore complete', mode === 'merge' ? 'Backup merged into your library.' : 'Your library was replaced by the backup.');
  };

  const handleRestore = () => {
    if (mode === 'replace') {
      Alert.alert('Replace everything?', 'Your current watchlist, lists, history and progress will be overwritten.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Replace', style: 'destructive', onPress: doRestore },
      ]);
    } else {
      doRestore();
    }
  };

  const handlePickListExport = async () => {
    setImportBusy(true);
    try {
      const file = IS_WEB ? await pickListExportWeb() : await pickListExportNative();
      if (!file) return;
      const res = parseListImport(file.text, file.name);
      if (!res.ok) {
        setListImport(null);
        setImportError(res.error);
        return;
      }
      // AniList entries without a MAL id (data export) are matched via the ID cache / AniList.
      // MAL exports have no cover images; fetch them so imported titles don't show placeholders.
      const entries = await fillMissingCovers(await resolveMissingMalIds(res.entries));
      const { summary } = planImport(store.getState() as never, entries, Date.now());
      setListImport({ source: res.source, entries, malformed: res.malformed, summary });
      setImportError(null);
    } catch {
      setListImport(null);
      setImportError('Could not read that file.');
    } finally {
      setImportBusy(false);
    }
  };

  const doListImport = () => {
    if (!listImport) return;
    const state = store.getState() as never;
    const plan = planImport(state, listImport.entries, Date.now());
    dispatch(applyBackup(importToRestoreSlices(state, plan)));
    setListImport(null);
    const done = `${plan.summary.add} added, ${plan.summary.update} updated.`;
    if (IS_WEB) window.alert(`Import complete. ${done}`);
    else Alert.alert('Import complete', done);
  };

  const handleListImport = () => {
    if (!listImport) return;
    const { add, update } = listImport.summary;
    const title = `Import from ${SOURCE_LABEL[listImport.source]}?`;
    const msg = `${add} will be added and ${update} updated. Nothing is removed from your library.`;
    // react-native-web's Alert is a no-op.
    if (IS_WEB) {
      if (window.confirm(`${title}\n\n${msg}`)) doListImport();
      return;
    }
    Alert.alert(title, msg, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Import', onPress: doListImport },
    ]);
  };

  const counts = backup ? summarizeBackup(backup.data) : null;
  const importSkipped = listImport
    ? listImport.summary.unchanged + listImport.summary.unmatched + listImport.malformed
    : 0;

  const header = (label: string) => (
    <Text
      style={{
        fontSize: TYPOGRAPHY.caption.fontSize,
        fontWeight: '600',
        color: hex.textTertiary,
        textTransform: 'uppercase',
        letterSpacing: 0.8,
        marginBottom: 10,
        marginTop: 20,
      }}
    >
      {label}
    </Text>
  );

  const button = (label: string, onPress: () => void, primary = false, disabled = false) => (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: RADIUS.card,
        backgroundColor: primary ? ACCENT.primary : hex.surface,
        opacity: disabled ? 0.5 : 1,
        marginBottom: 8,
        alignItems: 'center',
      }}
    >
      <Text style={{ color: primary ? '#fff' : hex.text, fontWeight: '600' }}>{label}</Text>
    </TouchableOpacity>
  );

  const card = { backgroundColor: hex.surface, borderRadius: RADIUS.card, padding: 14 } as const;

  return (
    <View className={`flex-1 ${bg}`} style={{ paddingTop: insets.top }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 }}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <FontAwesomeIcon icon={faChevronLeft} size={18} color={hex.text} />
        </TouchableOpacity>
        <Text style={{ fontSize: 20, fontWeight: '700', color: hex.text, marginLeft: 6 }}>Backup & restore</Text>
      </View>
      <ScrollView
        contentContainerStyle={{ padding: 20, paddingTop: 0, paddingBottom: insets.bottom + 40 }}
        keyboardShouldPersistTaps="handled"
      >
        {header('Export')}
        <View style={card}>
          <Text style={{ color: hex.textSecondary, marginBottom: 12 }}>
            Saves your watchlist, custom lists, watch history, progress, continue watching, episode alerts and settings to a JSON file you can keep in Files, Drive or on your device.
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={{ color: hex.text, fontWeight: '600' }}>Include API tokens</Text>
              <Text style={{ color: hex.textTertiary, fontSize: 12 }}>
                Debrid keys are left out unless you turn this on. Anyone with the file could use them.
              </Text>
            </View>
            <Switch value={includeSecrets} onValueChange={setIncludeSecrets} accessibilityLabel="Include API tokens" />
          </View>
          {button(IS_WEB ? 'Download backup' : 'Share / save backup', handleExport, true)}
          {CAN_SAVE_TO_FOLDER && button('Save to device', handleSaveToDevice)}
          {!IS_WEB && button('Copy to clipboard', handleCopy)}
        </View>

        {header('Restore')}
        <View style={card}>
          {button('Choose backup file', handlePick, !IS_WEB)}
          {!IS_WEB && (
            <>
              <Text style={{ color: hex.textSecondary, marginVertical: 8 }}>
                Or copy the backup text, then paste it here.
              </Text>
              <TextInput
                value={pasted}
                onChangeText={(t) => {
                  setPasted(t);
                  if (t.trim()) load(t);
                  else {
                    setBackup(null);
                    setError(null);
                  }
                }}
                multiline
                placeholder="Paste backup JSON"
                placeholderTextColor={hex.textTertiary}
                autoCorrect={false}
                autoCapitalize="none"
                accessibilityLabel="Backup JSON"
                style={{
                  minHeight: 80,
                  maxHeight: 140,
                  color: hex.text,
                  borderWidth: 1,
                  borderColor: hex.textTertiary,
                  borderRadius: RADIUS.card,
                  padding: 10,
                  marginBottom: 8,
                }}
              />
              {button('Paste from clipboard', handlePasteClipboard)}
            </>
          )}
          {error ? <Text style={{ color: '#ef4444', marginTop: 4 }}>{error}</Text> : null}
          {counts ? (
            <View style={{ marginTop: 8 }}>
              <Text style={{ color: hex.text, fontWeight: '600', marginBottom: 4 }}>
                Backup from {backup!.exportedAt ? new Date(backup!.exportedAt).toLocaleString() : 'unknown date'}
              </Text>
              <Text style={{ color: hex.textSecondary }}>
                {counts.watchlist} watchlist, {counts.watchHistoryAnime} anime with history ({counts.watchedEpisodes} episodes),{' '}
                {counts.progressEntries} progress entries, {counts.continueWatching} continue watching, {counts.inbox} alerts
                {counts.customLists ? `, ${counts.customLists} custom list${counts.customLists === 1 ? '' : 's'}` : ''}
                {counts.hasSettings ? ', settings' : ''}
                {counts.hasSecrets ? ', API tokens' : ''}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, marginVertical: 12 }}>
                {(['merge', 'replace'] as RestoreMode[]).map((m) => (
                  <TouchableOpacity
                    key={m}
                    onPress={() => setMode(m)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: mode === m }}
                    style={{
                      flex: 1,
                      padding: 10,
                      borderRadius: RADIUS.card,
                      borderWidth: 1,
                      borderColor: mode === m ? ACCENT.primary : hex.textTertiary,
                    }}
                  >
                    <Text style={{ color: hex.text, fontWeight: '600' }}>{m === 'merge' ? 'Merge' : 'Replace'}</Text>
                    <Text style={{ color: hex.textTertiary, fontSize: 12 }}>
                      {m === 'merge' ? 'Keep newer entry; keep my settings' : 'Overwrite with backup'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              {button(mode === 'merge' ? 'Merge backup' : 'Replace with backup', handleRestore, true)}
            </View>
          ) : null}
        </View>

        {header('Import list')}
        <View style={card}>
          <Text style={{ color: hex.textSecondary, marginBottom: 12 }}>
            Import your MyAnimeList XML export or an AniList JSON export. Entries are merged into your watchlist and watched episodes; nothing is removed.
          </Text>
          {button(importBusy ? 'Reading…' : 'Choose list export', handlePickListExport, false, importBusy)}
          {importBusy ? <ActivityIndicator color={ACCENT.primary} style={{ marginVertical: 4 }} /> : null}
          {importError ? <Text style={{ color: '#ef4444', marginTop: 4 }}>{importError}</Text> : null}
          {listImport ? (
            <View style={{ marginTop: 8 }}>
              <Text style={{ color: hex.text, fontWeight: '600', marginBottom: 4 }}>
                {SOURCE_LABEL[listImport.source]} list: {listImport.entries.length} entries
              </Text>
              <Text style={{ color: hex.textSecondary }}>
                {listImport.summary.add} to add, {listImport.summary.update} updated, {importSkipped} skipped
              </Text>
              {importSkipped > 0 ? (
                <Text style={{ color: hex.textTertiary, fontSize: 12, marginTop: 2 }}>
                  {[
                    listImport.summary.unchanged ? `${listImport.summary.unchanged} already up to date` : '',
                    listImport.summary.unmatched ? `${listImport.summary.unmatched} without a MyAnimeList match` : '',
                    listImport.malformed ? `${listImport.malformed} unreadable` : '',
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </Text>
              ) : null}
              <View style={{ height: 12 }} />
              {button(
                `Import ${listImport.summary.add + listImport.summary.update} entries`,
                handleListImport,
                true,
                listImport.summary.add + listImport.summary.update === 0
              )}
            </View>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}
