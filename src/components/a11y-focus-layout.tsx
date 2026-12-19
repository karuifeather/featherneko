import React, { useEffect, useState } from 'react';
import { View } from 'react-native';

interface FocusNavigation {
  isFocused: () => boolean;
  addListener: (type: 'focus' | 'blur', cb: () => void) => () => void;
}

/**
 * Navigator `screenLayout`: hides screens that are not focused (covered by a pushed screen or the
 * player route) from TalkBack / VoiceOver, so screen readers can't reach content underneath.
 * `freezeOnBlur` alone does not remove them from the accessibility tree.
 */
export function A11yFocusLayout({
  navigation,
  children,
}: {
  navigation: FocusNavigation;
  children: React.ReactElement;
}) {
  const [focused, setFocused] = useState(() => navigation.isFocused());
  useEffect(() => {
    setFocused(navigation.isFocused());
    const offFocus = navigation.addListener('focus', () => setFocused(true));
    const offBlur = navigation.addListener('blur', () => setFocused(false));
    return () => {
      offFocus();
      offBlur();
    };
  }, [navigation]);
  return (
    <View
      // Keep this a real native view at all times. Without it Fabric flattens the wrapper while the
      // screen is focused and has to create it (re-parenting the whole screen) on blur, the same
      // frame the screen freezes. That left a scrolled list's views orphaned on Android, and back
      // then crashed with "Unable to find parentView for tag" (characters list -> character -> back).
      collapsable={false}
      style={{ flex: 1 }}
      accessibilityElementsHidden={!focused}
      importantForAccessibility={focused ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </View>
  );
}
