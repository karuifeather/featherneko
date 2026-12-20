import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faSync, faClock, faCopy, faTrashAlt } from '@fortawesome/free-solid-svg-icons';
import { useThemeColors } from '@/hooks/useThemeColors';
import { SEMANTIC } from '@/constants/colors';
import { RADIUS, SPACING } from '@/constants/designTokens';

export interface CacheInsightsActionsProps {
  onRefresh: () => void;
  onStartBaseline: () => void;
  onCopy: () => void;
  onReset: () => void;
}

/** Refresh / Baseline / Copy / Reset buttons at the bottom of Cache Insights. */
export function CacheInsightsActions({ onRefresh, onStartBaseline, onCopy, onReset }: CacheInsightsActionsProps) {
  const { hex } = useThemeColors();
  const buttonStyle = {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 8,
    paddingVertical: 12,
    backgroundColor: hex.elevated,
    borderRadius: RADIUS.button,
    borderWidth: 1,
    borderColor: hex.border,
  };
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: SPACING.sm,
        marginTop: SPACING.sm,
      }}
    >
      <TouchableOpacity onPress={onRefresh} style={buttonStyle}>
        <FontAwesomeIcon icon={faSync} size={14} color={hex.textSecondary} />
        <Text style={{ fontSize: 14, fontWeight: '600', color: hex.text }}>Refresh</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={onStartBaseline} accessibilityLabel="Start baseline" style={buttonStyle}>
        <FontAwesomeIcon icon={faClock} size={14} color={hex.textSecondary} />
        <Text style={{ fontSize: 14, fontWeight: '600', color: hex.text }}>Baseline</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={onCopy} style={buttonStyle}>
        <FontAwesomeIcon icon={faCopy} size={14} color={hex.textSecondary} />
        <Text style={{ fontSize: 14, fontWeight: '600', color: hex.text }}>Copy</Text>
      </TouchableOpacity>
      <TouchableOpacity
        onPress={onReset}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingVertical: 12,
          paddingHorizontal: 16,
          backgroundColor: 'rgba(239, 68, 68, 0.12)',
          borderRadius: RADIUS.button,
          borderWidth: 1,
          borderColor: 'rgba(239, 68, 68, 0.3)',
        }}
      >
        <FontAwesomeIcon icon={faTrashAlt} size={14} color={SEMANTIC.destructive} />
        <Text style={{ fontSize: 14, fontWeight: '600', color: SEMANTIC.destructive }}>Reset</Text>
      </TouchableOpacity>
    </View>
  );
}
