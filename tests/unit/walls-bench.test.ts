import { describe, expect, it } from "vitest";

import { buildMovementGrid } from "../../src/lib/domain/combat-map/movement";
import { createView, prepareMap, visibleSquares } from "../../src/lib/domain/combat-map/vision";
import { WALL_KINDS, type WallRun } from "../../src/lib/domain/combat-map/walls";

// Plan map-editor, tracer ME1 acceptance: a 64 x 64 map with 400 wall runs (64 points each) prepares in under 30 ms.

const SIZE = 64;

/** A small seeded generator (mulberry32), so the scene is the same every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 400 runs of 64 points: random walks of 0.5 to 2 squares per segment, kept inside the map, every kind mixed. */
function busyWalls(): WallRun[] {
  const random = rng(64);
  const runs: WallRun[] = [];
  for (let r = 0; r < 400; r++) {
    let x = random() * SIZE;
    let y = random() * SIZE;
    const points: number[][] = [[x, y]];
    for (let k = 1; k < 64; k++) {
      const angle = random() * Math.PI * 2;
      const len = 0.5 + random() * 1.5;
      x = Math.max(0, Math.min(SIZE, x + Math.cos(angle) * len));
      y = Math.max(0, Math.min(SIZE, y + Math.sin(angle) * len));
      points.push([x, y]);
    }
    runs.push({ kind: WALL_KINDS[r % WALL_KINDS.length], points, open: r % 12 === 1 ? true : null });
  }
  return runs;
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

/** The fastest of `runs` runs, in ms: a loaded host only adds time to a run. */
function bestMs(runs: number, run: () => void): number {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    run();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

// The limits are on counted work, which is the same on every machine; each is 1.3 to 1.6 x today's count. An index that
// tests every wall, or one more pass over the squares, goes over them. The times are printed, and only a time many times
// over the plan's 30 ms fails (work the count does not see, such as copying arrays): at a load of twice the
// cores the best run took 200 ms.
describe("walls benchmark (ME1)", () => {
  const walls = busyWalls();
  const input = { w: SIZE, h: SIZE, base: "grass", walls };

  it("a 64 x 64 map with 400 runs of 64 points prepares with little work per segment (planned: under 30 ms)", () => {
    const map = prepareMap(input);
    const segments = map.walls!.count;
    expect(segments).toBeGreaterThan(20000);
    // Each segment lies in the few squares it touches (0.5 to 2 squares long).
    expect(map.walls!.items.length / segments).toBeLessThan(4);
    expect(mathCalls(() => void prepareMap(input)) / segments).toBeLessThan(65); // 51

    const ms = bestMs(7, () => void prepareMap(input));
    console.info(`[ME1 bench] prepareMap 64x64, 400 runs x 64 points: best ${ms.toFixed(2)} ms`);
    expect(ms).toBeLessThan(1500);
  });

  it("the same walls: the movement grid and one viewer's full view test only the walls nearby", () => {
    const map = prepareMap(input);
    const grid = () => void buildMovementGrid(input);
    const view = () =>
      void visibleSquares(createView(map, { token: { x: 32, y: 32, size: 1, face: 0, side: "pc", characterId: "c1" }, characterId: "c1", instinct: 8 }, { phase: "High Sun" }));
    expect(mathCalls(grid)).toBeLessThan(3_000_000); // 1.97 million
    expect(mathCalls(view)).toBeLessThan(3_000_000); // 1.91 million

    const gridMs = bestMs(3, grid);
    const viewMs = bestMs(3, view);
    console.info(`[ME1 bench] buildMovementGrid ${gridMs.toFixed(2)} ms; one viewer's visibleSquares ${viewMs.toFixed(2)} ms`);
    expect(gridMs).toBeLessThan(1500);
    expect(viewMs).toBeLessThan(1500);
  });
});
