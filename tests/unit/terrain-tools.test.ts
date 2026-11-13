import { describe, expect, it, vi } from "vitest";

import {
  brushSegment,
  brushSquares,
  fillKeys,
  fillRegion,
  lineSquares,
  MAX_SHAPE_POINTS,
  paintLayoutCells,
  polygonSquares,
  rectSquares,
  shapePoint,
  shapeSquares,
  shapeTap,
  squareIndex,
  type ShapePoint,
} from "../../src/components/combat-map/editor/edit-model";
import { createHistoryRunner, createHistoryStore, stepOf, type Executor, type Snapshot } from "../../src/components/combat-map/editor/history";
import { commitPaint, paintFor, shapeFor } from "../../src/components/combat-map/editor/terrain-tools";
import { CELL_TILE_ROWS, CELL_UNPAINTED, codeOfTerrain, decodeCells, type CellTile } from "../../src/components/combat-map/map-view/cells";
import { rasterize, type PaintArea } from "../../src/lib/combat-map/raster";
import type { Terrain } from "../../src/lib/domain/combat-map/spec";

const W = 12;
const H = 10;
const xy = (s: number, w = W) => [s % w, Math.floor(s / w)] as const;
const sorted = (a: readonly number[]) => [...a].sort((x, y) => x - y);

/** The squares an area covers by the painter's own rasterizer (the generator's rule). */
function rasterSquares(area: PaintArea, w = W, h = H): number[] {
  const g = rasterize({ w, h, base: "void", areas: [area] });
  const out: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (g[y]![x] === area.terrain) out.push(squareIndex(x, y, w));
  return out;
}

describe("brushes (ME9)", () => {
  it("the square brush is the board's n x n, clipped to the map", () => {
    expect(brushSquares(5.3, 4.8, 1, W, H)).toEqual([squareIndex(5, 4, W)]);
    expect(brushSquares(5.3, 4.8, 2, W, H)).toHaveLength(4);
    expect(brushSquares(5.3, 4.8, 3, W, H)).toHaveLength(9);
    expect(brushSquares(5.3, 4.8, 5, W, H)).toHaveLength(25);
    expect(brushSquares(0.2, 0.2, 5, W, H)).toHaveLength(9); // only the 3 x 3 inside the corner
  });

  it("the round brush of radius n is a disc 2n - 1 squares across", () => {
    const counts = [1, 2, 3, 4, 5].map((r) => brushSquares(6.5, 5.5, r, 20, 20, "round").length);
    expect(counts).toEqual([1, 9, 21, 37, 69]);
    for (const r of [1, 2, 3, 4, 5]) {
      for (const s of brushSquares(6.5, 5.5, r, 20, 20, "round")) {
        const [x, y] = xy(s, 20);
        expect(Math.hypot(x - 6, y - 5)).toBeLessThanOrEqual(r - 0.5);
      }
    }
  });

  it("the soft brush keeps a solid core, adds a ragged rim and is the same for the same seed", () => {
    const at = (seed: number) => sorted(brushSquares(10.5, 10.5, 4, 21, 21, "soft", seed));
    const core = brushSquares(10.5, 10.5, 3, 21, 21, "round"); // within 2.5 < 4 - 1
    for (const seed of [1, 2, 3]) {
      const sq = at(seed);
      for (const s of core) expect(sq).toContain(s);
      for (const s of sq) {
        const [x, y] = xy(s, 21);
        expect(Math.hypot(x - 10, y - 10)).toBeLessThanOrEqual(4.5);
      }
      // Ragged: not the full disc of the outer rim, more than the core.
      expect(sq.length).toBeGreaterThan(brushSquares(10.5, 10.5, 3.5, 21, 21, "round").length);
      expect(sq.length).toBeLessThan(brushSquares(10.5, 10.5, 5, 21, 21, "round").length);
      expect(at(seed)).toEqual(sq);
    }
    expect(at(1)).not.toEqual(at(2));
    expect(brushSquares(0, 0, 3, W, H, "soft", 7).every((s) => s >= 0 && s < W * H)).toBe(true);
  });

  it("a fast drag stamps the brush along the way: no gaps", () => {
    const squares = brushSegment({ x: 0.5, y: 0.5 }, { x: 11.5, y: 0.5 }, 1, W, H);
    // The start square was stamped by the previous step; every square after it is covered.
    expect(sorted(squares)).toEqual([...Array(12).keys()].slice(1));
    expect(brushSegment(null, { x: 3.5, y: 3.5 }, 2, W, H, "round")).toEqual(sorted(brushSquares(3.5, 3.5, 2, W, H, "round")));
  });
});

