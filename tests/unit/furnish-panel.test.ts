import { describe, expect, it } from "vitest";

import { currentRoom, furnishIntents, furnishMessage, roomLabel } from "@/components/combat-map/editor/furnish-panel";
import { inverseOf, type Snapshot } from "@/components/combat-map/editor/history";
import { scopeAfter } from "@/components/combat-map/settings/furnish-setting";
import type { FurnishResult } from "../../convex/combatMapFurnish";
import type { Id } from "../../convex/_generated/dataModel";

// Map editor ME11: the Furnish panel's pure parts (the step it records, its messages) and the setting's boxes.

const result: FurnishResult = {
  objects: [
    { objectId: "o1" as Id<"combatMapObjects">, object: { kind: "table", x: 4, y: 4, r: 1, rot: 0 } },
    { objectId: "o2" as Id<"combatMapObjects">, object: { kind: "barrel", x: 6, y: 4, r: 0.8, rot: 0, sprite: { builtin: "tavern/keg" } } },
  ],
  walls: [{ wallId: "w1" as Id<"combatMapWalls">, kind: "door", points: [[5, 2], [5, 3]] }],
  floor: { terrain: "wood", squares: [62, 63] },
  dropped: 2,
  furnishedBy: "claude",
  claude: "ok",
  scope: "room",
};

describe("the furnish step", () => {
  it("is one step of a floor paint, the runs and the objects, each named and aliased to its new id", () => {
    let n = 0;
    const { intents, aliases, items } = furnishIntents(result, () => `new:t${++n}`);
    expect(intents.map((i) => i.op)).toEqual(["paint", "addWall", "restoreObject", "restoreObject"]);
    expect(aliases).toEqual([
      ["new:t1", "w1"],
      ["new:t2", "o1"],
      ["new:t3", "o2"],
    ]);
    expect(items).toEqual([
      { type: "wall", id: "new:t1" },
      { type: "object", id: "new:t2" },
      { type: "object", id: "new:t3" },
    ]);
    // Undo removes the new rows and repaints the squares as they were (here: unpainted).
    const snap: Snapshot = { w: 30, h: 20, objects: [], walls: [], cells: [], textureCells: [], texturePalette: [] };
    expect(inverseOf(intents[0]!, snap)).toEqual([{ op: "paint", squares: [62, 63], paint: "eraseTerrain" }]);
    expect(inverseOf(intents[1]!, snap)).toEqual([{ op: "removeWall", id: "new:t1" }]);
    expect(inverseOf(intents[3]!, snap)).toEqual([{ op: "removeObject", id: "new:t3" }]);
  });

  it("says who furnished the room and why Claude did not", () => {
    expect(furnishMessage(result)).toBe("Claude placed 2 objects, a wood floor and 1 wall. 2 parts that fell outside the room or on a wall were left out. Undo takes it all back.");
    const keywords = { ...result, walls: [], floor: null, dropped: 0, furnishedBy: "keywords" as const };
    expect(furnishMessage({ ...keywords, claude: "unavailable" })).toBe("Claude isn’t set up on this server, so the keyword furnisher placed 2 objects. Undo takes it all back.");
    expect(furnishMessage({ ...keywords, claude: "failed", reason: "HTTP 529" })).toContain("Claude couldn’t furnish this room (HTTP 529), so the keyword furnisher placed 2 objects instead.");
  });
});

describe("the room", () => {
  const areas = [{ id: "a1", terrain: "stone" as const, shape: "rect" as const, x: 1, y: 1, w: 4, h: 3 }];
  const walls = [{ _id: "w9" as Id<"combatMapWalls">, kind: "wall" as const, points: [[0, 0], [6, 0], [6, 6], [0, 6], [0, 0]] }];

  it("is the picked one on this map, else the selected area, else a selected closed run", () => {
    const picked = { mapId: "m1", source: "box" as const, points: [[0, 0], [2, 0], [2, 2], [0, 2]] as [number, number][] };
    expect(currentRoom(picked, "m1", areas, "a1", [], walls)).toBe(picked);
    expect(currentRoom(picked, "m2", areas, "a1", [], walls)?.source).toBe("area");
    expect(currentRoom(null, "m1", areas, null, ["w9"], walls)?.source).toBe("walls");
    expect(currentRoom(null, "m1", areas, null, [], walls)).toBeNull();
    expect(roomLabel({ mapId: "m1", source: "area", points: [[1, 1], [5, 1], [5, 4], [1, 4]] })).toBe("4 x 3 squares, a terrain area");
  });
});

describe("the AI furnishing setting", () => {
  it("Whole room includes the floor; unticking it keeps the floor", () => {
    expect(scopeAfter("floor", true)).toBe("floor");
    expect(scopeAfter("floor", false)).toBe("objects");
    expect(scopeAfter("room", true)).toBe("room");
    expect(scopeAfter("room", false)).toBe("floor");
  });
});
