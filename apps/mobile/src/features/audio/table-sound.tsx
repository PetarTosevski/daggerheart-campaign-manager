import { useQuery } from "convex/react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { api, type Id } from "../../convex";
import { colors } from "../../theme/colors";
import { type } from "../../theme/fonts";
import { hit, space } from "../../theme/spacing";
import { QueryBoundary } from "../../ui/query-boundary";
import { DEFAULT_LISTENING, setListening, stepVolume, useListening } from "./listening";
import { playingLabel } from "./mix";
import { useTablePlayer } from "./use-table-player";

/**
 * The table's music, layers and one-shot sounds on this phone (plan audio-player-v2 AV3). Mounted once in the campaign
 * layout, so the sound survives moving between screens. While something plays it shows one row above the tab bar: what
 * plays, mute, and this phone's volume. The GM's controls are on the website.
 */
export function TableSound({ campaignId }: { campaignId: Id<"campaigns"> }) {
  return (
    <QueryBoundary fallback={(retry) => <SoundFailed onRetry={retry} />}>
      <Sound campaignId={campaignId} />
    </QueryBoundary>
  );
}

function Sound({ campaignId }: { campaignId: Id<"campaigns"> }) {
  const now = useQuery(api.audio.nowPlaying, { campaignId });
  const stored = useListening();
  const failed = useTablePlayer(now, stored);
  const label = now === undefined ? null : playingLabel(now, failed);
  if (label === null) return null;
  const { volume, muted } = stored ?? DEFAULT_LISTENING;
  const percent = `${Math.round(volume * 100)}%`;
  return (
    <View accessibilityLabel="Table music" style={styles.bar} testID="table-sound">
      <Text accessibilityLabel={`Playing: ${label}`} numberOfLines={1} style={styles.name}>
        {label}
      </Text>
      <SoundButton label={muted ? "Unmute music" : "Mute music"} onPress={() => setListening({ muted: !muted })} text={muted ? "Unmute" : "Mute"} />
      <SoundButton disabled={volume <= 0} label="Music volume down" onPress={() => setListening({ volume: stepVolume(volume, -1) })} text="−" />
      <Text accessibilityLabel={`Music volume ${percent}`} accessibilityLiveRegion="polite" style={muted ? styles.levelOff : styles.level}>
        {percent}
      </Text>
      <SoundButton disabled={volume >= 1} label="Music volume up" onPress={() => setListening({ volume: stepVolume(volume, 1) })} text="+" />
    </View>
  );
}

/** One line, not the full error screen: a failed player must not push the campaign's screens aside. */
function SoundFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.bar}>
      <Text accessibilityRole="alert" numberOfLines={1} style={styles.name}>
        The table&apos;s music did not load.
      </Text>
      <SoundButton label="Try the music again" onPress={onRetry} text="Try again" />
    </View>
  );
}

function SoundButton({ label, text, onPress, disabled = false }: { label: string; text: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={styles.button}>
      <Text style={disabled ? styles.buttonOff : styles.buttonText}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignItems: "center",
    backgroundColor: colors.panel2,
    borderTopColor: colors.line,
    borderTopWidth: 1,
    flexDirection: "row",
    paddingLeft: space[4],
    paddingRight: space[1],
  },
  name: {
    color: colors.body,
    flex: 1,
    fontFamily: type.sans.fontFamily,
    fontSize: 13,
    fontWeight: type.sans.fontWeight,
  },
  button: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: hit.minHeight,
    minWidth: hit.minHeight,
    paddingHorizontal: space[2],
  },
  buttonText: {
    color: colors.brand,
    fontFamily: type.sansMedium.fontFamily,
    fontSize: 14,
    fontWeight: type.sansMedium.fontWeight,
  },
  buttonOff: {
    color: colors.faint,
    fontFamily: type.sansMedium.fontFamily,
    fontSize: 14,
    fontWeight: type.sansMedium.fontWeight,
  },
  level: {
    color: colors.parchment,
    fontFamily: type.sans.fontFamily,
    fontSize: 13,
    fontWeight: type.sans.fontWeight,
    minWidth: space[10],
    textAlign: "center",
  },
  levelOff: {
    color: colors.faint,
    fontFamily: type.sans.fontFamily,
    fontSize: 13,
    fontWeight: type.sans.fontWeight,
    minWidth: space[10],
    textAlign: "center",
    textDecorationLine: "line-through",
  },
});
