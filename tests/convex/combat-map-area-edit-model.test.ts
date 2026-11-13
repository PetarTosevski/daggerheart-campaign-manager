import { describe, expect, it } from "vitest";

import { MAX_AREA_POINTS, MAX_MAP_H, MAX_MAP_W, MIN_MAP_H, MIN_MAP_W } from "../../convex/lib/combatMaps";
import type { CombatArea } from "../../convex/lib/validators/combatMaps";
import {
  ANCHORS,
  areaFromBox,
  areaFromPoints,
  MAX_AREA_VERTICES,
  MAX_AREA_WIDTH,
  MIN_AREA_WIDTH,
  vertexInsertion,
  widthAt,
  widthHandle,
  withVertexInserted,
  withVertexRemoved,
  withWidth,
  type AreaCall,
  applyAreaCall,
  areaAt,
  areaHandles,
  croppedPaint,
  croppedSquares,
  handleAt,
  inverseResize,
  MAP_BOUNDS,
  movedArea,
  planResize,
  resizeTiles,
  sidesFor,
  withHandleAt,
} from "../../src/components/combat-map/editor/area-model";
import { inverseOf, snapshotOf, type Intent, type Snapshot } from "../../src/components/combat-map/editor/history";

// The pure rules of ME10's area edits and resize (src/components/combat-map/editor/area-model.ts), shared by the server,
// the editor's optimistic updates and its undo history. Server behaviour: combat-map-area-edit.test.ts.

const rect: CombatArea = { id: "a1", terrain: "water", shape: "rect", x: 2, y: 3, w: 4, h: 2 };
const ellipse: CombatArea = { id: "a2", terrain: "sand", shape: "ellipse", x: 10, y: 10, rx: 3, ry: 2 };
const poly: CombatArea = { id: "a3", terrain: "stone", shape: "poly", points: [[0, 0], [4, 0], [4, 4]] };
const path: CombatArea = { id: "a4", terrain: "path", shape: "path", points: [[0, 8], [10, 8]], width: 2 };
const border: CombatArea = { id: "a5", terrain: "wall", shape: "border", width: 1 };

describe("area geometry", () => {
  it("handles: rectangle corners, ellipse radii, polygon and path points, none on a border", () => {
    expect(areaHandles(rect)).toEqual([[2, 3], [6, 3], [6, 5], [2, 5]]);
    expect(areaHandles(ellipse)).toEqual([[13, 10], [10, 12]]);
    expect(areaHandles(poly)).toEqual([[0, 0], [4, 0], [4, 4]]);
    expect(areaHandles(border)).toEqual([]);
  });

  it("a rectangle corner moves with the opposite corner fixed and never passes it; moving it back is exact", () => {
    for (let i = 0; i < 4; i++) {
      const moved = withHandleAt(rect, i, 0, 0)!;
      const back = withHandleAt(moved, i, areaHandles(rect)[i]![0], areaHandles(rect)[i]![1]);
      expect(back).toEqual(rect);
      expect(moved.w!).toBeGreaterThanOrEqual(0.5);
      expect(moved.h!).toBeGreaterThanOrEqual(0.5);
    }
    expect(withHandleAt(rect, 0, 1, 1)).toEqual({ ...rect, x: 1, y: 1, w: 5, h: 4 });
    expect(withHandleAt(rect, 4, 1, 1)).toBeNull();
    expect(withHandleAt(border, 0, 1, 1)).toBeNull();
  });

  it("ellipse handles set the radii; polygon handles move one point", () => {
    expect(withHandleAt(ellipse, 0, 15, 99)).toEqual({ ...ellipse, rx: 5 });
    expect(withHandleAt(ellipse, 1, 0, 10)).toEqual({ ...ellipse, ry: 0.25 });
    expect(withHandleAt(poly, 2, 5, 6)!.points).toEqual([[0, 0], [4, 0], [5, 6]]);
  });

  it("moves every shape but a border", () => {
    expect(movedArea(rect, 1, -1)).toEqual({ ...rect, x: 3, y: 2 });
    expect(movedArea(path, 2, 0).points).toEqual([[2, 8], [12, 8]]);
    expect(movedArea(border, 5, 5)).toBe(border);
  });

  it("hits the topmost area under a point, and handles within a tolerance", () => {
    const areas = [border, rect, ellipse, poly, path];
    expect(areaAt(areas, 3, 4, 30, 20)?.id).toBe("a1");
    expect(areaAt(areas, 10, 11, 30, 20)?.id).toBe("a2");
    expect(areaAt(areas, 3.5, 1, 30, 20)?.id).toBe("a3");
    expect(areaAt(areas, 5, 8.8, 30, 20)?.id).toBe("a4");
    expect(areaAt(areas, 0.5, 15, 30, 20)?.id).toBe("a5");
    expect(areaAt(areas, 20, 15, 30, 20)).toBeNull();
    // An area without an id cannot be picked.
    expect(areaAt([{ ...rect, id: undefined }], 3, 4, 30, 20)).toBeNull();
    expect(handleAt(rect, 6.1, 5.1, 0.3)).toBe(2);
    expect(handleAt(rect, 4, 4, 0.3)).toBeNull();
  });

  it("applies one intent to one area id and leaves the others alone", () => {
    const areas = [rect, ellipse, poly];
    const fresh = () => "a9";
    expect(applyAreaCall(areas, { fn: "terrain", areaId: "a2", terrain: "snow" }, fresh)!.areas).toEqual([rect, { ...ellipse, terrain: "snow" }, poly]);
    expect(applyAreaCall(areas, { fn: "texture", areaId: "a1", texture: { builtin: "forest/moss" } }, fresh)!.areas[0]).toEqual({ ...rect, texture: { builtin: "forest/moss" } });
    expect(applyAreaCall(areas, { fn: "remove", areaId: "a2" }, fresh)!.areas).toEqual([rect, poly]);
    expect(applyAreaCall(areas, { fn: "insert", area: { ...ellipse, id: "a2" }, index: 0 }, fresh)).toEqual({ areas: [{ ...ellipse, id: "a9" }, rect, ellipse, poly], areaId: "a9" });
    expect(applyAreaCall(areas, { fn: "move", areaId: "a7", dx: 1, dy: 1 }, fresh)).toBeNull();
  });
});