describe("shapes (ME9)", () => {
  it("a rectangle covers the squares between both corners, either way round, inside the map", () => {
    expect(sorted(rectSquares(1.2, 1.7, 3.9, 2.1, W, H))).toEqual([13, 14, 15, 25, 26, 27]);
    expect(sorted(rectSquares(3.9, 2.1, 1.2, 1.7, W, H))).toEqual([13, 14, 15, 25, 26, 27]);
    expect(rectSquares(-5, -5, 50, 50, W, H)).toHaveLength(W * H);
  });

  it("a polygon covers what the generator's poly area covers", () => {
    const tri: ShapePoint[] = [[1, 1], [9, 2], [4, 8]];
    expect(sorted(polygonSquares(tri, W, H))).toEqual(rasterSquares({ terrain: "dirt", shape: "poly", points: tri }));
    expect(polygonSquares(tri, W, H).length).toBeGreaterThan(10);
    expect(polygonSquares(tri.slice(0, 2), W, H)).toEqual([]);
  });

  it("a line (path, river) covers what the generator's path area of that width covers", () => {
    const pts: ShapePoint[] = [[0, 5], [6, 2.5], [12, 6]];
    for (const width of [1, 2, 3, 5]) {
      expect(sorted(lineSquares(pts, width, W, H))).toEqual(rasterSquares({ terrain: "water", shape: "path", points: pts, width }));
    }
    expect(lineSquares(pts, 3, W, H).length).toBeGreaterThan(lineSquares(pts, 1, W, H).length);
    expect(lineSquares([[1, 1]], 2, W, H)).toEqual([]);
    expect(shapeSquares("line", pts, 2, W, H)).toEqual(lineSquares(pts, 2, W, H));
    expect(shapeSquares("poly", pts, 2, W, H)).toEqual(polygonSquares(pts, W, H));
  });

  it("points snap to half squares inside the map", () => {
    expect(shapePoint(3.26, 4.74, W, H)).toEqual([3.5, 4.5]);
    expect(shapePoint(-2, 99, W, H)).toEqual([0, H]);
  });

  it("a quick second tap on the last point or a tap on the first corner finishes; too few points never do", () => {
    const tri: ShapePoint[] = [[1, 1], [5, 1], [3, 4]];
    expect(shapeTap("poly", tri, [6, 6], 1000, 900)).toBe("add");
    expect(shapeTap("poly", tri, [3, 4], 1000, 800)).toBe("finish");
    expect(shapeTap("poly", tri, [3, 4], 2000, 800)).toBe("ignore");
    expect(shapeTap("poly", tri, [1, 1.5], 5000, 800)).toBe("finish");
    expect(shapeTap("poly", tri.slice(0, 2), [5, 1], 1000, 900)).toBe("ignore");
    expect(shapeTap("poly", tri.slice(0, 2), [1, 1], 1000, 900)).toBe("add");
    expect(shapeTap("line", tri.slice(0, 2), [5, 1], 1000, 900)).toBe("finish");
    expect(shapeTap("line", tri.slice(0, 1), [1, 1], 1000, 900)).toBe("ignore");
    // A line does not close on its first point.
    expect(shapeTap("line", tri, [1, 1], 1000, 900)).toBe("add");
    const full: ShapePoint[] = Array.from({ length: MAX_SHAPE_POINTS }, (_, i) => [i % 10, Math.floor(i / 10)] as const);
    expect(shapeTap("line", full, [11, 9], 1000, 900)).toBe("ignore");
  });
});

describe("fill bucket (ME9)", () => {
  const layout = { w: W, h: H, base: "grass", areas: [{ terrain: "dirt", shape: "rect", x: 2, y: 2, w: 4, h: 3 }] };

  it("fills the 4-connected squares of the same terrain (areas plus painted squares)", () => {
    const keys = fillKeys(layout, undefined, undefined);
    const dirt = fillRegion(keys, 3.5, 3.5, W, H);
    expect(dirt).toEqual(rasterSquares({ terrain: "dirt", shape: "rect", x: 2, y: 2, w: 4, h: 3 }));
    // A painted stone square splits the dirt; diagonal neighbours do not connect.
    const painted = { "4,2": "stone", "4,3": "stone", "4,4": "stone" };
    const split = fillRegion(fillKeys(layout, painted, undefined), 3.5, 3.5, W, H);
    expect(split.every((s) => xy(s)[0] < 4)).toBe(true);
    expect(fillRegion(fillKeys(layout, { "1,1": "dirt" }, undefined), 1.5, 1.5, W, H)).toEqual([squareIndex(1, 1, W)]);
    expect(fillRegion(keys, 0.5, 0.5, W, H)).toHaveLength(W * H - dirt.length);
    expect(fillRegion(keys, -1, 2, W, H)).toEqual([]);
  });

  it("a painted texture is its own region on a Sprites map", () => {
    const row = CELL_UNPAINTED.repeat(W * CELL_TILE_ROWS).split("");
    row[squareIndex(0, 0, W)] = "A";
    row[squareIndex(1, 0, W)] = "A";
    const keys = fillKeys(layout, undefined, [{ tile: 0, cells: row.join("") }]);
    expect(fillRegion(keys, 0.5, 0.5, W, H)).toEqual([0, 1]);
    expect(fillRegion(keys, 0.5, 1.5, W, H)).not.toContain(0);
  });

  it("only Terrain fills; other paint tools fall back to the brush", () => {
    expect(shapeFor("terrain", "fill")).toBe("fill");
    expect(shapeFor("block", "fill")).toBe("brush");
    expect(shapeFor("eraseTerrain", "rect")).toBe("rect");
  });
});

