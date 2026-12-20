import React from 'react';
import { View, Text } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

const CIRCLE_SIZE = 140;
const STROKE_WIDTH = 10;

/** Ring gauge with the cache hit rate in the middle. */
export function HitRateGauge({ rate, color }: { rate: number; color: string }) {
  const normalized = Math.min(1, Math.max(0, rate));
  const circumference = 2 * Math.PI * ((CIRCLE_SIZE - STROKE_WIDTH) / 2);
  const strokeDashoffset = circumference * (1 - normalized);

  return (
    <View style={{ width: CIRCLE_SIZE, height: CIRCLE_SIZE, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={CIRCLE_SIZE} height={CIRCLE_SIZE} style={{ position: 'absolute' }}>
        <Circle
          cx={CIRCLE_SIZE / 2}
          cy={CIRCLE_SIZE / 2}
          r={(CIRCLE_SIZE - STROKE_WIDTH) / 2}
          stroke="rgba(74, 124, 124, 0.2)"
          strokeWidth={STROKE_WIDTH}
          fill="none"
        />
        <Circle
          cx={CIRCLE_SIZE / 2}
          cy={CIRCLE_SIZE / 2}
          r={(CIRCLE_SIZE - STROKE_WIDTH) / 2}
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          fill="none"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          transform={`rotate(-90 ${CIRCLE_SIZE / 2} ${CIRCLE_SIZE / 2})`}
        />
      </Svg>
      <Text style={{ fontSize: 32, fontWeight: '700', color }}>{(rate * 100).toFixed(0)}%</Text>
      <Text style={{ fontSize: 12, fontWeight: '500', color, opacity: 0.8, marginTop: 2 }}>hit rate</Text>
    </View>
  );
}
