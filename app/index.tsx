import { useSelector } from 'react-redux';
import { Redirect } from 'expo-router';
import { RootState } from '@/state/store';
import './style.css';

export default function HomeScreen(): React.JSX.Element {
  const hasSeenOnboarding = useSelector(
    (state: RootState) => state.user?.hasSeenOnboarding === true
  );

  if (hasSeenOnboarding) {
    return <Redirect href={'/(root)/(tabs)/home'} />;
  }

  return <Redirect href="/onboarding" />;
}
