import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faBookmark, faCheck, faHeart, faXmark, type IconDefinition } from '@fortawesome/free-solid-svg-icons';
import * as Haptics from 'expo-haptics';
import { ACCENT } from '@/constants/colors';

export type RailAction = 'watchlist' | 'like' | 'watched' | 'nope';

interface Props {
  liked: boolean;
  inWatchlist: boolean;
  onAction: (a: RailAction) => void;
}

function RailButton({
  icon,
  label,
  active,
  activeColor,
  onPress,
  a11yLabel,
}: {
  icon: IconDefinition;
  label: string;
  active?: boolean;
  activeColor?: string;
  onPress: () => void;
  a11yLabel: string;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      accessibilityState={{ selected: !!active }}
      style={{ alignItems: 'center', minWidth: 52, minHeight: 52, marginBottom: 14 }}
    >
      <View
        style={{
          width: 48,
          height: 48,
          borderRadius: 24,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'rgba(10,10,11,0.58)',
          borderWidth: 1,
          borderColor: active ? activeColor ?? ACCENT.primary : 'rgba(255,255,255,0.28)',
        }}
      >
        <FontAwesomeIcon icon={icon} size={20} color={active ? activeColor ?? ACCENT.primary : '#f4f4f5'} />
      </View>
      <Text style={{ color: '#f4f4f5', fontSize: 11, marginTop: 4, fontWeight: '600' }}>{label}</Text>
    </TouchableOpacity>
  );
}

/** Right-hand action rail. Watchlist and Like toggle in place; Watched / Not interested advance. */
export function ActionRail({ liked, inWatchlist, onAction }: Props) {
  const press = (a: RailAction) => () => {
    Haptics.impactAsync(
      a === 'like' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light
    );
    onAction(a);
  };
  return (
    <View style={{ alignItems: 'center' }}>
      <RailButton icon={faHeart} label="Like" active={liked} activeColor="#f43f5e" onPress={press('like')} a11yLabel="Like" />
      <RailButton
        icon={faBookmark}
        label={inWatchlist ? 'Saved' : 'Watchlist'}
        active={inWatchlist}
        onPress={press('watchlist')}
        a11yLabel={inWatchlist ? 'Remove from watchlist' : 'Add to watchlist'}
      />
      <RailButton icon={faCheck} label="Watched" onPress={press('watched')} a11yLabel="Already watched" />
      <RailButton icon={faXmark} label="Not for me" onPress={press('nope')} a11yLabel="Not interested" />
    </View>
  );
}
