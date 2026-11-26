/**
 * Map editor terrain (RB12, bead dcm-5rhs.25, answers C3, C4, C6): the fill bucket stops at drawn walls that block
 * movement (a wall, a closed door, a window) and passes an open door; the River preset finishes as a water line with
 * its deep-water channel; a polygon or line being drawn is previewed whole up to the pointer.
 */
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { lineSquares, previewShapePoints, fillKeys, fillRegion, shapeSquares, squareIndex, type ShapePoint } from "@/components/combat-map/editor/edit-model";
import { EditorStateProvider, useEditor } from "@/components/combat-map/editor/editor-state";
import { commitShape, LINE_PRESETS, useTerrainStroke } from "@/components/combat-map/editor/terrain-tools";
import type { WallRun } from "@/lib/domain/combat-map/walls";

import type { CombatMapLayout } from "../../convex/combatMaps";
import type { CellTile } from "../../src/components/combat-map/map-view/cells";

const W = 6;
const H = 4;
const sorted = (a: readonly number[]) => [...a].sort((x, y) => x - y);
/** Every square of the plain grass map left of x = 3 (the fill from (0, 0) when a wall at x = 3 holds). */
const LEFT = sorted(Array.from({ length: H }, (_, y) => [0, 1, 2].map((x) => squareIndex(x, y, W))).flat());
const keys = fillKeys({ w: W, h: H, base: "grass", areas: [] }, undefined, undefined);
const fill = (walls: WallRun[]) => fillRegion(keys, 0.5, 0.5, W, H, walls);

/** A wall down x = 3 over y 0-2 and a one-square opening of `kind` below it (y 2-4): the map is cut in two. */
const cut = (opening: WallRun): WallRun[] => [{ kind: "wall", points: [[3, 0], [3, 2]] }, { ...opening, points: [[3, 2], [3, 4]] }];

describe("the fill bucket stops at drawn walls (C3)", () => {
  it("without walls it fills every touching square of the same terrain", () => {
    expect(fillRegion(keys, 0.5, 0.5, W, H)).toHaveLength(W * H);
    expect(fill([])).toHaveLength(W * H);
  });

  it("stops at a wall run across the map", () => {
    expect(fill([{ kind: "wall", points: [[3, 0], [3, 4]] }])).toEqual(LEFT);
  });

  it("stops at a closed door and a window of a wall run", () => {
    expect(fill(cut({ kind: "door", points: [] }))).toEqual(LEFT);
    expect(fill(cut({ kind: "door", points: [], open: false }))).toEqual(LEFT);
    expect(fill(cut({ kind: "window", points: [] }))).toEqual(LEFT);
  });

  it("passes an open door", () => {
    expect(fill(cut({ kind: "door", points: [], open: true }))).toHaveLength(W * H);
  });

  it("other kinds as movement reads them: secret doors and one-way walls stop it, a low wall does not", () => {
    expect(fill(cut({ kind: "secret", points: [] }))).toEqual(LEFT);
    expect(fill(cut({ kind: "secret", points: [], revealed: true }))).toEqual(LEFT);
    expect(fill(cut({ kind: "secret", points: [], revealed: true, open: true }))).toHaveLength(W * H);
    expect(fill(cut({ kind: "oneway", points: [] }))).toEqual(LEFT);
    expect(fill(cut({ kind: "low", points: [] }))).toHaveLength(W * H);
  });

  it("goes round the end of a wall that does not close the region", () => {
    expect(fill([{ kind: "wall", points: [[3, 0], [3, 3]] }])).toHaveLength(W * H);
  });

  it("still stops at a different terrain", () => {
    const split = fillKeys({ w: W, h: H, base: "grass", areas: [{ terrain: "stone", shape: "rect", x: 3, y: 0, w: 3, h: 4 }] }, undefined, undefined);
    expect(fillRegion(split, 0.5, 0.5, W, H, [])).toEqual(LEFT);
  });
});

describe("the River preset adds the deep-water channel (C4)", () => {
  const RIVER: ShapePoint[] = [[0, 3], [8, 6], [16, 5]];

  it("finishes as a water line with a deep channel two squares narrower, like any 3+ wide water line", () => {
    const preset = LINE_PRESETS.find((p) => p.label === "River")!;
    const edits = { paint: vi.fn(), paintTexture: vi.fn(), addAreas: vi.fn(() => []) };
    commitShape(edits, preset.terrain, "line", RIVER, preset.width, { w: 16, h: 12, cells: [] as CellTile[], textureCells: undefined });
    expect(edits.paint).not.toHaveBeenCalled();
    expect(edits.addAreas).toHaveBeenCalledTimes(1);
    const [areas, label] = edits.addAreas.mock.calls[0] as unknown as [{ terrain: string; width: number }[], string];
    expect(label).toBe("River");
    expect(areas.map((a) => [a.terrain, a.width])).toEqual([
      ["water", preset.width],
      ["deep", preset.width - 2],
    ]);
  });

  it("the Path preset gets no channel", () => {
    const preset = LINE_PRESETS.find((p) => p.label === "Path")!;
    const edits = { paint: vi.fn(), paintTexture: vi.fn(), addAreas: vi.fn(() => []) };
    commitShape(edits, preset.terrain, "line", RIVER, preset.width, { w: 16, h: 12, cells: [] as CellTile[], textureCells: undefined });
    const [areas] = edits.addAreas.mock.calls[0] as unknown as [{ terrain: string }[]];
    expect(areas.map((a) => a.terrain)).toEqual(["path"]);
  });
});

