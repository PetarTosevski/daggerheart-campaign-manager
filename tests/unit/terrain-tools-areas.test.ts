import { describe, expect, it, vi } from "vitest";

import type { CombatArea } from "../../convex/lib/validators/combatMaps";
import { applyAreaCall } from "../../src/components/combat-map/editor/area-model";
import {
  lineSquares,
  paintedAmong,
  paintLayoutCells,
  polygonSquares,
  RIVER_CHANNEL_MIN_WIDTH,
  shapeAreas,
  squareIndex,
  type ShapePoint,
} from "../../src/components/combat-map/editor/edit-model";
import { createHistoryRunner, createHistoryStore, stepOf, type Executor, type Intent, type Snapshot } from "../../src/components/combat-map/editor/history";
import { commitShape } from "../../src/components/combat-map/editor/terrain-tools";
import { CELL_TILE_ROWS, CELL_UNPAINTED, decodeCells, type CellTile } from "../../src/components/combat-map/map-view/cells";
import { rasterize } from "../../src/lib/combat-map/raster";
import { buildMovementGrid } from "../../src/lib/domain/combat-map/movement";

// Map editor MF4 (bead dcm-5rhs.19): a Terrain polygon or line (Path, River) is stored as a layout area through
// combatMapAreaEdit.insert, one undo step undone by remove; erasers, Block sight and textures stay painted squares.

const W = 16;
const H = 12;
const sorted = (a: readonly number[]) => [...a].sort((x, y) => x - y);
const RIVER: ShapePoint[] = [[0, 3], [8, 6], [16, 5]];
const POLY: ShapePoint[] = [[2, 2], [7, 2], [7, 7], [2, 7]];

/** The squares of `terrain` in a rasterized grid. */
function squaresOf(grid: string[][], terrain: string): number[] {
  const out: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (grid[y]![x] === terrain) out.push(squareIndex(x, y, W));
  return out;
}

const mockEdits = () => ({ paint: vi.fn(), paintTexture: vi.fn(), addAreas: vi.fn(() => []) });
const EMPTY = { w: W, h: H, cells: [] as CellTile[], textureCells: undefined };

describe("shapes stored as areas (MF4)", () => {
  it("a polygon is a poly area, a line a path area of the brush's width; too few points are nothing", () => {
    expect(shapeAreas("poly", POLY, 2, "stone")).toEqual([{ terrain: "stone", shape: "poly", points: POLY.map((p) => [...p]) }]);
    expect(shapeAreas("line", [[1, 1], [9, 1]], 2, "path")).toEqual([{ terrain: "path", shape: "path", points: [[1, 1], [9, 1]], width: 2 }]);
    expect(shapeAreas("poly", POLY.slice(0, 2), 2, "stone")).toEqual([]);
    expect(shapeAreas("line", [[1, 1]], 2, "path")).toEqual([]);
  });

  it("a River (water, 3 or wider) adds a deep-water channel two squares narrower on the same points; narrower water does not", () => {
    expect(RIVER_CHANNEL_MIN_WIDTH).toBe(3);
    const river = shapeAreas("line", RIVER, 3, "water");
    expect(river).toEqual([
      { terrain: "water", shape: "path", points: RIVER.map((p) => [...p]), width: 3 },
      { terrain: "deep", shape: "path", points: RIVER.map((p) => [...p]), width: 1 },
    ]);
    expect(shapeAreas("line", RIVER, 5, "water").map((a) => a.width)).toEqual([5, 3]);
    expect(shapeAreas("line", RIVER, 2, "water")).toHaveLength(1);
    expect(shapeAreas("line", RIVER, 4, "lava")).toHaveLength(1);
  });

  it("the area covers exactly the squares the shape tool previews, and movement reads one terrain per square", () => {
    const poly = shapeAreas("poly", POLY, 1, "stone");
    expect(sorted(squaresOf(rasterize({ w: W, h: H, base: "grass", areas: poly }), "stone"))).toEqual(sorted(polygonSquares(POLY, W, H)));
    const river = shapeAreas("line", RIVER, 3, "water");
    const grid = rasterize({ w: W, h: H, base: "grass", areas: river });
    const wet = [...squaresOf(grid, "water"), ...squaresOf(grid, "deep")];
    expect(sorted(wet)).toEqual(sorted(lineSquares(RIVER, 3, W, H)));
    // The channel is inside the river and is its own terrain: one value per square.
    const deep = squaresOf(grid, "deep");
    expect(deep.length).toBeGreaterThan(0);
    expect(sorted(deep)).toEqual(sorted(lineSquares(RIVER, 1, W, H)));
    expect(grid.flat()).toHaveLength(W * H);
    // Movement (D1, D2): water and deep water are difficult, square by square, exactly where the river is.
    const move = buildMovementGrid({ w: W, h: H, base: "grass", areas: river });
    const difficult = [...move.difficult].flatMap((d, i) => (d ? [i] : []));
    expect(sorted(difficult)).toEqual(sorted(wet));
  });

  it("only painted terrain or texture squares under the shape count as painted", () => {
    const cells = paintLayoutCells([], W, [squareIndex(3, 3, W), squareIndex(10, 10, W)], "sand");
    const tex = CELL_UNPAINTED.repeat(W * CELL_TILE_ROWS).split("");
    tex[squareIndex(4, 4, W)] = "A";
    const textureCells = [{ tile: 0, cells: tex.join("") }];
    const under = polygonSquares(POLY, W, H);
    expect(sorted(paintedAmong(under, cells, textureCells, W))).toEqual(sorted([squareIndex(3, 3, W), squareIndex(4, 4, W)]));
    expect(paintedAmong(under, [], undefined, W)).toEqual([]);
  });
});

