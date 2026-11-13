import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { api, type Id } from "../../convex";

/** A wall run as `combatMapWalls.list` sends it (ME4): the GM every field, a player an unrevealed secret door as a wall. */
export type MapWall = NonNullable<FunctionReturnType<typeof api.combatMapWalls.list>>["walls"][number];

const NO_WALLS: readonly MapWall[] = [];

/** Only this map's runs: a reply for another map (the live map switched) is no walls yet. */
export function wallsFor(result: FunctionReturnType<typeof api.combatMapWalls.list> | undefined, mapId: string): readonly MapWall[] {
  return result != null && result.mapId === mapId ? result.walls : NO_WALLS;
}

/**
 * A map's drawn walls. `draft` (GM, the editor): the draft's runs while the map has a draft, else the published ones
 * (ME5). Players and the play view read the published runs.
 */
export function useMapWalls(campaignId: Id<"campaigns">, mapId: string, draft: boolean): readonly MapWall[] {
  const result = useQuery(api.combatMapWalls.list, draft ? { campaignId, mapId, draft: true } : { campaignId, mapId });
  return wallsFor(result, mapId);
}

/**
 * The runs as a player gets them (ME4 `playerWall`): an unrevealed secret door is a plain wall with its points and
 * style only. The GM's preview of a PC's view (R12) draws these.
 */
export function asPlayerSees(walls: readonly MapWall[]): readonly MapWall[] {
  if (!walls.some((r) => r.kind === "secret" && r.revealed !== true)) return walls;
  return walls.map((r) =>
    r.kind !== "secret" || r.revealed === true
      ? r
      : { _id: r._id, kind: "wall" as const, points: r.points, ...(r.style === undefined ? {} : { style: r.style }) },
  );
}
