import { describe, expect, it } from "vitest";

import { paintMap, paintMapRect, prepareMap, type PaintOptions } from "../../src/lib/combat-map/painter";
import type { PaintSpec } from "../../src/lib/combat-map/raster";

// Terrain edge blending in the Classic painter (map editor ME9). jsdom has no canvas: a context that keeps the
// terrain image (putImageData) and ignores every vector call.

type Put = { data: Uint8ClampedArray; w: number; h: number; x: number; y: number };

function terrainPixels(paint: (ctx: CanvasRenderingContext2D) => void): Put {
  const puts: Put[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, prop) {
      if (typeof prop !== "string") return undefined;
      if (prop in target) return target[prop];
      if (prop === "createImageData") return (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
      if (prop === "putImageData") return (img: ImageData, x: number, y: number) => puts.push({ data: img.data, w: img.width, h: img.height, x, y });
      if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop: () => undefined });
      return () => undefined;
    },
    set(target, prop, value) {
      target[prop as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  paint(ctx);
  expect(puts).toHaveLength(1);
  return puts[0]!;
}

/**
 * How many `Math.*` calls `run` makes: its work, counted. The same on an idle and on a busy machine, unlike its time
 * (dcm-a47p).
 */
function mathCalls(run: () => void): number {
  const math = Math as unknown as Record<string, (...args: number[]) => number>;
  const names = ["floor", "min", "max", "abs", "hypot", "sqrt"];
  const originals = names.map((name) => math[name]!);
  let calls = 0;
  names.forEach((name, i) => {
    const original = originals[i]!;
    math[name] = (...args) => {
      calls++;
      return original(...args);
    };
  });
  try {
    run();
  } finally {
    names.forEach((name, i) => void (math[name] = originals[i]!));
  }
  return calls;
}

const OFF: PaintOptions = { grid: false, vignette: false };
const C = 24;

/** RGB of pixel (x, y) of a terrain image. */
const rgb = (p: Put, x: number, y: number) => {
  const i = ((y - p.y) * p.w + (x - p.x)) * 4;
  return [p.data[i]!, p.data[i + 1]!, p.data[i + 2]!];
};

const soft: PaintSpec = { w: 12, h: 8, seed: 7, base: "grass", areas: [{ terrain: "sand", shape: "rect", x: 6, y: 0, w: 6, h: 8 }] };

describe("Classic terrain edges blend (ME9)", () => {
  it("mixes two soft terrains along their edge, and only there", () => {
    const blended = terrainPixels((ctx) => paintMap(ctx, soft, { ...OFF, cell: C }));
    const hard = terrainPixels((ctx) => paintMap(ctx, soft, { ...OFF, cell: C, blendEdges: false }));
    let changed = 0;
    for (let y = 0; y < soft.h * C; y++)
      for (let x = 0; x < soft.w * C; x++) {
        const a = rgb(blended, x, y), b = rgb(hard, x, y);
        const differs = a.some((v, i) => v !== b[i]);
        // The edge band is 0.75 square either side of x = 6 squares: nothing outside it moves.
        if (differs) {
          changed++;
          expect(Math.abs(x / C - 6)).toBeLessThan(0.8);
        }
      }
    // A good share of the band (2 x 0.75 squares x 8 rows) is mixed.
    expect(changed).toBeGreaterThan(0.25 * 1.5 * C * soft.h * C);
  });

  it("a mixed pixel's colour lies between the two terrains' colours", () => {
    const blended = terrainPixels((ctx) => paintMap(ctx, soft, { ...OFF, cell: C }));
    const hard = terrainPixels((ctx) => paintMap(ctx, soft, { ...OFF, cell: C, blendEdges: false }));
    // Sand is brighter than grass: blending grass pixels with sand brightens them on average, and the reverse.
    let grassUp = 0, grassN = 0, sandDown = 0, sandN = 0;
    for (let y = 0; y < soft.h * C; y++)
      for (let x = Math.floor(5.2 * C); x < Math.ceil(6.8 * C); x++) {
        const a = rgb(blended, x, y), b = rgb(hard, x, y);
        const da = a[0]! + a[1]! + a[2]! - (b[0]! + b[1]! + b[2]!);
        if (da === 0) continue;
        if (b[2]! < 110) { grassUp += da; grassN++; } else { sandDown += da; sandN++; }
      }
    expect(grassN).toBeGreaterThan(0);
    expect(sandN).toBeGreaterThan(0);
    expect(grassUp / grassN).toBeGreaterThan(0);
    expect(sandDown / sandN).toBeLessThan(0);
  });

  it("walls, void and crisp terrains keep their hard, bevelled edges", () => {
    const walls: PaintSpec = {
      w: 10,
      h: 8,
      seed: 3,
      base: "grass",
      areas: [
        { terrain: "wall", shape: "rect", x: 0, y: 0, w: 3, h: 8 },
        { terrain: "void", shape: "rect", x: 7, y: 0, w: 3, h: 4 },
        { terrain: "wood", shape: "rect", x: 4, y: 2, w: 2, h: 3 },
      ],
    };
    const blended = terrainPixels((ctx) => paintMap(ctx, walls, { ...OFF, cell: C }));
    const hard = terrainPixels((ctx) => paintMap(ctx, walls, { ...OFF, cell: C, blendEdges: false }));
    expect(blended.data).toEqual(hard.data);
  });

  it("a dirty rectangle repaints exactly the pixels of the full paint", () => {
    const full = terrainPixels((ctx) => paintMap(ctx, soft, { ...OFF, cell: C }));
    const m = prepareMap(soft);
    const part = terrainPixels((ctx) => paintMapRect(ctx, m, { x: 4.5, y: 2, w: 3, h: 3 }, { ...OFF, cell: C }));
    for (let y = part.y; y < part.y + part.h; y++)
      for (let x = part.x; x < part.x + part.w; x++) expect(rgb(part, x, y)).toEqual(rgb(full, x, y));
  });

  it("costs little: a map that is all edges paints with under 1.4 x the work it takes without blending", () => {
    // Worst case: 1-square patches of grass, dirt and sand, so every pixel is an edge pixel.
    const terrains = ["grass", "dirt", "sand"] as const;
    const areas = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) areas.push({ terrain: terrains[(x * 7 + y * 3) % 3]!, shape: "rect", x, y, w: 1, h: 1 });
    const m = prepareMap({ w: 8, h: 8, seed: 11, base: "grass", areas });
    // Every noise sample, blend tap and clamp goes through Math.floor / min / max, so more taps or more noise per
    // pixel raise the count.
    const work = (blendEdges: boolean) =>
      mathCalls(() => void terrainPixels((ctx) => paintMapRect(ctx, m, { x: 0, y: 0, w: 8, h: 8 }, { ...OFF, cell: C, blendEdges })));
    const hard = work(false);
    const blended = work(true);
    expect(hard).toBeGreaterThan(8 * C * 8 * C);
    expect(blended).toBeGreaterThan(hard);
    // 1.28 x with the four taps of ME9; eight taps, or one noise sample per tap, cost 1.56 x.
    expect(blended).toBeLessThan(hard * 1.4);
  });
});
