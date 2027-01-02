/** The edit overlay rings every object that blocks sight (solid red) or gives cover (dashed blue), on any map (R7). */
import { describe, expect, it } from "vitest";

import { drawOverlay } from "@/components/combat-map/editor/editor-layer";

import type { CombatMapLayout } from "../../convex/combatMaps";

/** The rings drawn: centre in squares and whether the line is dashed. */
function rings(source: "terrain" | "image") {
  const CELL = 10;
  const drawn: { x: number; y: number; dashed: boolean }[] = [];
  let dashed = false;
  const own: Record<string, unknown> = {
    setLineDash: (dash: number[]) => void (dashed = dash.length > 0),
    arc: (x: number, y: number) => void drawn.push({ x: x / CELL, y: y / CELL, dashed }),
  };
  const ctx = new Proxy(own, { get: (target, name) => (name in target ? target[name as string] : () => {}), set: () => true });
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const at = (kind: string, x: number, sight: string) => ({ _id: kind, kind, x, y: 2, r: 1, rot: 0, sight });
  const objects = [at("rock", 2, "block"), at("crate", 5, "cover"), at("campfire", 8, "none")];
  const layout = { _id: "m", w: 12, h: 10, source, objects } as unknown as CombatMapLayout;
  drawOverlay(canvas, { layout, walls: [], block: new Set(), selection: [], ghost: null, box: null, cell: CELL, u: 1, traitsOf: () => null });
  return drawn;
}

describe("sight outlines in Edit", () => {
  for (const source of ["terrain", "image"] as const) {
    it(`a ${source} map rings a blocker solid and cover dashed, and leaves the rest alone (dcm-p8b1.2)`, () => {
      expect(rings(source)).toEqual([
        { x: 2, y: 2, dashed: false },
        { x: 5, y: 2, dashed: true },
      ]);
    });
  }
});
