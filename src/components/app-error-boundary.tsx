import React from 'react';
import { Platform, Text, TouchableOpacity, View } from 'react-native';
import { reloadAppAsync } from 'expo';
import { ACCENT, DARK_HEX } from '@/constants/colors';
import { captureCrash } from '@/crash';

interface State {
  error: Error | null;
}

/** Reload the JS bundle (works in release builds); fall back to remounting the tree. */
async function restartApp(fallback: () => void): Promise<void> {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    await reloadAppAsync('Restart after crash');
  } catch {
    fallback();
  }
}

/**
 * Root error boundary: a friendly fallback with Restart instead of a white screen. Sits outside the
 * redux Provider and theme, so it uses fixed dark colors and still renders when those threw.
 */
export class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    captureCrash(error, info.componentStack);
  }

  private reset = () => this.setState({ error: null });

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <View
        style={{ flex: 1, backgroundColor: DARK_HEX.bg, alignItems: 'center', justifyContent: 'center', padding: 32 }}
        accessibilityRole="alert"
      >
        <Text style={{ color: DARK_HEX.text, fontSize: 20, fontWeight: '700', textAlign: 'center' }}>
          Something went wrong
        </Text>
        <Text style={{ color: DARK_HEX.textSecondary, fontSize: 14, textAlign: 'center', marginTop: 8, lineHeight: 20 }}>
          FeatherNeko hit an unexpected error. Your watchlist and history are safe. Restart to continue.
        </Text>
        <TouchableOpacity
          onPress={() => void restartApp(this.reset)}
          style={{
            marginTop: 24,
            minHeight: 44,
            paddingHorizontal: 28,
            borderRadius: 22,
            backgroundColor: ACCENT.primary,
            alignItems: 'center',
            justifyContent: 'center',
          }}
          accessibilityRole="button"
          accessibilityLabel="Restart app"
        >
          <Text style={{ color: '#ffffff', fontWeight: '600', fontSize: 15 }}>Restart</Text>
        </TouchableOpacity>
      </View>
    );
  }
}