describe("resize", () => {
  it("offers the server's size bounds", () => {
    expect(MAP_BOUNDS).toEqual({ minW: MIN_MAP_W, maxW: MAX_MAP_W, minH: MIN_MAP_H, maxH: MAX_MAP_H });
  });

  it("splits a new size over the sides by the anchor", () => {
    expect(ANCHORS).toHaveLength(9);
    expect(sidesFor(30, 20, 36, 24, { col: 0, row: 0 })).toEqual({ left: 0, top: 0, right: 6, bottom: 4 });
    expect(sidesFor(30, 20, 36, 24, { col: 2, row: 2 })).toEqual({ left: 6, top: 4, right: 0, bottom: 0 });
    expect(sidesFor(30, 20, 35, 23, { col: 1, row: 1 })).toEqual({ left: 2, top: 1, right: 3, bottom: 2 });
    expect(sidesFor(30, 20, 25, 15, { col: 1, row: 1 })).toEqual({ left: -2, top: -2, right: -3, bottom: -3 });
    expect(inverseResize({ left: 2, top: 0, right: -3, bottom: 1 })).toEqual({ left: -2, top: 0, right: 3, bottom: -1 });
  });

  it("keeps every object and run in the same place relative to the anchor", () => {
    const objects = [
      { _id: "o1", kind: "crate", x: 5, y: 5 },
      { _id: "o2", kind: "hull", x: 8, y: 8, points: [[7, 7], [9, 9]] },
    ];
    const walls = [{ _id: "w1", points: [[1, 1], [3, 1]] }];
    // Anchored bottom right: the map grows on the left and top.
    const sides = sidesFor(30, 20, 34, 23, { col: 2, row: 2 });
    const plan = planResize(30, 20, sides, { objects, walls, areas: [rect, border] });
    expect(plan.objects.kept.map(({ x, y, points }) => ({ x, y, points }))).toEqual([
      { x: 9, y: 8, points: undefined },
      { x: 12, y: 11, points: [[11, 10], [13, 12]] },
    ]);
    // Distance to the anchor (the bottom-right corner) is unchanged.
    expect(30 - objects[0]!.x).toBe(plan.w - plan.objects.kept[0]!.x);
    expect(20 - objects[0]!.y).toBe(plan.h - plan.objects.kept[0]!.y);
    expect(plan.walls.kept[0]!.points).toEqual([[5, 4], [7, 4]]);
    expect(plan.areas.kept).toEqual([{ ...rect, x: 6, y: 6 }, border]);
  });

  it("a crop removes objects whose centre, runs with a point and areas with no part left outside", () => {
    const objects = [
      { _id: "in", kind: "crate", x: 24, y: 5 },
      { _id: "out", kind: "tree", x: 26, y: 5 },
    ];
    const walls = [
      { _id: "in", points: [[1, 1], [25, 1]] },
      { _id: "out", points: [[20, 1], [26, 1]] },
    ];
    const areas: CombatArea[] = [
      { id: "edge", terrain: "water", shape: "rect", x: 24, y: 0, w: 4, h: 2 },
      { id: "gone", terrain: "water", shape: "rect", x: 26, y: 0, w: 4, h: 2 },
    ];
    const plan = planResize(30, 20, { left: 0, top: 0, right: -5, bottom: 0 }, { objects, walls, areas });
    expect(plan.objects.removed.map((o) => o._id)).toEqual(["out"]);
    expect(plan.walls.removed.map((w) => w._id)).toEqual(["out"]);
    expect(plan.areas.kept.map((a) => a.id)).toEqual(["edge"]);
    expect(plan.areas.removed).toEqual([{ area: areas[1], index: 1 }]);
  });

  it("recuts painted tiles: squares move with the map, cropped ones go, empty tiles are dropped", () => {
    const w = 12;
    const h = 10;
    const tile0 = ".".repeat(8 * w).split("");
    tile0[0 * w + 0] = "a"; // (0, 0)
    tile0[7 * w + 11] = "b"; // (11, 7)
    const tiles = [{ tile: 0, cells: tile0.join("") }];
    const out = resizeTiles(tiles, w, h, { left: 1, top: 1, right: -1, bottom: 0 });
    // New size 12 x 11: (0, 0) -> (1, 1); (11, 7) -> (12, 8) is outside.
    expect(out).toHaveLength(1);
    expect(out[0]!.tile).toBe(0);
    expect(out[0]!.cells[1 * 12 + 1]).toBe("a");
    expect(out[0]!.cells.replace(/\./g, "")).toBe("a");
    expect(resizeTiles(tiles, w, h, { left: -1, top: 0, right: 0, bottom: 0 })[0]!.cells.replace(/\./g, "")).toBe("b");
    expect(croppedSquares(w, h, { left: 0, top: 0, right: -1, bottom: 0 })).toHaveLength(h);
    expect(croppedPaint(tiles, w, h, { left: 0, top: 0, right: -1, bottom: 0 })).toBe(1);
    // A tile stored for another width is skipped.
    expect(resizeTiles([{ tile: 0, cells: "a" }], w, h, { left: 0, top: 0, right: 1, bottom: 0 })).toEqual([]);
  });
});