describe("what a finished polygon or line sends (MF4)", () => {
  it("a terrain polygon or line is one area step named after the shape, erasing the painted squares under it", () => {
    const edits = mockEdits();
    const cells = paintLayoutCells([], W, [squareIndex(3, 3, W), squareIndex(15, 0, W)], "sand");
    commitShape(edits, "stone", "poly", POLY, 1, { ...EMPTY, cells });
    commitShape(edits, "water", "line", RIVER, 3, EMPTY);
    commitShape(edits, "path", "line", [[0, 1], [9, 1]], 2, EMPTY);
    commitShape(edits, "dirt", "line", [[0, 9], [9, 9]], 1, EMPTY);
    expect(edits.addAreas.mock.calls).toEqual([
      [shapeAreas("poly", POLY, 1, "stone"), "Polygon", [squareIndex(3, 3, W)]],
      [shapeAreas("line", RIVER, 3, "water"), "River", []],
      [shapeAreas("line", [[0, 1], [9, 1]], 2, "path"), "Path", []],
      [shapeAreas("line", [[0, 9], [9, 9]], 1, "dirt"), "Line", []],
    ]);
    expect(edits.paint).not.toHaveBeenCalled();
    expect(edits.paintTexture).not.toHaveBeenCalled();
  });

  it("erasers, Block sight and textures stay painted squares (one paintCells intent)", () => {
    const edits = mockEdits();
    commitShape(edits, "eraseTerrain", "poly", POLY, 1, EMPTY);
    commitShape(edits, "block", "line", RIVER, 2, EMPTY);
    commitShape(edits, "eraseBlock", "poly", POLY, 1, EMPTY);
    commitShape(edits, { layer: "texture", texture: { builtin: "moss" } }, "poly", POLY, 1, EMPTY);
    expect(edits.addAreas).not.toHaveBeenCalled();
    expect(edits.paint.mock.calls).toEqual([
      [polygonSquares(POLY, W, H), "eraseTerrain", "Polygon"],
      [lineSquares(RIVER, 2, W, H), "block", "Line"],
      [polygonSquares(POLY, W, H), "eraseBlock", "Polygon"],
    ]);
    expect(edits.paintTexture.mock.calls).toEqual([[polygonSquares(POLY, W, H), { builtin: "moss" }, "Polygon"]]);
  });

  it("a shape that covers no square sends nothing", () => {
    const edits = mockEdits();
    commitShape(edits, "stone", "poly", [[2, 2], [2.5, 2], [2.5, 2.5]], 1, EMPTY);
    expect(edits.addAreas).not.toHaveBeenCalled();
    expect(edits.paint).not.toHaveBeenCalled();
  });
});

