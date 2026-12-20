import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SPEED_OPTIONS } from './playerLogic';

export interface SettingsSubtitleOption {
  id: string;
  label: string;
}

export interface PlayerSettingsSheetProps {
  visible: boolean;
  /** fullscreen renders in-tree (a Modal would not follow our rotated fullscreen layout) */
  fullscreen: boolean;
  onClose: () => void;
  playbackRate: number;
  onChangeRate: (rate: number) => void;
  subtitleOptions: SettingsSubtitleOption[];
  activeSubtitleId: string;
  onChangeSubtitle: (id: string) => void;
  /** Quality list; when empty or single, the section is hidden (Auto only). */
  qualityOptions?: { id: string; label: string }[];
  activeQualityId?: string;
  onChangeQuality?: (id: string) => void;
  /** Sub/Dub preference; section hidden when onChangeAudio is not provided. */
  audioPreference?: 'sub' | 'dub';
  onChangeAudio?: (audio: 'sub' | 'dub') => void;
  /** Auto-skip intro toggle; section hidden when onChangeAutoSkip is not provided. */
  autoSkipIntro?: boolean;
  onChangeAutoSkip?: (enabled: boolean) => void;
  /** "Reset playback preferences for this show"; hidden when not provided. */
  onResetShowPrefs?: () => void;
  onOpenSources?: () => void;
}

const AUDIO_OPTIONS: { id: 'sub' | 'dub'; label: string }[] = [
  { id: 'sub', label: 'Sub (Japanese)' },
  { id: 'dub', label: 'Dub (English)' },
];

function Content(props: PlayerSettingsSheetProps) {
  const {
    onClose,
    playbackRate,
    onChangeRate,
    subtitleOptions,
    activeSubtitleId,
    onChangeSubtitle,
    qualityOptions,
    activeQualityId,
    onChangeQuality,
    audioPreference,
    onChangeAudio,
    autoSkipIntro,
    onChangeAutoSkip,
    onResetShowPrefs,
    onOpenSources,
  } = props;
  const showQuality = !!qualityOptions && qualityOptions.length > 1 && !!onChangeQuality;
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>Playback settings</Text>
        <TouchableOpacity onPress={onClose} hitSlop={10} accessibilityRole="button">
          <Text style={styles.done}>Done</Text>
        </TouchableOpacity>
      </View>
      <ScrollView showsVerticalScrollIndicator={false}>
        <Text style={styles.section}>Playback speed</Text>
        <View style={styles.chips}>
          {SPEED_OPTIONS.map((r) => (
            <TouchableOpacity
              key={r}
              onPress={() => onChangeRate(r)}
              style={[styles.chip, playbackRate === r && styles.chipActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: playbackRate === r }}
            >
              <Text style={styles.chipText}>{r === 1 ? 'Normal' : `${r}x`}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.section}>Subtitles</Text>
        <View style={styles.chips}>
          <TouchableOpacity
            onPress={() => onChangeSubtitle('off')}
            style={[styles.chip, activeSubtitleId === 'off' && styles.chipActive]}
          >
            <Text style={styles.chipText}>Off</Text>
          </TouchableOpacity>
          {subtitleOptions.map((o) => (
            <TouchableOpacity
              key={o.id}
              onPress={() => onChangeSubtitle(o.id)}
              style={[styles.chip, activeSubtitleId === o.id && styles.chipActive]}
            >
              <Text style={styles.chipText} numberOfLines={1}>
                {o.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        {subtitleOptions.length === 0 ? (
          <Text style={styles.hint}>No subtitles available for this stream.</Text>
        ) : null}

        {showQuality ? (
          <>
            <Text style={styles.section}>Quality</Text>
            <View style={styles.chips}>
              {qualityOptions!.map((q) => (
                <TouchableOpacity
                  key={q.id}
                  onPress={() => onChangeQuality!(q.id)}
                  style={[styles.chip, activeQualityId === q.id && styles.chipActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: activeQualityId === q.id }}
                >
                  <Text style={styles.chipText}>{q.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        ) : null}

        {onChangeAudio ? (
          <>
            <Text style={styles.section}>Audio</Text>
            <View style={styles.chips}>
              {AUDIO_OPTIONS.map((a) => (
                <TouchableOpacity
                  key={a.id}
                  onPress={() => {
                    if (a.id !== audioPreference) onChangeAudio(a.id);
                  }}
                  style={[styles.chip, audioPreference === a.id && styles.chipActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: audioPreference === a.id }}
                >
                  <Text style={styles.chipText}>{a.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.hint}>Saved for this show and reloads the episode.</Text>
          </>
        ) : null}

        {onChangeAutoSkip ? (
          <>
            <Text style={styles.section}>Auto-skip intro</Text>
            <View style={styles.chips}>
              {([
                [true, 'On'],
                [false, 'Off'],
              ] as const).map(([v, label]) => (
                <TouchableOpacity
                  key={label}
                  onPress={() => {
                    if (v !== !!autoSkipIntro) onChangeAutoSkip(v);
                  }}
                  style={[styles.chip, !!autoSkipIntro === v && styles.chipActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: !!autoSkipIntro === v }}
                  accessibilityLabel={`Auto-skip intro ${label}`}
                >
                  <Text style={styles.chipText}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        ) : null}

        {onResetShowPrefs ? (
          <>
            <Text style={styles.hint}>Speed, subtitles, quality and audio you pick here are remembered for this show.</Text>
            <TouchableOpacity
              onPress={onResetShowPrefs}
              style={[styles.sourceRow, { marginTop: 10 }]}
              accessibilityRole="button"
            >
              <Text style={styles.chipText}>Reset playback preferences for this show</Text>
            </TouchableOpacity>
          </>
        ) : null}

        {onOpenSources ? (
          <>
            <Text style={styles.section}>Source</Text>
            <TouchableOpacity
              onPress={() => {
                onClose();
                onOpenSources();
              }}
              style={styles.sourceRow}
              accessibilityRole="button"
            >
              <Text style={styles.chipText}>Change source / server</Text>
            </TouchableOpacity>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

export function PlayerSettingsSheet(props: PlayerSettingsSheetProps) {
  if (!props.visible) return null;
  if (props.fullscreen) {
    return (
      <View style={styles.fsBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={props.onClose} />
        <View style={styles.fsPanel}>
          <Content {...props} />
        </View>
      </View>
    );
  }
  return (
    <Modal transparent animationType="slide" visible onRequestClose={props.onClose}>
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={props.onClose} />
        <View style={styles.sheet}>
          <Content {...props} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    maxHeight: '75%',
    backgroundColor: '#18181b',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingBottom: 24,
  },
  fsBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'flex-end',
    zIndex: 40,
  },
  fsPanel: { width: 340, maxWidth: '60%', height: '100%', backgroundColor: '#18181b' },
  card: { flexShrink: 1, padding: 16 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  title: { color: '#fff', fontSize: 16, fontWeight: '700' },
  done: { color: '#6ea8a8', fontSize: 14, fontWeight: '600' },
  section: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: 14,
    marginBottom: 8,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.1)',
    maxWidth: 220,
  },
  chipActive: { backgroundColor: 'rgba(74,124,124,0.75)' },
  chipText: { color: '#f4f4f5', fontSize: 13, fontWeight: '600' },
  hint: { color: 'rgba(255,255,255,0.5)', fontSize: 12, marginTop: 6 },
  sourceRow: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
});
