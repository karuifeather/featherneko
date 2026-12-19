import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';

// Web: hand the redirect URL back to the opener window that started the auth session.
WebBrowser.maybeCompleteAuthSession();

/**
 * OAuth redirect target (featherneko://oauth/anilist, featherneko://oauth/mal). The auth session
 * already captured the URL; this route only exists so the deep link does not hit "unmatched route".
 */
export default function OAuthCallback() {
  const router = useRouter();
  useEffect(() => {
    const t = setTimeout(() => {
      if (router.canGoBack()) router.back();
      else router.replace('/(root)/accounts-sync');
    }, 0);
    return () => clearTimeout(t);
  }, [router]);
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#111827',
      }}
    >
      <ActivityIndicator />
    </View>
  );
}