describe("undo", () => {
  const snap = (extra: Partial<Snapshot> = {}): Snapshot => ({ w: 30, h: 20, objects: [], walls: [], cells: [], textureCells: [], texturePalette: [], areas: [rect, ellipse, border], ...extra });
  const area = (call: Intent & { op: "area" }) => inverseOf(call, snap());

  it("each area edit undoes as one intent on the same id", () => {
    expect(area({ op: "area", call: { fn: "move", areaId: "a1", dx: 1, dy: 0 } })).toEqual([{ op: "area", call: { fn: "move", areaId: "a1", dx: -1, dy: 0 } }]);
    expect(area({ op: "area", call: { fn: "vertex", areaId: "a1", index: 2, x: 9, y: 9 } })).toEqual([{ op: "area", call: { fn: "vertex", areaId: "a1", index: 2, x: 6, y: 5 } }]);
    expect(area({ op: "area", call: { fn: "terrain", areaId: "a2", terrain: "lava" } })).toEqual([{ op: "area", call: { fn: "terrain", areaId: "a2", terrain: "sand" } }]);
    expect(area({ op: "area", call: { fn: "texture", areaId: "a2", texture: { builtin: "forest/moss" } } })).toEqual([{ op: "area", call: { fn: "texture", areaId: "a2", texture: null } }]);
    expect(area({ op: "area", call: { fn: "remove", areaId: "a2" } })).toEqual([{ op: "area", call: { fn: "insert", area: ellipse, index: 1 } }]);
    expect(area({ op: "area", call: { fn: "insert", area: { ...poly, id: "a3" }, index: 0 } })).toEqual([{ op: "area", call: { fn: "remove", areaId: "a3" } }]);
    expect(area({ op: "area", call: { fn: "move", areaId: "gone", dx: 1, dy: 0 } })).toEqual([]);
  });

  it("a crop undoes as the opposite resize plus what it removed; a hull comes back with restoreObject (MF1), so no crop is irreversible", () => {
    const objects = [
      { _id: "o1", kind: "crate", x: 28, y: 5, r: 0.5, rot: 0 },
      { _id: "o2", kind: "crate", x: 2, y: 5, r: 0.5, rot: 0 },
    ];
    const walls = [{ _id: "w1", kind: "wall" as const, points: [[27, 2], [29, 2]] }];
    const crop: Intent = { op: "area", call: { fn: "resize", sides: { left: 0, top: 0, right: -5, bottom: 0 } } };
    const undo = inverseOf(crop, snap({ objects: objects as unknown as Snapshot["objects"], walls: walls as unknown as Snapshot["walls"], areas: [rect, { ...ellipse, x: 28 }] }))!;
    expect(undo[0]).toEqual({ op: "area", call: { fn: "resize", sides: { left: 0, top: 0, right: 5, bottom: 0 } } });
    expect(undo.slice(1).map((i) => i.op)).toEqual(["restoreObject", "addWall", "area"]);
    expect(undo[3]).toEqual({ op: "area", call: { fn: "insert", area: { ...ellipse, x: 28 }, index: 1 } });
    const hull = [{ _id: "o3", kind: "hull", x: 28, y: 5, r: 1, rot: 0, points: [[27, 4], [29, 6]] }];
    expect(inverseOf(crop, snap({ objects: hull as unknown as Snapshot["objects"] }))?.map((i) => i.op)).toEqual(["area", "restoreObject"]);
  });

  it("the snapshot of a layout carries its areas", () => {
    const layout = { w: 30, h: 20, objects: [], cells: [], areas: [rect] } as unknown as Parameters<typeof snapshotOf>[0];
    expect(snapshotOf(layout, []).areas).toEqual([rect]);
  });
});

