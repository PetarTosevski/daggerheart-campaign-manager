import { useQuery } from "convex/react";
import { useState } from "react";
import { Text, View } from "react-native";

import { errorMessage } from "../../../../../../src/lib/convex-errors";

import { api, type Id } from "../../../convex";
import { useWritesEnabled } from "../../../shell/offline";

import { Chip, ChipRow, dockText } from "../chip";
import type { CombatSlotProps } from "../contract";
import { doorEntries, useToggleDoor } from "../doors";

type OkView = Extract<CombatSlotProps["view"], { state: "ok" }>;

/**
 * A player's doors (map-movement M2, D7, D8; ME12 adds doors in drawn walls): the doors one of their characters sees
 * now or has explored, as the server lists them (`combatVision.doors`; an unrevealed secret door is a wall and never
 * listed). A door out of Melee reach is shown but cannot be switched (B4). `toggleDoor` sends the wanted state.
 */
export function DoorsPanel({ campaignId, view }: { campaignId: Id<"campaigns">; view: OkView }) {
  const doors = useQuery(api.combatVision.doors, { campaignId, mapId: view.mapId });
  const toggleDoor = useToggleDoor();
  const writes = useWritesEnabled();
  const [error, setError] = useState<string | null>(null);

  if (doors === undefined) return <Text style={dockText.hint}>Loading doors…</Text>;
  const list = doors !== null && doors.mapId === view.mapId ? doorEntries(doors.doors, doors.wallDoors ?? []) : [];
  if (list.length === 0) return <Text style={dockText.hint}>No doors in sight.</Text>;

  async function toggle(id: string, open: boolean) {
    setError(null);
    try {
      await toggleDoor({ campaignId, objectId: id, open });
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  return (
    <View testID="combat-play-doors">
      <ChipRow label="Doors">
        {list.map((d) => (
          <Chip
            accessibilityLabel={d.reach ? `${d.name}: ${d.open ? "close" : "open"}` : `${d.name}: out of reach`}
            disabled={!writes || !d.reach}
            hint={d.reach ? (d.open ? "open" : "closed") : `${d.open ? "open" : "closed"}, out of reach`}
            key={d.id}
            label={d.name}
            onPress={() => void toggle(d.id, !d.open)}
            selected={d.open}
          />
        ))}
      </ChipRow>
      {error ? (
        <Text accessibilityRole="alert" style={dockText.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