describe("a fill or shape is one intent and one undo step (ME9)", () => {
  it("sends every square in one paint call named after the shape", () => {
    const edits = { paint: vi.fn(), paintTexture: vi.fn() };
    commitPaint(edits, "water", [1, 2, 3], "line");
    commitPaint(edits, "dirt", [4], "fill");
    commitPaint(edits, "block", [5, 6], "rect");
    commitPaint(edits, { layer: "texture", texture: { builtin: "moss" } }, [7, 8], "poly");
    commitPaint(edits, "dirt", [], "fill");
    expect(edits.paint.mock.calls).toEqual([
      [[1, 2, 3], "water", "River"],
      [[4], "dirt", "Fill"],
      [[5, 6], "block", "Rectangle"],
    ]);
    expect(edits.paintTexture.mock.calls).toEqual([[[7, 8], { builtin: "moss" }, "Polygon"]]);
    expect(paintFor("terrain", { terrain: "sand", texture: { builtin: "moss" } }, false)).toBe("sand");
    expect(paintFor("terrain", { terrain: "sand", texture: { builtin: "moss" } }, true)).toEqual({ layer: "texture", texture: { builtin: "moss" } });
    expect(paintFor("eraseBlock", { terrain: "sand", texture: null }, true)).toBe("eraseBlock");
  });

  it("the history records a fill as one step; undo restores every square and redo repaints it", async () => {
    // A map of grass with a painted stone patch; the fill paints the grass region dirt.
    let cells: CellTile[] = paintLayoutCells([], W, [squareIndex(5, 5, W), squareIndex(6, 5, W)], "stone");
    const calls: string[] = [];
    const exec: Executor = async (intent) => {
      calls.push(intent.op);
      if (intent.op !== "paint" || typeof intent.paint !== "string") throw new Error("unexpected intent");
      cells = paintLayoutCells(cells, W, intent.squares, intent.paint);
    };
    const snapshot = (): Snapshot => ({ w: W, h: H, objects: [], walls: [], cells, textureCells: [], texturePalette: [] });
    const terrainAt = () => {
      const paint = decodeCells(cells, W, H).paint;
      return rasterize({ w: W, h: H, base: "grass" }, 1, paint).map((row) => row.join(","));
    };
    const store = createHistoryStore();
    const runner = createHistoryRunner(store, exec);
    const before = terrainAt();
    const region = fillRegion(fillKeys({ w: W, h: H, base: "grass" }, decodeCells(cells, W, H).paint, undefined), 0.5, 0.5, W, H);
    expect(region).toHaveLength(W * H - 2);
    await runner.perform("map1", stepOf("Fill", [{ op: "paint", squares: region, paint: "dirt" }], snapshot()));
    expect(calls).toEqual(["paint"]);
    expect(store.get().past).toHaveLength(1);
    // Movement and vision read one terrain per square: the filled squares are dirt, the stone stays.
    const filled = rasterize({ w: W, h: H, base: "grass" }, 1, decodeCells(cells, W, H).paint);
    expect(filled.flat().filter((t) => t === "dirt")).toHaveLength(region.length);
    expect(filled[5]![5]).toBe("stone");
    await runner.undo();
    expect(terrainAt()).toEqual(before);
    expect(decodeCells(cells, W, H).paint).toEqual({ "5,5": "stone", "6,5": "stone" });
    await runner.redo();
    expect(rasterize({ w: W, h: H, base: "grass" }, 1, decodeCells(cells, W, H).paint).flat().filter((t) => t === "dirt")).toHaveLength(region.length);
  });

  it("a line painted as a river writes water on exactly its squares, one code per square", () => {
    const squares = lineSquares([[0, 2], [12, 7]], 3, W, H);
    const cells = paintLayoutCells([], W, squares, "water");
    const paint = decodeCells(cells, W, H).paint;
    expect(Object.keys(paint)).toHaveLength(squares.length);
    expect(new Set(Object.values(paint))).toEqual(new Set<Terrain>(["water"]));
    expect(cells.every((t) => t.cells.length === CELL_TILE_ROWS * W && [...t.cells].every((c) => c === CELL_UNPAINTED || c === codeOfTerrain("water")))).toBe(true);
  });
});
