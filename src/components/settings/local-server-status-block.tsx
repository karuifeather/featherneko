import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faRotateRight, faServer } from '@fortawesome/free-solid-svg-icons';

import { ACCENT, SEMANTIC } from '@/constants/colors';
import { RADIUS, TYPOGRAPHY } from '@/constants/designTokens';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useIsScreenActive } from '@/hooks/useIsScreenActive';
import {
  ensureLocalServerStarted,
  getLocalServerDiagnostics,
  getLocalServerInfo,
  isLocalServerAvailable,
  pingLocalServerHealth,
  type LocalServerDiagnostics,
  type LocalServerHealthResult,
  type LocalServerInfo,
  type LocalServerRequestLog,
} from '@/utils/localServer';

function formatUptime(ms: number): string {
  if (!ms || ms < 0) return '0s';
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatAgo(timestampMs: number, nowMs: number): string {
  if (!timestampMs) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 2) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return `${Math.floor(diffMin / 60)}h ago`;
}

export function LocalServerStatusBlock() {
  const { hex } = useThemeColors();
  const [info, setInfo] = useState<LocalServerInfo | null>(null);
  const [diagnostics, setDiagnostics] = useState<LocalServerDiagnostics>(() =>
    getLocalServerDiagnostics()
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pingStatus, setPingStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [pingResult, setPingResult] = useState<LocalServerHealthResult | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [showAllLogs, setShowAllLogs] = useState(false);

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const screenActive = useIsScreenActive();
  const supported = isLocalServerAvailable();

  const refreshStatus = useCallback(async () => {
    setDiagnostics(getLocalServerDiagnostics());
    if (!isLocalServerAvailable()) return;
    await ensureLocalServerStarted().catch(() => null);
    const snapshot = await getLocalServerInfo();
    setDiagnostics(getLocalServerDiagnostics());
    if (snapshot) {
      setInfo(snapshot);
    }
  }, []);

  useEffect(() => {
    refreshStatus();
    const pollTimer = setInterval(() => {
      refreshStatus();
    }, 1500);
    const clockTimer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(pollTimer);
      clearInterval(clockTimer);
    };
  }, [refreshStatus]);

  useEffect(() => {
    if (!info?.running || !screenActive) {
      pulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 0.35,
          duration: 900,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 900,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [info?.running, screenActive, pulseAnim]);

  const handleTestServer = async () => {
    setPingStatus('loading');
    const result = await pingLocalServerHealth(5000);
    setPingResult(result);
    setPingStatus(result.ok ? 'success' : 'error');
    const snapshot = await getLocalServerInfo();
    setDiagnostics(getLocalServerDiagnostics());
    if (snapshot) setInfo(snapshot);
  };

  const handleRestartServer = async () => {
    setRestarting(true);
    try {
      await ensureLocalServerStarted(true);
      await handleTestServer();
    } finally {
      setRestarting(false);
    }
  };

  const isRunning = Boolean(info?.running && info?.port);
  const liveUptimeMs = useMemo(() => {
    if (!isRunning) return 0;
    if (info?.startedAtMs && info.startedAtMs > 0) {
      return Math.max(0, nowMs - info.startedAtMs);
    }
    return info?.uptimeMs ?? 0;
  }, [info?.startedAtMs, info?.uptimeMs, isRunning, nowMs]);

  const recentRequests: LocalServerRequestLog[] = useMemo(() => {
    const raw = info?.recentRequests ?? pingResult?.payload?.recentRequests ?? [];
    const reversed = [...raw].reverse();
    return showAllLogs ? reversed : reversed.slice(0, 4);
  }, [info?.recentRequests, pingResult?.payload?.recentRequests, showAllLogs]);

  const totalRecentCount =
    (info?.recentRequests ?? pingResult?.payload?.recentRequests ?? []).length;
  const activeTorrents = info?.activeTorrents ?? pingResult?.payload?.activeTorrents ?? 0;
  const requestCount = info?.requestCount ?? pingResult?.payload?.requestCount ?? 0;
  const effectiveError = info?.lastError || diagnostics.lastError || null;

  return (
    <View style={{ padding: 16 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              backgroundColor: hex.elevated,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <FontAwesomeIcon
              icon={faServer}
              color={isRunning ? SEMANTIC.success : supported ? ACCENT.primary : SEMANTIC.warning}
              size={15}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '600', color: hex.text }}>
              In-Phone Server
            </Text>
            <Text style={{ fontSize: 12, color: hex.textTertiary, marginTop: 1 }}>
              {isRunning
                ? info?.origin
                : supported
                  ? 'Local loopback HTTP & P2P engine'
                  : 'Native Android module required'}
            </Text>
          </View>
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 999,
            backgroundColor: isRunning
              ? 'rgba(34, 197, 94, 0.14)'
              : supported
                ? 'rgba(245, 158, 11, 0.14)'
                : 'rgba(239, 68, 68, 0.14)',
            borderWidth: 1,
            borderColor: isRunning
              ? 'rgba(34, 197, 94, 0.35)'
              : supported
                ? 'rgba(245, 158, 11, 0.35)'
                : 'rgba(239, 68, 68, 0.35)',
          }}
          accessibilityLabel={`In-phone server status ${isRunning ? 'Live' : supported ? 'Offline' : 'Unavailable'}`}
        >
          <Animated.View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              opacity: isRunning ? pulseAnim : 1,
              backgroundColor: isRunning
                ? SEMANTIC.success
                : supported
                  ? SEMANTIC.warning
                  : SEMANTIC.destructive,
            }}
          />
          <Text
            style={{
              fontSize: 11,
              fontWeight: '700',
              color: isRunning
                ? SEMANTIC.success
                : supported
                  ? SEMANTIC.warning
                  : SEMANTIC.destructive,
            }}
          >
            {isRunning ? `LIVE :${info?.port}` : supported ? 'OFFLINE' : 'UNAVAILABLE'}
          </Text>
        </View>
      </View>

      {/* Live telemetry counters */}
      <View
        style={{
          marginTop: 12,
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <View
          style={{
            flex: 1,
            minWidth: 92,
            padding: 10,
            borderRadius: RADIUS.button,
            backgroundColor: hex.elevated,
            borderWidth: 1,
            borderColor: hex.border,
          }}
        >
          <Text style={{ fontSize: 10, color: hex.textTertiary, textTransform: 'uppercase' }}>
            Uptime
          </Text>
          <Text style={{ fontSize: 13, fontWeight: '700', color: hex.text, marginTop: 2 }}>
            {isRunning ? formatUptime(liveUptimeMs) : '—'}
          </Text>
        </View>

        <View
          style={{
            flex: 1,
            minWidth: 92,
            padding: 10,
            borderRadius: RADIUS.button,
            backgroundColor: hex.elevated,
            borderWidth: 1,
            borderColor: hex.border,
          }}
        >
          <Text style={{ fontSize: 10, color: hex.textTertiary, textTransform: 'uppercase' }}>
            Requests
          </Text>
          <Text style={{ fontSize: 13, fontWeight: '700', color: hex.text, marginTop: 2 }}>
            {requestCount}
          </Text>
        </View>

        <View
          style={{
            flex: 1,
            minWidth: 92,
            padding: 10,
            borderRadius: RADIUS.button,
            backgroundColor: hex.elevated,
            borderWidth: 1,
            borderColor: hex.border,
          }}
        >
          <Text style={{ fontSize: 10, color: hex.textTertiary, textTransform: 'uppercase' }}>
            Torrents
          </Text>
          <Text style={{ fontSize: 13, fontWeight: '700', color: hex.text, marginTop: 2 }}>
            {activeTorrents > 0 ? `${activeTorrents} active` : isRunning ? 'Ready' : '—'}
          </Text>
        </View>
      </View>

      {/* Action buttons */}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
        <TouchableOpacity
          onPress={handleTestServer}
          disabled={pingStatus === 'loading' || restarting}
          style={{
            flex: 1,
            paddingVertical: 10,
            paddingHorizontal: 12,
            borderRadius: RADIUS.button,
            backgroundColor: ACCENT.primary,
            alignItems: 'center',
            justifyContent: 'center',
          }}
          accessibilityLabel="Test background server"
          accessibilityRole="button"
        >
          {pingStatus === 'loading' ? (
            <ActivityIndicator size="small" color={ACCENT.primaryForeground} />
          ) : (
            <Text style={{ fontSize: 13, fontWeight: '600', color: ACCENT.primaryForeground }}>
              Test Background Server
            </Text>
          )}
        </TouchableOpacity>

        {supported ? (
          <TouchableOpacity
            onPress={handleRestartServer}
            disabled={restarting || pingStatus === 'loading'}
            style={{
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: RADIUS.button,
              backgroundColor: hex.elevated,
              borderWidth: 1,
              borderColor: hex.border,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
            accessibilityLabel="Restart background server"
            accessibilityRole="button"
          >
            {restarting ? (
              <ActivityIndicator size="small" color={hex.textSecondary} />
            ) : (
              <>
                <FontAwesomeIcon icon={faRotateRight} color={hex.textSecondary} size={12} />
                <Text style={{ fontSize: 13, fontWeight: '600', color: hex.textSecondary }}>
                  Restart
                </Text>
              </>
            )}
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Ping / Health Test Feedback */}
      {pingResult ? (
        <View
          style={{
            marginTop: 10,
            padding: 10,
            borderRadius: RADIUS.button,
            backgroundColor: hex.elevated,
            borderWidth: 1,
            borderColor: pingResult.ok ? 'rgba(34, 197, 94, 0.35)' : 'rgba(239, 68, 68, 0.35)',
          }}
        >
          <Text
            style={{
              fontSize: TYPOGRAPHY.caption.fontSize,
              fontWeight: '600',
              color: pingResult.ok ? SEMANTIC.success : SEMANTIC.destructive,
            }}
          >
            {pingResult.ok
              ? `Live & reachable · ${pingResult.origin}/health (${pingResult.latencyMs}ms)`
              : pingResult.error || 'Background server health check failed.'}
          </Text>
        </View>
      ) : null}

      {/* Native / Startup Diagnostics when unavailable or errored */}
      {!diagnostics.available || effectiveError ? (
        <View
          style={{
            marginTop: 10,
            padding: 10,
            borderRadius: RADIUS.button,
            backgroundColor: hex.elevated,
            borderWidth: 1,
            borderColor: hex.border,
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: '600', color: SEMANTIC.warning }}>
            Server Diagnostics
          </Text>
          <Text style={{ fontSize: 11, color: hex.textTertiary, marginTop: 3, lineHeight: 16 }}>
            {`Platform: ${diagnostics.platform} · NativeModule: ${
              diagnostics.modulePresent
                ? diagnostics.startMethodPresent
                  ? 'Registered'
                  : 'Missing startServer()'
                : 'Not found'
            }`}
          </Text>
          {effectiveError ? (
            <Text style={{ fontSize: 11, color: SEMANTIC.destructive, marginTop: 3 }}>
              {`Last error: ${effectiveError}`}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Live Request Log */}
      <View style={{ marginTop: 12 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 6,
          }}
        >
          <Text
            style={{
              fontSize: 11,
              fontWeight: '600',
              color: hex.textTertiary,
              textTransform: 'uppercase',
            }}
          >
            Live Server Activity
          </Text>
          {totalRecentCount > 4 ? (
            <TouchableOpacity onPress={() => setShowAllLogs((v) => !v)}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: ACCENT.primary }}>
                {showAllLogs ? 'Show fewer' : `Show all (${totalRecentCount})`}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {recentRequests.length === 0 ? (
          <View
            style={{
              padding: 10,
              borderRadius: RADIUS.button,
              backgroundColor: hex.elevated,
              borderWidth: 1,
              borderColor: hex.border,
            }}
          >
            <Text style={{ fontSize: 11, color: hex.textTertiary }}>
              No requests handled yet. Tap Test Background Server above to verify live loopback traffic.
            </Text>
          </View>
        ) : (
          <View
            style={{
              borderRadius: RADIUS.button,
              backgroundColor: hex.elevated,
              borderWidth: 1,
              borderColor: hex.border,
              overflow: 'hidden',
            }}
          >
            {recentRequests.map((entry, idx) => {
              const okStatus = entry.status >= 200 && entry.status < 400;
              return (
                <View
                  key={`${entry.timestampMs}-${idx}-${entry.path}`}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    borderTopWidth: idx === 0 ? 0 : 1,
                    borderTopColor: hex.border,
                  }}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        flex: 1,
                        fontSize: 11,
                        fontWeight: '600',
                        color: hex.textSecondary,
                      }}
                    >
                      {`${entry.method} ${entry.path}`}
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: okStatus ? SEMANTIC.success : SEMANTIC.destructive,
                      }}
                    >
                      {`${entry.status || 'ERR'} · ${entry.durationMs}ms · ${formatAgo(
                        entry.timestampMs,
                        nowMs
                      )}`}
                    </Text>
                  </View>
                  {entry.note ? (
                    <Text
                      numberOfLines={2}
                      style={{
                        fontSize: 10,
                        color: SEMANTIC.warning,
                        marginTop: 2,
                      }}
                    >
                      {entry.note}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
}
