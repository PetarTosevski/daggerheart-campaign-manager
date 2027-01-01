import { describe, expect, it } from "vitest";

import { parseUvtt, UVTT_MAX_LIGHTS, UVTT_MAX_RUNS } from "@/lib/domain/combat-map/uvtt";

const PNG = "iVBORw0KGgo=";
const pt = (x: number, y: number) => ({ x, y });
function file(patch: Record<string, unknown> = {}) {
  return JSON.stringify({
    format: 0.3,
    resolution: { map_origin: pt(0, 0), map_size: pt(20, 15), pixels_per_grid: 70 },
    line_of_sight: [[pt(1, 1), pt(5, 1), pt(5, 4)]],
    objects_line_of_sight: [[pt(8, 8), pt(9, 8)]],
    portals: [
      { position: pt(5, 5), bounds: [pt(5, 4.5), pt(5, 5.5)], closed: true },
      { position: pt(7, 1), bounds: [pt(6.5, 1), pt(7.5, 1)], closed: false },
    ],
    lights: [{ position: pt(2, 2), range: 4 }],
    image: PNG,
    ...patch,
  });
}
function parsed(patch?: Record<string, unknown>) {
  const result = parseUvtt(file(patch));
  if (!result.ok) throw new Error(result.message);
  return result.map;
}

describe("Universal VTT map files (UV1)", () => {
  it("reads the size, the grid, walls and doors", () => {
    const map = parsed();
    expect(map).toMatchObject({ w: 20, h: 15, pixelsPerGrid: 70, imageType: "image/png", walls: 2, doors: 2, skipped: 0, lights: [{ x: 2, y: 2, range: 4 }], lightsOverCap: 0, lightsUnread: 0 });
    expect(map.runs).toEqual([
      { kind: "door", points: [[5, 4.5], [5, 5.5]] },
      { kind: "door", points: [[6.5, 1], [7.5, 1]], open: true },
      { kind: "wall", points: [[1, 1], [5, 1], [5, 4]] },
      { kind: "wall", points: [[8, 8], [9, 8]] },
    ]);
  });

  it("moves points by the map's origin, clamps them onto the map and drops runs with no length", () => {
    const map = parsed({
      resolution: { map_origin: pt(2, 3), map_size: pt(20, 15), pixels_per_grid: 69.6 },
      line_of_sight: [[pt(3, 4), pt(30, 4)], [pt(4, 4), pt(4, 4)], [pt(5, 5)], "junk", [pt(1, 1), { x: "a", y: 2 }, pt(1.00004, 1)]],
      objects_line_of_sight: undefined,
      portals: [],
    });
    expect(map.pixelsPerGrid).toBe(70);
    expect(map.runs).toEqual([{ kind: "wall", points: [[1, 1], [20, 1]] }]);
  });

  it("cuts a run of more than 64 points into runs that share an end", () => {
    const line = Array.from({ length: 100 }, (_, i) => pt(i / 10, i % 2));
    const runs = parsed({ line_of_sight: [line], objects_line_of_sight: [], portals: [] }).runs;
    expect(runs.map((r) => r.points.length)).toEqual([64, 37]);
    expect(runs[1]!.points[0]).toEqual(runs[0]!.points[63]);
  });

  it("keeps at most 400 runs: every door, then the longest walls", () => {
    const line_of_sight = Array.from({ length: 450 }, (_, i) => [pt(0, 1), pt((i + 1) / 30, 1)]);
    const map = parsed({ line_of_sight, objects_line_of_sight: [] });
    expect(map.runs).toHaveLength(UVTT_MAX_RUNS);
    expect(map).toMatchObject({ doors: 2, walls: 398, skipped: 52 });
    expect(map.runs[2]!.points[1]![0]).toBe(15);
  });

  it("reads lights: moved by the origin, clamped and rounded like wall points, with the range in squares (UL1)", () => {
    const map = parsed({
      resolution: { map_origin: pt(2, 3), map_size: pt(20, 15), pixels_per_grid: 70 },
      lights: [
        { position: pt(6.25, 7.12345), range: 5.5, intensity: 1, color: "ffffaa", shadows: true },
        { position: pt(0, 99), range: 3 },
        { position: pt(5, 5) },
        { position: pt(5, 6), range: -1 },
        { position: pt(5, 7), range: 0 },
        { position: { x: "a", y: 1 }, range: 2 },
        "junk",
      ],
    });
    expect(map.lights).toEqual([
      { x: 4.25, y: 4.123, range: 5.5 },
      { x: 0, y: 15, range: 3 },
      { x: 3, y: 2, range: null },
      { x: 3, y: 3, range: null },
      { x: 3, y: 4, range: null },
    ]);
    expect(map).toMatchObject({ lightsOverCap: 0, lightsUnread: 2 });
    expect(parsed({ lights: undefined })).toMatchObject({ lights: [], lightsOverCap: 0, lightsUnread: 0 });
  });

  it("keeps as many lights as a map holds objects and counts the rest (UL1)", () => {
    const map = parsed({ lights: Array.from({ length: UVTT_MAX_LIGHTS + 7 }, (_, i) => ({ position: pt(i / 100, 1), range: 4 })) });
    expect(map.lights).toHaveLength(UVTT_MAX_LIGHTS);
    expect(map.lights[1]).toEqual({ x: 0.01, y: 1, range: 4 });
    expect(map.lightsOverCap).toBe(7);
  });

  it("refuses what it cannot use, with a plain message", () => {
    const message = (text: string) => {
      const result = parseUvtt(text);
      return result.ok ? "ok" : result.message;
    };
    expect(message("not json")).toMatch(/not a Universal VTT/);
    expect(message("[]")).toMatch(/not a Universal VTT/);
    expect(message(file({ resolution: { map_size: pt(0, 5), pixels_per_grid: 70 } }))).toMatch(/no usable size/);
    expect(message(file({ resolution: { map_size: pt(80, 40), pixels_per_grid: 70 } }))).toMatch(/80 × 40 squares/);
    expect(message(file({ image: "" }))).toMatch(/no PNG, JPEG or WebP/);
    expect(message(file({ image: "data:image/webp;base64,UklGRg==" }))).toBe("ok");
  });
});
