import { describe, expect, it } from "vitest";

import {
  areaRoom,
  cleanFurnishing,
  cleanRoom,
  furnishPrompt,
  keywordFurnishing,
  objectProblem,
  pickTheme,
  placeFurnishing,
  polygonArea,
  rectRoom,
  roomAt,
  roomSquares,
  runRoom,
  type Furnishing,
  type Obstacles,
} from "@/lib/combat-map/furnish";
import { buildPalette } from "@/lib/sprite-packs/sprite-layout";

// Map editor ME11: AI room furnishing's pure rules (src/lib/combat-map/furnish.ts).

/** A 6 x 4 room from (2, 2) to (8, 6). */
const ROOM = rectRoom(2, 2, 8, 6);
const NONE: Obstacles = { walls: [] };

describe("rooms", () => {
  it("cleans a room: clamps onto the map, drops a closing point and repeats, refuses tiny or bad ones", () => {
    expect(cleanRoom([[-1, 0], [5, 0], [5, 5], [5, 5], [0, 5], [-1, 0]], 30, 20)).toEqual([[0, 0], [5, 0], [5, 5], [0, 5]]);
    expect(cleanRoom([[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]], 30, 20)).toBeNull();
    expect(cleanRoom([[0, 0], [4, 0]], 30, 20)).toBeNull();
    expect(cleanRoom([[0, 0], [4, Number.NaN], [4, 4]], 30, 20)).toBeNull();
    expect(cleanRoom([[0, 0], [40, 0], [40, 40]], 30, 20)).toEqual([[0, 0], [30, 0], [30, 20]]);
  });

  it("paints the floor on the squares whose centres are inside", () => {
    expect(roomSquares(ROOM, 30, 20)).toHaveLength(24);
    expect(roomSquares(ROOM, 30, 20)[0]).toBe(2 * 30 + 2);
  });

  it("finds a room from a closed wall run (the smallest around the point) or an area", () => {
    const outer = { points: [[0, 0], [20, 0], [20, 15], [0, 15], [0, 0]] };
    const inner = { points: [[2, 2], [8, 2], [8, 6], [2, 6], [2, 2]] };
    const open = { points: [[10, 10], [14, 10], [14, 14]] };
    expect(roomAt(4, 4, [outer, inner, open], [])).toEqual({ source: "walls", points: [[2, 2], [8, 2], [8, 6], [2, 6]] });
    expect(roomAt(12, 12, [open], [])).toBeNull();
    const areas = [{ shape: "rect", x: 10, y: 10, w: 4, h: 3 }, { shape: "path", points: [[0, 0], [5, 5]], width: 2 }];
    expect(roomAt(11, 11, [open], areas)?.source).toBe("area");
    expect(runRoom(open.points)).toBeNull();
    expect(areaRoom({ shape: "ellipse", x: 5, y: 5, rx: 3, ry: 2 })).toHaveLength(24);
    expect(areaRoom({ shape: "border" })).toBeNull();
    expect(polygonArea(areaRoom({ shape: "ellipse", x: 5, y: 5, rx: 3, ry: 2 })!)).toBeCloseTo(Math.PI * 6, 0);
  });
});

describe("placing", () => {
  const wall: Obstacles = { walls: [{ kind: "wall", points: [[5, 2], [5, 4]] }, { kind: "door", points: [[8, 3], [8, 4]] }] };

  it("drops an object outside the room, against its edge, on a wall or in front of a door", () => {
    expect(objectProblem({ x: 3.5, y: 4.5, r: 0.8 }, ROOM, wall)).toBeNull();
    expect(objectProblem({ x: 10, y: 4, r: 0.8 }, ROOM, wall)).toBe("outside");
    expect(objectProblem({ x: 2.2, y: 4, r: 0.8 }, ROOM, wall)).toBe("outside");
    expect(objectProblem({ x: 5.2, y: 3, r: 0.8 }, ROOM, wall)).toBe("wall");
    expect(objectProblem({ x: 6.8, y: 3.5, r: 0.5 }, ROOM, wall)).toBe("door");
    expect(objectProblem({ x: 3.5, y: 4.5, r: 0.8 }, ROOM, { walls: [], blocked: () => true })).toBe("wall");
    expect(objectProblem({ x: 3.5, y: 4.5, r: 0.8 }, ROOM, { walls: [], doorObjects: [{ x: 3.5, y: 3 }] })).toBe("door");
  });

  it("with objects only, ignores the floor and the walls even when they are there", () => {
    const plan: Furnishing = { objects: [{ kind: "table", x: 4, y: 4, r: 1, rot: 0 }], floor: "wood", walls: [{ kind: "wall", points: [[3, 3], [7, 3]] }] };
    const placed = placeFurnishing(plan, ROOM, NONE, "objects");
    expect(placed.floor).toBeNull();
    expect(placed.walls).toEqual([]);
    expect(placed.objects).toHaveLength(1);
    expect(placeFurnishing(plan, ROOM, NONE, "floor")).toMatchObject({ floor: "wood", walls: [] });
  });

  it("whole room: keeps inner walls inside the room, drops the rest, and keeps objects off the new walls", () => {
    const plan: Furnishing = {
      objects: [
        { kind: "table", x: 6.5, y: 4, r: 1, rot: 0 },
        { kind: "chest", x: 4, y: 3.05, r: 0.8, rot: 0 },
        { kind: "barrel", x: 6.55, y: 4, r: 0.8, rot: 0 },
      ],
      floor: "stone",
      walls: [
        { kind: "wall", points: [[2, 3], [5, 3]] },
        { kind: "wall", points: [[3, 3], [12, 3]] },
      ],
    };
    const placed = placeFurnishing(plan, ROOM, NONE, "room");
    expect(placed.walls).toEqual([{ kind: "wall", points: [[2, 3], [5, 3]] }]);
    expect(placed.objects.map((o) => o.kind)).toEqual(["table"]);
    expect(placed.dropped).toBe(3);
  });
});

