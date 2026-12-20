/**
 * Opt-in crash reporting (Sentry). A complete no-op unless BOTH:
 * - a DSN was configured at build time (EXPO_PUBLIC_SENTRY_DSN), and
 * - the user turned on Settings > Privacy > Send crash reports (off by default).
 *
 * The Sentry SDK is only required inside initCrashReporting(), after both checks pass, so with
 * reporting off nothing native is touched. Every event and breadcrumb goes through ./scrub
 * (no PII, no tokens in URLs, nothing from the vault).
 *
 * Only JS errors are reported: beforeSend does not run for crashes the native SDKs capture on their
 * own (Java / NDK / app hangs), so native crash handling, ANR / hang tracking and sessions are off.
 */

import { scrubBreadcrumb, scrubEvent, type ScrubBreadcrumb, type ScrubEvent } from './scrub';

/** Static access so Expo inlines it at build time. Optional: empty means crash reporting is unavailable. */
export const SENTRY_DSN = (process.env.EXPO_PUBLIC_SENTRY_DSN ?? '').trim();

export function isCrashReportingAvailable(): boolean {
  return SENTRY_DSN.length > 0;
}

type SentryModule = typeof import('@sentry/react-native');

let sentry: SentryModule | null = null;
let optedIn = false;
let inVault = false;

/** Fed from the root layout: while true, no breadcrumbs are recorded and events carry no trail. */
export function setCrashReportingInVault(value: boolean): void {
  inVault = value;
}

/**
 * Apply the user's choice. Turning it on initializes Sentry (once per process); turning it off
 * stops sending immediately (events are dropped and the client is closed).
 */
export function setCrashReportingEnabled(enabled: boolean): void {
  optedIn = enabled && isCrashReportingAvailable();
  if (optedIn) {
    initCrashReporting();
  } else if (sentry) {
    const s = sentry;
    sentry = null;
    s.close().catch(() => {});
  }
}

function initCrashReporting(): void {
  if (sentry || !optedIn) return;
  try {
    const mod = require('@sentry/react-native') as SentryModule;
    mod.init({
      dsn: SENTRY_DSN,
      environment: __DEV__ ? 'development' : 'production',
      sendDefaultPii: false,
      attachScreenshot: false,
      attachViewHierarchy: false,
      enableAutoPerformanceTracing: false,
      enableCaptureFailedRequests: false,
      // Native-side reports would bypass the scrubber (and may carry an installation id).
      enableNativeCrashHandling: false,
      enableNdk: false,
      enableAppHangTracking: false,
      enableNdkAppHangTracking: false,
      enableAutoSessionTracking: false,
      maxBreadcrumbs: 50,
      beforeBreadcrumb: (breadcrumb) => {
        if (!optedIn) return null;
        return scrubBreadcrumb(breadcrumb as ScrubBreadcrumb, { inVault }) as typeof breadcrumb | null;
      },
      beforeSend: (event) => {
        if (!optedIn) return null;
        return scrubEvent(event as unknown as ScrubEvent, { inVault }) as unknown as typeof event;
      },
    });
    sentry = mod;
  } catch {
    sentry = null;
  }
}

/** Report an error caught by the app's error boundary (no-op when reporting is off). */
export function captureCrash(error: unknown, componentStack?: string | null): void {
  if (!sentry || !optedIn) return;
  try {
    sentry.captureException(error, componentStack && !inVault ? { extra: { componentStack } } : undefined);
  } catch {
    /* never let reporting crash the fallback UI */
  }
}
