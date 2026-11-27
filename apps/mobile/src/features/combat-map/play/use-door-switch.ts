import { useQuery } from "convex/react";
import { useState } from "react";

import { errorMessage } from "../../../../../../src/lib/convex-errors";

import { api, type Id } from "../../../convex";
import { useWritesEnabled } from "../../../shell/offline";

import { doorEntries, useToggleDoor, type DoorEntry, type ObjectDoor, type WallDoor } from "../doors";

const NO_OBJECT_DOORS: readonly ObjectDoor[] = [];
const NO_WALL_DOORS: readonly WallDoor[] = [];

/**
 * A player's door switches, shared by the Doors section and a tap on the map (RB17, answer D1): the doors one of their
 * characters sees now or has explored (`combatVision.doors`, for `mapId`; null skips), named in reading order, and
 * `toggle`, which sends the wanted state (`combatVision.toggleDoor`, shown at once) only for a door within reach while
 * writes are on. `toggle` resolves to the failure's message (also kept in `error`), or null.
 */
export function useDoorSwitch(campaignId: Id<"campaigns">, mapId: string | null) {
  const doors = useQuery(api.combatVision.doors, mapId === null ? "skip" : { campaignId, mapId });
  const toggleDoor = useToggleDoor();
  const writes = useWritesEnabled();
  const [error, setError] = useState<string | null>(null);

  const current = doors != null && doors.mapId === mapId ? doors : null;
  const objectDoors = current?.doors ?? NO_OBJECT_DOORS;
  const wallDoors = current?.wallDoors ?? NO_WALL_DOORS;
  const list = current === null ? [] : doorEntries(objectDoors, wallDoors);

  async function toggle(entry: DoorEntry): Promise<string | null> {
    if (!writes || !entry.reach) return null;
    setError(null);
    try {
      await toggleDoor({ campaignId, objectId: entry.id, open: !entry.open });
      return null;
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      return message;
    }
  }

  return { loading: mapId !== null && doors === undefined, list, objectDoors, wallDoors, writes, error, toggle };
}
