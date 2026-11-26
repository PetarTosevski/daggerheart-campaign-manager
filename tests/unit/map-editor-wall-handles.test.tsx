/**
 * Map editor walls (RB9, answer B7): the Walls tool's overlay draws a corner handle on every run, selected or not, in
 * every mode of the tool; the editor layer draws that overlay only while Walls is the tool (`toolOverlay`).
 */
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { toolOverlay } from "@/components/combat-map/editor/editor-layer";
import { EditorStateProvider, useEditor, type EditTool } from "@/components/combat-map/editor/editor-state";
import { useWallTool } from "@/components/combat-map/editor/wall-tools";
import { OPENING_KINDS, type WallMode } from "@/components/combat-map/editor/wall-model";

import type { Id } from "../../convex/_generated/dataModel";
import type { CombatMapLayout } from "../../convex/combatMaps";
import type { WallView } from "../../convex/lib/combatMapWalls";

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: () => {
    const run = async () => null;
    return Object.assign(run, { withOptimisticUpdate: () => run });
  },
}));

const CELL = 10;
const layout = { _id: "map1", w: 12, h: 10, source: "terrain", style: "classic", objects: [] } as unknown as CombatMapLayout;
const walls: WallView[] = [
  { _id: "w1" as WallView["_id"], kind: "wall", points: [[1, 1], [5, 1], [5, 4]] },
  { _id: "w2" as WallView["_id"], kind: "door", points: [[0, 6], [2, 6]] },
];

/** A 2D context that records where square handles are filled (centre, in squares). */
function recordingContext() {
  const handles: [number, number][] = [];
  const noop = () => {};
  const ctx = new Proxy(
    {
      fillRect: (x: number, y: number, w: number, h: number) => handles.push([(x + w / 2) / CELL, (y + h / 2) / CELL]),
    } as Record<string, unknown>,
    { get: (target, key) => (key in target ? target[key as string] : noop), set: () => true },
  );
  return { ctx: ctx as unknown as CanvasRenderingContext2D, handles };
}

function drawWith(mode: WallMode, selection: { type: "wall"; id: string }[] = []) {
  const wrapper = ({ children }: { children: ReactNode }) => <EditorStateProvider>{children}</EditorStateProvider>;
  const { result } = renderHook(
    () => ({
      editor: useEditor(),
      tool: useWallTool({
        campaignId: "c1" as Id<"campaigns">,
        layout,
        walls,
        selection,
        pxPerSquare: CELL,
        toSquares: (x, y) => ({ x: x / CELL, y: y / CELL }),
        select: () => {},
        redraw: () => {},
      }),
    }),
    { wrapper },
  );
  act(() => result.current.editor.setWall((s) => ({ ...s, mode })));
  expect(result.current.editor.wall.mode).toBe(mode);
  return result.current.tool;
}

const MODES: WallMode[] = ["draw", ...OPENING_KINDS, "edit"];

const EVERY_CORNER = [
  [1, 1],
  [5, 1],
  [5, 4],
  [0, 6],
  [2, 6],
];

describe("Walls tool corner handles (B7)", () => {
  for (const mode of MODES) {
    it(`${mode}: draws a handle on every corner of every run, none selected`, () => {
      const tool = drawWith(mode);
      const { ctx, handles } = recordingContext();
      tool.draw(ctx, CELL, 1);
      expect(handles).toEqual(EVERY_CORNER);
    });
  }

  it("draws them on unselected runs too when one run is selected", () => {
    const tool = drawWith("edit", [{ type: "wall", id: "w2" }]);
    const { ctx, handles } = recordingContext();
    tool.draw(ctx, CELL, 1);
    expect(handles).toEqual(EVERY_CORNER);
  });

  it("the editor layer draws the Walls overlay only while Walls is the tool", () => {
    const wall = drawWith("draw").draw;
    const area = () => {};
    const furnish = () => {};
    expect(toolOverlay("wall", { wall, area, furnish })).toBe(wall);
    const others: EditTool[] = ["pan", "select", "terrain", "object", "block", "eraseTerrain", "eraseBlock", "area", "furnish"];
    for (const t of others) expect(toolOverlay(t, { wall, area, furnish })).not.toBe(wall);
    expect(toolOverlay("select", { wall, area, furnish })).toBeNull();
  });
});
