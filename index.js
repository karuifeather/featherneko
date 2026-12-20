/**
 * Custom entry: set Android nav bar transparent before the app mounts.
 * Import order matters — this runs before expo-router/entry.
 */
import './navigation-bar-init';
// Defines the episode-alert background task at module scope so headless runs can find it.
import './src/background/episodeAlertsTask';
import 'expo-router/entry';
