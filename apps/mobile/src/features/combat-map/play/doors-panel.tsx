import { Text, View } from "react-native";

import type { Id } from "../../../convex";

import { Chip, ChipRow, dockText } from "../chip";
import type { CombatSlotProps } from "../contract";
import { useDoorSwitch } from "./use-door-switch";

type OkView = Extract<CombatSlotProps["view"], { state: "ok" }>;

/**
 * A player's doors (map-movement M2, D7, D8; ME12 adds doors in drawn walls): the doors one of their characters sees
 * now or has explored, as the server lists them (`combatVision.doors`; an unrevealed secret door is a wall and never
 * listed). A door out of Melee reach is shown but cannot be switched (B4). `toggleDoor` sends the wanted state. A tap
 * on the door on the map does the same (RB17, `useDoorSwitch`).
 */
export function DoorsPanel({ campaignId, view }: { campaignId: Id<"campaigns">; view: OkView }) {
  const doors = useDoorSwitch(campaignId, view.mapId);

  if (doors.loading) return <Text style={dockText.hint}>Loading doors…</Text>;
  if (doors.list.length === 0) return <Text style={dockText.hint}>No doors in sight.</Text>;

  return (
    <View testID="combat-play-doors">
      <ChipRow label="Doors">
        {doors.list.map((d) => (
          <Chip
            accessibilityLabel={d.reach ? `${d.name}: ${d.open ? "close" : "open"}` : `${d.name}: out of reach`}
            disabled={!doors.writes || !d.reach}
            hint={d.reach ? (d.open ? "open" : "closed") : `${d.open ? "open" : "closed"}, out of reach`}
            key={d.id}
            label={d.name}
            onPress={() => void doors.toggle(d)}
            selected={d.open}
          />
        ))}
      </ChipRow>
      {doors.error ? (
        <Text accessibilityRole="alert" style={dockText.error}>
          {doors.error}
        </Text>
      ) : null}
    </View>
  );
}
