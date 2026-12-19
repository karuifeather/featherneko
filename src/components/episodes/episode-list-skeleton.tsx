import React from 'react';
import { View } from 'react-native';
import { Skeleton } from '@/components/ui/skeleton';
import { SPACING } from '@/constants/designTokens';

/** Skeleton matching the compact horizontal episode row (120x68 thumb + text). */
export function EpisodeListSkeleton() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: SPACING.sm, padding: 6 }}>
      <Skeleton width={120} height={68} borderRadius={6} />
      <View style={{ flex: 1, marginLeft: 10 }}>
        <Skeleton width="85%" height={14} borderRadius={4} />
        <Skeleton width="45%" height={11} borderRadius={4} style={{ marginTop: 8 }} />
      </View>
    </View>
  );
}
