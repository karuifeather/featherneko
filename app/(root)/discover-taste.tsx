import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '@/state/store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useTasteSummary } from '@/hooks/useTasteSummary';
import { GenrePicker } from '@/components/discover/genre-picker';
import { resetTaste, setSeedGenres } from '@/state/tasteSlice';
import { ACCENT, SEMANTIC } from '@/constants/colors';
import { RADIUS, SPACING } from '@/constants/designTokens';
import type { TasteRow } from '@/discover/tasteSummary';

function sourceLabel(r: TasteRow): string {
  const parts: string[] = [];
  if (r.fromPicks) parts.push('your pick');
  if (Math.abs(r.fromActions) >= 0.05) parts.push(r.fromActions > 0 ? 'Discover likes' : 'Discover passes');
  if (Math.abs(r.fromLibrary) >= 0.05) parts.push(r.fromLibrary > 0 ? 'your library' : 'dropped shows');
  return parts.join(' · ');
}

/** "Your taste": the profile Discover ranks with, explained. */
export default function DiscoverTasteScreen() {
  const router = useRouter();
  const dispatch = useDispatch();
  const insets = useSafeAreaInsets();
  const { hex } = useThemeColors();
  const s = useTasteSummary();
  const [editing, setEditing] = useState(false);
  // Raw picks (incl. a mature pick hidden from view) so editing never silently drops one.
  const rawSeeds = useSelector((st: RootState) => st.taste.seedGenres);

  useFocusEffect(
    useCallback(() => {
      if (!editing) return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setEditing(false);
        return true;
      });
      return () => sub.remove();
    }, [editing])
  );

  const warm = Math.round(s.strength * 100);
  const empty =
    s.likedGenres.length + s.dislikedGenres.length + s.likedTags.length + s.dislikedTags.length === 0;

  const Bars = ({ rows, negative }: { rows: TasteRow[]; negative?: boolean }) => (
    <View style={{ gap: 12 }}>
      {rows.map((r) => (
        <View key={r.name} accessible accessibilityLabel={`${r.name}, ${Math.round(Math.abs(r.weight) * 100)} percent`}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Text style={{ color: hex.text, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
              {r.name}
            </Text>
            <Text style={{ color: hex.textTertiary, fontSize: 12, marginLeft: 8 }} numberOfLines={1}>
              {sourceLabel(r)}
            </Text>
          </View>
          <View style={[styles.track, { backgroundColor: hex.elevated }]}>
            <View
              style={[
                styles.fill,
                {
                  width: `${Math.max(4, Math.min(100, Math.abs(r.weight) * 100))}%`,
                  backgroundColor: negative ? SEMANTIC.destructive : ACCENT.primary,
                },
              ]}
            />
          </View>
        </View>
      ))}
    </View>
  );

  const Section = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
    <View style={[styles.card, { backgroundColor: hex.surface, borderColor: hex.border }]}>
      <Text style={{ color: hex.text, fontSize: 16, fontWeight: '700' }}>{title}</Text>
      {hint ? <Text style={{ color: hex.textSecondary, fontSize: 13, marginTop: 4, lineHeight: 18 }}>{hint}</Text> : null}
      <View style={{ marginTop: 14 }}>{children}</View>
    </View>
  );

  const c = s.counts;
  const signals = [
    c.likes ? `${c.likes} like${c.likes === 1 ? '' : 's'}` : null,
    c.watchlisted ? `${c.watchlisted} added to watchlist` : null,
    c.watched ? `${c.watched} watched` : null,
    c.nopes ? `${c.nopes} not interested` : null,
    c.library ? `${c.library} title${c.library === 1 ? '' : 's'} from your library` : null,
  ].filter(Boolean);

  return (
    <View style={{ flex: 1, backgroundColor: hex.bg }}>
      <View
        style={{
          paddingTop: insets.top + 8,
          paddingBottom: 12,
          paddingHorizontal: SPACING.base,
          flexDirection: 'row',
          alignItems: 'center',
          borderBottomWidth: 1,
          borderBottomColor: hex.border,
          backgroundColor: hex.surface,
        }}
      >
        <TouchableOpacity onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back" style={{ padding: 8, marginRight: 8 }}>
          <FontAwesomeIcon icon={faChevronLeft} size={18} color={hex.text} />
        </TouchableOpacity>
        <Text style={{ color: hex.text, fontSize: 20, fontWeight: '700' }}>Your taste</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: SPACING.base, paddingBottom: insets.bottom + 120, gap: SPACING.md }}>
        <View style={[styles.card, { backgroundColor: hex.surface, borderColor: hex.border }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Text style={{ color: hex.text, fontSize: 16, fontWeight: '700' }}>How well Discover knows you</Text>
            <Text style={{ color: ACCENT.primary, fontWeight: '700' }}>{warm}%</Text>
          </View>
          <View style={[styles.track, { backgroundColor: hex.elevated, marginTop: 10 }]}>
            <View style={[styles.fill, { width: `${Math.max(2, warm)}%`, backgroundColor: ACCENT.primary }]} />
          </View>
          <Text style={{ color: hex.textSecondary, fontSize: 13, marginTop: 10, lineHeight: 18 }}>
            {signals.length
              ? `Built from ${signals.join(', ')}.`
              : 'Nothing learned yet. Like, pass on, or save shows in Discover and it adapts.'}
            {!s.loaded ? ' Reading your library…' : ''}
          </Text>
          {!s.mature ? (
            <Text style={{ color: hex.textTertiary, fontSize: 12, marginTop: 6 }}>
              Mature content is off, so Ecchi is left out of the feed and of this view.
            </Text>
          ) : null}
        </View>

        <Section title="Your genre picks" hint="Each pick gets a fixed boost on top of what Discover learns.">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {s.seedGenres.length ? (
              s.seedGenres.map((g) => (
                <View key={g} style={[styles.chip, { borderColor: ACCENT.primary }]}>
                  <Text style={{ color: hex.text, fontWeight: '600' }}>{g}</Text>
                </View>
              ))
            ) : (
              <Text style={{ color: hex.textSecondary }}>No picks yet.</Text>
            )}
          </View>
          <TouchableOpacity
            onPress={() => setEditing(true)}
            accessibilityRole="button"
            style={[styles.button, { backgroundColor: ACCENT.primary, marginTop: 14 }]}
          >
            <Text style={{ color: '#fff', fontWeight: '700' }}>Edit picks</Text>
          </TouchableOpacity>
        </Section>

        {!s.loaded && empty ? (
          <ActivityIndicator color={ACCENT.primary} style={{ marginVertical: 24 }} />
        ) : null}

        {s.likedGenres.length ? (
          <Section title="Genres you lean toward" hint="Bars are relative to your strongest signal.">
            <Bars rows={s.likedGenres} />
          </Section>
        ) : null}
        {s.likedTags.length ? (
          <Section title="Themes you lean toward">
            <Bars rows={s.likedTags} />
          </Section>
        ) : null}
        {s.dislikedGenres.length || s.dislikedTags.length ? (
          <Section title="Shown less" hint="From passes, fast skips and shows you dropped early.">
            <Bars rows={[...s.dislikedGenres, ...s.dislikedTags]} negative />
          </Section>
        ) : null}

        <TouchableOpacity
          accessibilityRole="button"
          onPress={() =>
            Alert.alert('Reset Discover taste?', 'Genre picks, likes and not-interested choices will be cleared. Your watchlist and history are kept.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Reset', style: 'destructive', onPress: () => dispatch(resetTaste()) },
            ])
          }
          style={[styles.button, { borderWidth: 1, borderColor: SEMANTIC.destructive, marginTop: SPACING.sm }]}
        >
          <Text style={{ color: SEMANTIC.destructive, fontWeight: '700' }}>Reset Discover taste</Text>
        </TouchableOpacity>
      </ScrollView>

      {editing ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: hex.bg }]}>
          <GenrePicker
            mature={s.mature}
            initial={rawSeeds}
            topInset={insets.top}
            bottomInset={insets.bottom}
            onCancel={() => setEditing(false)}
            onDone={(g) => {
              dispatch(setSeedGenres(g));
              setEditing(false);
            }}
            onSkip={() => setEditing(false)}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: RADIUS.card, borderWidth: 1, padding: SPACING.base },
  track: { height: 8, borderRadius: 4, overflow: 'hidden', marginTop: 6 },
  fill: { height: 8, borderRadius: 4 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: RADIUS.pill, borderWidth: 1 },
  button: { paddingVertical: 12, borderRadius: RADIUS.pill, alignItems: 'center' },
});
