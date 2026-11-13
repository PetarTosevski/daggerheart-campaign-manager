import { describe, expect, test } from "@jest/globals";

import { BASE_MAX_PX, baseCell } from "../../../src/features/combat-map/paint-layout";
import { asPlayerSees, type MapWall } from "../../../src/features/combat-map/use-walls";
import { paintWallsCanvas, wallLook, wallsKey, wallsRect } from "../../../src/features/combat-map/walls-layer";

// Real painters and CanvasKit (no map-mocks): the website's wall painter drawn through the phone's Skia adapter.

const id = (n: number) => `wall-${n}` as MapWall["_id"];
const run = (n: number, kind: MapWall["kind"], points: number[][], extra: Partial<MapWall> = {}): MapWall => ({ _id: id(n), kind, points, ...extra });

async function pixels(walls: readonly MapWall[], w = 10, h = 10, look: "classic" | "sprites" = "classic") {
  const painted = await paintWallsCanvas(walls, w, h, look);
  if (painted === null) throw new Error("nothing painted");
  const ctx = painted.canvas.getContext("2d");
  if (!ctx) throw new Error("no context");
  return { ...painted, data: ctx.readPixels() };
}

function opaque(data: Uint8ClampedArray): number {
  let n = 0;
  for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 0) n += 1;
  return n;
}

function same(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

describe("wall layout", () => {
  test("the look follows the map: Sprites maps Sprites, Classic and uploaded images Classic (ME7)", () => {
    expect(wallLook({ source: "generated", style: "sprites" })).toBe("sprites");
    expect(wallLook({ source: "generated", style: "classic" })).toBe("classic");
    expect(wallLook({ source: "generated", style: undefined })).toBe("classic");
    expect(wallLook({ source: "image", style: "sprites" })).toBe("classic");
  });

  test("the picture covers the walls' squares plus the margin, clipped to the map", () => {
    expect(wallsRect([], 10, 10)).toBeNull();
    expect(wallsRect([run(1, "wall", [[2, 2], [6, 2]])], 10, 10)).toEqual({ x: 1, y: 1, w: 6, h: 2 });
    // A run along the top edge is clipped at row 0.
    expect(wallsRect([run(1, "wall", [[0, 0], [10, 0]])], 10, 10)).toEqual({ x: 0, y: 0, w: 10, h: 1 });
    // A run with one distinct point draws nothing.
    expect(wallsRect([run(1, "wall", [[3, 3], [3, 3]])], 10, 10)).toBeNull();
  });

  test("the repaint key changes when a door opens or a secret door is revealed, not for the same runs again", () => {
    const door = run(1, "door", [[2, 2], [3, 2]]);
    const key = wallsKey([door], "classic", 10, 10);
    expect(wallsKey([{ ...door }], "classic", 10, 10)).toBe(key);
    expect(wallsKey([{ ...door, open: true }], "classic", 10, 10)).not.toBe(key);
    expect(wallsKey([door], "sprites", 10, 10)).not.toBe(key);
    const secret = run(2, "secret", [[2, 2], [3, 2]]);
    expect(wallsKey([{ ...secret, revealed: true }], "classic", 10, 10)).not.toBe(wallsKey([secret], "classic", 10, 10));
    expect(wallsKey([], "classic", 10, 10)).toBeNull();
  });
});

describe("painting every wall kind through Skia", () => {
  const points = [
    [2, 5],
    [8, 5],
  ];

  test("each of the six kinds paints, and each looks different from a plain wall", async () => {
    const wall = await pixels([run(1, "wall", points)]);
    expect(opaque(wall.data)).toBeGreaterThan(0);
    for (const kind of ["door", "window", "secret", "low", "oneway"] as const) {
      const other = await pixels([run(1, kind, points)]);
      expect(opaque(other.data)).toBeGreaterThan(0);
      expect(same(other.data, wall.data)).toBe(false);
    }
  });

  test("an open door is drawn swung, not as the closed door", async () => {
    const closed = await pixels([run(1, "door", points)]);
    const open = await pixels([run(1, "door", points, { open: true })]);
    expect(same(open.data, closed.data)).toBe(false);
  });

  test("a player's unrevealed secret door is painted exactly as a wall; the GM's is not", async () => {
    const wall = await pixels([run(1, "wall", points)]);
    const gm = [run(1, "secret", points)];
    const player = asPlayerSees(gm);
    expect(player).toEqual([{ _id: id(1), kind: "wall", points }]);
    expect(same((await pixels(player)).data, wall.data)).toBe(true);
    expect(same((await pixels(gm)).data, wall.data)).toBe(false);
  });

  test("a revealed secret door is a door to everyone and is passed through unchanged", async () => {
    const revealed = [run(1, "secret", points, { revealed: true })];
    expect(asPlayerSees(revealed)).toBe(revealed);
    const door = await pixels([run(1, "door", points)]);
    expect(same((await pixels(revealed)).data, door.data)).toBe(true);
  });

  test("the Sprites look paints too, differently from Classic", async () => {
    const classic = await pixels([run(1, "wall", points, { style: "stone" })], 10, 10, "classic");
    const sprites = await pixels([run(1, "wall", points, { style: "stone" })], 10, 10, "sprites");
    expect(opaque(sprites.data)).toBeGreaterThan(0);
    expect(same(sprites.data, classic.data)).toBe(false);
  });
});

describe("64 x 64 maps (ME2)", () => {
  test("the base map is 32 px a square, 2048 px a side, within the texture budget", () => {
    expect(baseCell(64, 64)).toBe(32);
    expect(64 * baseCell(64, 64)).toBeLessThanOrEqual(BASE_MAX_PX);
    expect(baseCell(64, 10) * 64).toBeLessThanOrEqual(BASE_MAX_PX);
  });

  test("walls corner to corner on a 64 x 64 map paint at most the base map's size", async () => {
    const painted = await pixels(
      [
        run(1, "wall", [
          [0, 0],
          [64, 64],
        ]),
        run(2, "door", [
          [63, 1],
          [64, 1],
        ]),
      ],
      64,
      64,
    );
    expect(painted.cell).toBe(32);
    expect(painted.rect).toEqual({ x: 0, y: 0, w: 64, h: 64 });
    expect(painted.canvas.width).toBe(2048);
    expect(painted.canvas.height).toBe(2048);
    expect(opaque(painted.data)).toBeGreaterThan(0);
  });
});