describe("the shape preview follows the pointer (C6)", () => {
  it("adds the pointer as the next point, except with nothing drawn, no pointer, on the last point or when full", () => {
    const pts: ShapePoint[] = [[1, 1], [4, 1]];
    expect(previewShapePoints(pts, [4, 4])).toEqual([[1, 1], [4, 1], [4, 4]]);
    expect(previewShapePoints(pts, null)).toBe(pts);
    expect(previewShapePoints(pts, [4, 1])).toBe(pts);
    expect(previewShapePoints([], [4, 4])).toEqual([]);
    const full = Array.from({ length: 64 }, (_, i): ShapePoint => [i % 8, Math.floor(i / 8)]);
    expect(previewShapePoints(full, [0.5, 0.5])).toBe(full);
  });

  const CELL = 10;
  const MW = 16;
  const MH = 12;
  const layout = { _id: "map1", w: MW, h: MH, base: "grass", areas: [], cells: [], objects: [], source: "terrain" } as unknown as CombatMapLayout;

  /** A 2D context recording the squares filled, by colour. */
  function recordingCanvas() {
    const fills = new Map<string, Set<number>>();
    let style = "";
    const noop = () => {};
    const target: Record<string, unknown> = {
      fillRect: (x: number, y: number) => {
        const set = fills.get(style) ?? new Set<number>();
        set.add(squareIndex(Math.round(x / CELL), Math.round(y / CELL), MW));
        fills.set(style, set);
      },
    };
    const ctx = new Proxy(target, {
      get: (t, key) => (key in t ? t[key as string] : noop),
      set: (t, key, value) => {
        if (key === "fillStyle") style = String(value);
        return true;
      },
    });
    const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement;
    return { canvas, fills, clear: () => fills.clear() };
  }

  function harness(shape: "poly" | "line", points: ShapePoint[], terrain: "stone" | "water", brush: 1 | 2 | 3) {
    const rec = recordingCanvas();
    const ref = { current: rec.canvas };
    const edits = { paint: vi.fn(), paintTexture: vi.fn(), addAreas: vi.fn(() => []) };
    let pending: ((c: HTMLCanvasElement) => void) | null = null;
    const wrapper = ({ children }: { children: ReactNode }) => <EditorStateProvider>{children}</EditorStateProvider>;
    const { result } = renderHook(
      () => {
        const editor = useEditor();
        const stroke = useTerrainStroke({
          tool: "terrain",
          editor,
          edits: edits as never,
          layout,
          cells: { paint: {} },
          spritesActive: false,
          canvas: ref,
          cell: CELL,
          u: 1,
          redraw: () => {
            rec.clear();
            pending?.(rec.canvas);
          },
        });
        pending = stroke.drawPending;
        return { editor, stroke };
      },
      { wrapper },
    );
    act(() => {
      result.current.editor.setTerrain(terrain);
      result.current.editor.setBrush(brush);
      result.current.editor.setPaintMode({ brushKind: "square", shape, points });
    });
    return { result, rec };
  }

  /** Every square the preview filled, whatever the colour. */
  const filled = (fills: Map<string, Set<number>>) => sorted([...new Set([...fills.values()].flatMap((s) => [...s]))]);

  it("a polygon: the filled polygon through the pointer, moving with it", () => {
    const pts: ShapePoint[] = [[2, 2], [10, 2], [10, 9]];
    const { result, rec } = harness("poly", pts, "stone", 1);
    act(() => result.current.stroke.hover({ x: 2.1, y: 9.2 }));
    expect(filled(rec.fills)).toEqual(sorted(shapeSquares("poly", [...pts, [2, 9]], 1, MW, MH)));
    act(() => result.current.stroke.hover({ x: 4, y: 11 }));
    expect(filled(rec.fills)).toEqual(sorted(shapeSquares("poly", [...pts, [4, 11]], 1, MW, MH)));
    // Off the map: just the corners drawn so far.
    act(() => result.current.stroke.hover(null));
    expect(filled(rec.fills)).toEqual(sorted(shapeSquares("poly", pts, 1, MW, MH)));
  });

  it("a polygon with two corners: a press-and-drag moves the preview too", () => {
    const pts: ShapePoint[] = [[2, 2], [10, 2]];
    const { result, rec } = harness("poly", pts, "stone", 1);
    act(() => result.current.stroke.onStroke("start", { x: 3, y: 3 }));
    act(() => result.current.stroke.onStroke("add", { x: 6, y: 10 }));
    expect(filled(rec.fills)).toEqual(sorted(shapeSquares("poly", [...pts, [6, 10]], 1, MW, MH)));
  });

  it("a line (a path): the full-width line to the pointer", () => {
    const pts: ShapePoint[] = [[1, 1]];
    const { result, rec } = harness("line", pts, "stone", 2);
    act(() => result.current.stroke.hover({ x: 12, y: 6 }));
    expect(filled(rec.fills)).toEqual(sorted(lineSquares([[1, 1], [12, 6]], 2, MW, MH)));
    act(() => result.current.stroke.hover({ x: 1, y: 10 }));
    expect(filled(rec.fills)).toEqual(sorted(lineSquares([[1, 1], [1, 10]], 2, MW, MH)));
  });

  it("a river: the full-width water line with its deep channel, to the pointer", () => {
    const pts: ShapePoint[] = [[0, 3], [8, 6]];
    const { result, rec } = harness("line", pts, "water", 3);
    act(() => result.current.stroke.hover({ x: 16, y: 5 }));
    const all = [...pts, [16, 5] as ShapePoint];
    expect(filled(rec.fills)).toEqual(sorted(lineSquares(all, 3, MW, MH)));
    expect(sorted([...(rec.fills.get("rgba(34,80,140,0.45)") ?? [])])).toEqual(sorted(lineSquares(all, 1, MW, MH)));
  });
});