describe("MF3: points, width and new areas", () => {
  const poly: CombatArea = { id: "p", terrain: "stone", shape: "poly", points: [[0, 0], [4, 0], [4, 2]] };
  const path: CombatArea = { id: "r", terrain: "water", shape: "path", points: [[0, 5], [10, 5]], width: 2 };
  const border: CombatArea = { id: "b", terrain: "wall", shape: "border" };

  it("withVertexInserted / withVertexRemoved keep 3 polygon and 2 path points and stop at MAX_AREA_VERTICES", () => {
    expect(withVertexInserted(poly, 1, 2, -1)?.points).toEqual([[0, 0], [2, -1], [4, 0], [4, 2]]);
    expect(withVertexInserted(poly, 3, 1, 1)?.points).toEqual([[0, 0], [4, 0], [4, 2], [1, 1]]);
    expect(withVertexInserted(poly, 4, 1, 1)).toBeNull();
    expect(withVertexInserted({ ...poly, shape: "rect" }, 0, 1, 1)).toBeNull();
    const full = { ...poly, points: Array.from({ length: MAX_AREA_VERTICES }, (_, i) => [i, 0]) };
    expect(withVertexInserted(full, 0, 1, 1)).toBeNull();
    expect(withVertexRemoved(poly, 0)).toBeNull();
    expect(withVertexRemoved(path, 0)).toBeNull();
    expect(withVertexRemoved({ ...path, points: [[0, 5], [5, 5], [10, 5]] }, 1)?.points).toEqual([[0, 5], [10, 5]]);
    expect(MAX_AREA_VERTICES).toBe(MAX_AREA_POINTS);
  });

  it("withWidth: paths and borders only, within the bounds; null drops it", () => {
    expect(withWidth(path, 3)?.width).toBe(3);
    expect(withWidth(border, MAX_AREA_WIDTH)?.width).toBe(MAX_AREA_WIDTH);
    expect(withWidth(path, null)).toEqual({ id: "r", terrain: "water", shape: "path", points: [[0, 5], [10, 5]] });
    expect(withWidth(path, MIN_AREA_WIDTH - 0.01)).toBeNull();
    expect(withWidth(poly, 2)).toBeNull();
  });

  it("the width handle sits half the width beside a path's first segment (a border's on its inner edge), and dragging it sets the width", () => {
    expect(widthHandle(path, 20)).toEqual([5, 6]);
    expect(widthHandle(border, 20)).toEqual([1, 10]);
    expect(widthHandle(poly, 20)).toBeNull();
    expect(widthAt(path, 5, 8)).toBe(6);
    expect(widthAt(path, 5, 2)).toBe(6);
    expect(widthAt(path, 5, 5)).toBe(MIN_AREA_WIDTH);
    expect(widthAt(border, 3, 7)).toBe(3);
    expect(widthAt(path, 5, 500)).toBe(MAX_AREA_WIDTH);
  });

  it("vertexInsertion: halfway after the picked point (a path's last point uses the side before), else on the longest side", () => {
    expect(vertexInsertion(poly, 0)).toEqual({ index: 1, x: 2, y: 0 });
    // The polygon's last point closes back to the first.
    expect(vertexInsertion(poly, 2)).toEqual({ index: 3, x: 2, y: 1 });
    expect(vertexInsertion(path, 1)).toEqual({ index: 1, x: 5, y: 5 });
    // Longest side of the triangle: (4, 2) -> (0, 0).
    expect(vertexInsertion(poly, null)).toEqual({ index: 3, x: 2, y: 1 });
    expect(vertexInsertion(border, null)).toBeNull();
  });

  it("new areas: a box makes a rectangle or the ellipse inside it; a polygon needs 3 corners", () => {
    expect(areaFromBox("rect", "sand", 5, 4, 2, 1)).toEqual({ terrain: "sand", shape: "rect", x: 2, y: 1, w: 3, h: 3 });
    expect(areaFromBox("ellipse", "water", 2, 1, 6, 3)).toEqual({ terrain: "water", shape: "ellipse", x: 4, y: 2, rx: 2, ry: 1 });
    expect(areaFromBox("rect", "sand", 1, 1, 1.2, 4)).toBeNull();
    expect(areaFromPoints("dirt", [[0, 0], [1, 0]])).toBeNull();
    expect(areaFromPoints("dirt", [[0, 0], [1, 0], [1, 1]])).toEqual({ terrain: "dirt", shape: "poly", points: [[0, 0], [1, 0], [1, 1]] });
  });

  it("applyAreaCall and the history: each MF3 call changes one area and its inverse puts it back", () => {
    const quad: CombatArea = { id: "q", terrain: "dirt", shape: "poly", points: [[0, 0], [2, 0], [2, 2], [0, 2]] };
    const areas = [poly, path, border, quad];
    const freshId = () => "x";
    const snap: Snapshot = { w: 20, h: 20, objects: [], walls: [], cells: [], textureCells: [], texturePalette: [], areas };
    const calls: Exclude<AreaCall, { fn: "resize" }>[] = [
      { fn: "insertVertex", areaId: "p", index: 1, x: 2, y: -1 },
      { fn: "removeVertex", areaId: "q", index: 2 },
      { fn: "width", areaId: "r", width: 4 },
      { fn: "width", areaId: "b", width: 2 },
    ];
    for (const call of calls) {
      const after = applyAreaCall(areas, call, freshId)!.areas;
      expect(after).not.toEqual(areas);
      const undo = inverseOf({ op: "area", call }, snap)!;
      let back = after;
      for (const i of undo) if (i.op === "area" && i.call.fn !== "resize") back = applyAreaCall(back, i.call, freshId)!.areas;
      expect(back).toEqual(areas);
    }
    // A new area's undo removes it by the history's name.
    expect(inverseOf({ op: "area", call: { fn: "insert", area: { ...poly, id: "new:7" }, index: 3 } }, snap)).toEqual([{ op: "area", call: { fn: "remove", areaId: "new:7" } }]);
  });
});
