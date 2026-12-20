import React, { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import { FontAwesomeIcon } from "@fortawesome/react-native-fontawesome";
import { faChromecast } from "@fortawesome/free-brands-svg-icons";
import { faStop } from "@fortawesome/free-solid-svg-icons";
import * as Haptics from "expo-haptics";
import { PlayerCenterControls } from "./PlayerCenterControls";
import { PlayerBottomControls } from "./PlayerBottomControls";
import { PlayerOverlayGradients } from "./PlayerOverlayGradients";
import { scrubberXToTime, SEEK_STEP_SECONDS } from "./playerLogic";

interface CastOverlayProps {
  deviceName: string | null;
  posterUri?: string | null;
  isPlaying: boolean;
  isBuffering: boolean;
  position: number;
  duration: number;
  compact: boolean;
  topBar?: React.ReactNode;
  onPlay: () => void;
  onPause: () => void;
  onSeekTo: (seconds: number) => void;
  onStop: () => void;
}

/** Replaces the local controls while a Cast session plays this episode on the TV. */
export function CastOverlay({
  deviceName,
  posterUri,
  isPlaying,
  isBuffering,
  position,
  duration,
  compact,
  topBar,
  onPlay,
  onPause,
  onSeekTo,
  onStop,
}: CastOverlayProps) {
  const [scrubberWidth, setScrubberWidth] = useState(0);
  const [preview, setPreview] = useState<number | null>(null);

  const tap = () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

  return (
    <View style={[StyleSheet.absoluteFill, styles.root]}>
      {posterUri ? (
        <Image
          cachePolicy="memory-disk"
          source={{ uri: posterUri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
        />
      ) : null}
      <View style={styles.scrim} />
      <PlayerOverlayGradients />
      <View style={styles.content} pointerEvents="box-none">
        {topBar ?? <View />}
        <View style={styles.center} pointerEvents="box-none">
          <View style={styles.label} accessibilityLiveRegion="polite">
            <FontAwesomeIcon icon={faChromecast} size={14} color="#6ea8a8" />
            <Text style={styles.labelText} numberOfLines={1}>
              {deviceName ? `Casting to ${deviceName}` : "Casting…"}
            </Text>
            {isBuffering ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : null}
            <TouchableOpacity
              onPress={() => {
                tap();
                onStop();
              }}
              style={styles.stop}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Stop casting and continue on this phone"
            >
              <FontAwesomeIcon icon={faStop} size={11} color="#fff" />
              <Text style={styles.stopText}>Stop</Text>
            </TouchableOpacity>
          </View>
          <PlayerCenterControls
            compact={compact}
            isPlaying={isPlaying}
            onPlayPause={() => {
              tap();
              if (isPlaying) onPause();
              else onPlay();
            }}
            onSkipBack={() => {
              tap();
              onSeekTo(position - SEEK_STEP_SECONDS);
            }}
            onSkipForward={() => {
              tap();
              onSeekTo(position + SEEK_STEP_SECONDS);
            }}
          />
        </View>
        <PlayerBottomControls
          currentTime={preview ?? position}
          duration={duration}
          scrubberWidth={scrubberWidth}
          onScrubberLayout={setScrubberWidth}
          onSeek={(x) => {
            if (scrubberWidth <= 0 || duration <= 0) return;
            onSeekTo(scrubberXToTime(x, scrubberWidth, duration));
          }}
          onScrubPreview={(x) => {
            if (x == null) {
              setPreview(null);
              return;
            }
            setPreview(scrubberXToTime(x, scrubberWidth, duration));
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { zIndex: 20, backgroundColor: "#000" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.55)" },
  content: { flex: 1, justifyContent: "space-between" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 6 },
  label: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 4,
    borderRadius: 16,
    backgroundColor: "rgba(0,0,0,0.5)",
    maxWidth: "92%",
  },
  labelText: { color: "#fff", fontSize: 13, fontWeight: "600", flexShrink: 1 },
  stop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  stopText: { color: "#fff", fontSize: 12, fontWeight: "600" },
});