describe("Claude's reply", () => {
  it("drops unknown kinds and bad numbers, clamps sizes, and drops floor and walls the scope does not allow", () => {
    const raw = {
      objects: [{ kind: "table", x: 4, y: 4, r: 9, rot: 0.5 }, { kind: "dragon", x: 4, y: 4 }, { kind: "chest", x: "a", y: 4 }, { kind: "chest", x: 5, y: 5 }],
      floor: "wood",
      walls: [{ kind: "wall", points: [[3, 3], [6, 3]] }],
    };
    const objectsOnly = cleanFurnishing(raw, "objects", null, 30, 20)!;
    expect(objectsOnly.objects).toEqual([
      { kind: "table", x: 4, y: 4, r: 4, rot: 0.5 },
      { kind: "chest", x: 5, y: 5, r: 0.8, rot: 0 },
    ]);
    expect(objectsOnly).toMatchObject({ floor: null, walls: [] });
    expect(cleanFurnishing(raw, "room", null, 30, 20)).toMatchObject({ floor: "wood", walls: [{ kind: "wall", points: [[3, 3], [6, 3]] }] });
    expect(cleanFurnishing({ ...raw, floor: "lava", walls: [{ kind: "oneway", points: [[1, 1], [2, 2]] }] }, "room", null, 30, 20)).toMatchObject({ floor: null, walls: [] });
    expect(cleanFurnishing("nonsense", "room", null, 30, 20)).toBeNull();
  });

  it("on a Sprites map takes palette sprites only, with their Classic kind and size", () => {
    const palette = buildPalette("tavern");
    const entry = palette.entries.find((e) => e.category === "object" && e.own)!;
    const texture = palette.entries.find((e) => e.category === "texture")!;
    const raw = { objects: [{ sprite: entry.token, x: 4, y: 4, scale: 1 }, { sprite: "tavern/nope", x: 5, y: 5 }, { sprite: texture.token, x: 5, y: 5 }, { kind: "table", x: 6, y: 4 }] };
    const out = cleanFurnishing(raw, "objects", palette, 30, 20)!;
    expect(out.objects).toHaveLength(1);
    expect(out.objects[0]).toMatchObject({ kind: entry.classicKind, sprite: entry.ref, r: Math.max(0.3, Math.min(4, Math.max(entry.w, entry.h) / 2)) });
  });

  it("tells Claude the room, the walls near it, and only what the scope allows", () => {
    const walls = [{ kind: "door", points: [[8, 3], [8, 4]] }, { kind: "wall", points: [[25, 15], [28, 15]] }];
    const objectsOnly = furnishPrompt({ theme: "tavern", room: ROOM, scope: "objects", walls, palette: null });
    expect(objectsOnly).toContain("[2,2],[8,2],[8,6],[2,6]");
    expect(objectsOnly).toContain("door [8,3]-[8,4]");
    expect(objectsOnly).not.toContain("[25,15]");
    expect(objectsOnly).not.toContain('"floor"');
    expect(objectsOnly).not.toContain('"walls"');
    expect(objectsOnly).toContain("THEME: tavern");
    const room = furnishPrompt({ theme: "tavern", room: ROOM, scope: "room", walls, palette: buildPalette("tavern") });
    expect(room).toContain('"floor"');
    expect(room).toContain('"walls"');
    expect(room).toContain("SPRITES:");
  });
});

describe("the keyword furnisher", () => {
  it("picks a theme from the GM's words", () => {
    expect(pickTheme("A smoky Tavern")).toMatchObject({ floor: "wood" });
    expect(pickTheme("old crypts")).toMatchObject({ floor: "stone", centre: ["statue"] });
    expect(pickTheme("something odd").words).toEqual([]);
  });

  it("places themed objects that all fit the room, the same way for the same seed", () => {
    const big = rectRoom(2, 2, 14, 10);
    const obstacles: Obstacles = { walls: [{ kind: "door", points: [[14, 5], [14, 6]] }, { kind: "wall", points: [[8, 2], [8, 5]] }] };
    const plan = keywordFurnishing("tavern", big, obstacles, "objects", 7);
    expect(plan.objects.length).toBeGreaterThanOrEqual(6);
    expect(plan.objects.some((o) => o.kind === "table")).toBe(true);
    for (const o of plan.objects) expect(objectProblem(o, big, obstacles)).toBeNull();
    expect(plan).toMatchObject({ floor: null, walls: [] });
    expect(keywordFurnishing("tavern", big, obstacles, "objects", 7)).toEqual(plan);
    expect(keywordFurnishing("tavern", big, obstacles, "floor", 7).floor).toBe("wood");
    expect(placeFurnishing(plan, big, obstacles, "objects").dropped).toBe(0);
  });
});
