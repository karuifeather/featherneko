import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faMoon, faSun, faMobile } from '@fortawesome/free-solid-svg-icons';
import { RootState } from '@/state/store';
import { setTheme, setTitleLanguage, type ThemeMode } from '@/state/settingsSlice';
import { useTitleLanguage } from '@/hooks/useDisplayTitle';
import { useThemeColors } from '@/hooks/useThemeColors';
import { ACCENT } from '@/constants/colors';
import { TYPOGRAPHY, RADIUS } from '@/constants/designTokens';

const TITLE_LANGUAGE_OPTIONS = [['english', 'English'], ['romaji', 'Romaji (Japanese)']] as const;
const THEME_OPTIONS: ThemeMode[] = ['dark', 'light', 'system'];

/** Settings → Appearance: title language and theme. */
export function AppearanceSettingsBlock() {
  const dispatch = useDispatch();
  const theme = useSelector((state: RootState) => state.settings?.theme ?? 'dark');
  const titleLanguage = useTitleLanguage();
  const { hex } = useThemeColors();

  return (
    <View style={{ backgroundColor: hex.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
      <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
        <Text style={{ fontSize: TYPOGRAPHY.cardTitle.fontSize, fontWeight: '600', color: hex.text }}>Title language</Text>
        <Text style={{ fontSize: 12, color: hex.textSecondary, marginTop: 2 }}>
          How anime titles are shown everywhere. Falls back to the other language when missing.
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          {TITLE_LANGUAGE_OPTIONS.map(([id, label]) => {
            const active = titleLanguage === id;
            return (
              <TouchableOpacity
                key={id}
                onPress={() => dispatch(setTitleLanguage(id))}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`Title language: ${label}`}
                style={{
                  flex: 1,
                  paddingVertical: 10,
                  borderRadius: RADIUS.button,
                  alignItems: 'center',
                  backgroundColor: active ? ACCENT.primary : hex.elevated,
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '600', color: active ? ACCENT.primaryForeground : hex.textSecondary }}>
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      <View className="flex-row gap-2" style={{ padding: 16 }}>
        {THEME_OPTIONS.map((t) => (
          <TouchableOpacity
            key={t}
            onPress={() => dispatch(setTheme(t))}
            style={{
              flex: 1,
              paddingVertical: 12,
              borderRadius: RADIUS.button,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: theme === t ? ACCENT.primary : hex.elevated,
            }}
            accessibilityLabel={`Theme: ${t}`}
            accessibilityRole="button"
          >
            {t === 'dark' && <FontAwesomeIcon icon={faMoon} color={theme === t ? ACCENT.primaryForeground : hex.textTertiary} size={16} />}
            {t === 'light' && <FontAwesomeIcon icon={faSun} color={theme === t ? ACCENT.primaryForeground : hex.textTertiary} size={16} />}
            {t === 'system' && <FontAwesomeIcon icon={faMobile} color={theme === t ? ACCENT.primaryForeground : hex.textTertiary} size={16} />}
            <Text
              style={{
                marginLeft: 8,
                fontSize: 14,
                fontWeight: '600',
                color: theme === t ? ACCENT.primaryForeground : hex.textSecondary,
              }}
            >
              {t.charAt(0).toUpperCase() + t.slice(1)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}