describe("one undo step (MF4)", () => {
  it("a River is one step: undo removes both areas and repaints what it erased, redo puts them back", async () => {
    // A generated map with one area and a painted sand square the river crosses.
    let areas: CombatArea[] = [{ id: "a1", terrain: "stone", shape: "rect", x: 10, y: 8, w: 3, h: 3 }];
    const sand = squareIndex(8, 5, W);
    let cells: CellTile[] = paintLayoutCells([], W, [sand], "sand");
    const calls: string[] = [];
    const exec: Executor = async (intent, ids) => {
      if (intent.op === "paint" && typeof intent.paint === "string") {
        calls.push(`paint:${intent.paint}`);
        cells = paintLayoutCells(cells, W, intent.squares, intent.paint);
        return;
      }
      if (intent.op !== "area" || intent.call.fn === "resize") throw new Error("unexpected intent");
      const call = intent.call;
      calls.push(`area:${call.fn}`);
      // As the executor does: a `new:` name goes as "", and the server's number becomes its alias.
      const sent =
        call.fn === "insert"
          ? { ...call, area: { ...call.area, id: ids.resolve(call.area.id).startsWith("new:") ? "" : ids.resolve(call.area.id) } }
          : { ...call, areaId: ids.resolve(call.areaId) };
      const out = applyAreaCall(areas, sent, (list) => `a${list.length + 1}`);
      if (out === null) throw new Error("refused");
      areas = out.areas as CombatArea[];
      if (call.fn === "insert") ids.alias(call.area.id, out.areaId);
    };
    const snapshot = (): Snapshot => ({ w: W, h: H, objects: [], walls: [], cells, textureCells: [], texturePalette: [], areas });
    const terrainAt = () => rasterize({ w: W, h: H, base: "grass", areas }, 1, decodeCells(cells, W, H).paint);
    const before = { areas, terrain: terrainAt() };

    // What `useEditMutations().addAreas` records for commitShape's call.
    const river = shapeAreas("line", RIVER, 3, "water");
    const erase = paintedAmong(lineSquares(RIVER, 3, W, H), cells, undefined, W);
    expect(erase).toEqual([sand]);
    const intents: Intent[] = [
      ...river.map((area, i): Intent => ({ op: "area", call: { fn: "insert", area: { ...area, id: `new:mf4-${i}` }, index: areas.length + i } })),
      { op: "paint", squares: erase, paint: "eraseTerrain" },
    ];
    const store = createHistoryStore();
    const runner = createHistoryRunner(store, exec);
    await runner.perform("map1", stepOf("River", intents, snapshot()));
    expect(store.get().past).toHaveLength(1);
    expect(calls).toEqual(["area:insert", "area:insert", "paint:eraseTerrain"]);
    expect(areas.map((a) => [a.id, a.terrain])).toEqual([["a1", "stone"], ["a2", "water"], ["a3", "deep"]]);
    // The river shows where the sand was painted (and over the older stone area): one terrain per square.
    const after = terrainAt();
    expect(after[5]![8]).not.toBe("sand");
    expect(sorted([...squaresOf(after, "water"), ...squaresOf(after, "deep")])).toEqual(sorted(lineSquares(RIVER, 3, W, H)));

    calls.length = 0;
    await runner.undo();
    expect(calls).toEqual(["paint:sand", "area:remove", "area:remove"]);
    expect(areas).toEqual(before.areas);
    expect(terrainAt()).toEqual(before.terrain);

    await runner.redo();
    expect(areas.map((a) => a.terrain)).toEqual(["stone", "water", "deep"]);
    expect(terrainAt()).toEqual(after);
  });
});
