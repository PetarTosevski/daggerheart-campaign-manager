import { describe, expect, it } from "vitest";

import { fallbackDensity, generateFallbackLayout } from "../../src/lib/combat-map/fallback-layout";

// Map editor MF3 (dcm-5rhs.23): the keyword layout's counts follow the map's area, so a Huge map (64 x 48) is as full
// as a medium one (30 x 20) instead of sparse. Maps up to 30 x 20 keep the board's counts.

const count = (layout: ReturnType<typeof generateFallbackLayout>, kinds: readonly string[]) => layout.objects.filter((o) => kinds.includes(o.kind)).length;

describe("keyword layout density", () => {
  it("is 1 up to the board's 30 x 20 and the area ratio above it", () => {
    expect(fallbackDensity(22, 15)).toBe(1);
    expect(fallbackDensity(30, 20)).toBe(1);
    expect(fallbackDensity(64, 48)).toBeCloseTo(5.12);
  });

  it("a medium map is unchanged by the scaling (the same layout for a seed)", () => {
    const a = generateFallbackLayout("a forest clearing with rocks", { seed: 11, w: 30, h: 20 });
    const b = generateFallbackLayout("a forest clearing with rocks", { seed: 11, w: 30, h: 20 });
    expect(a).toEqual(b);
    expect(count(a, ["tree"])).toBeLessThanOrEqual(30);
  });

  it.each([
    ["a dense forest", ["tree", "bush", "rock"]],
    ["a dungeon with crypts", ["pillar", "rubble", "walltorch", "bones"]],
    ["a cavern with crystals", ["rock", "rubble", "crystal", "mushroom"]],
    ["a swamp", ["tree", "bush"]],
  ])("a Huge map of %s holds well over twice the medium map's objects, within the caps", (prompt, kinds) => {
    const medium = generateFallbackLayout(prompt, { seed: 5, w: 30, h: 20 });
    const huge = generateFallbackLayout(prompt, { seed: 5, w: 64, h: 48 });
    expect(count(huge, kinds)).toBeGreaterThan(2 * count(medium, kinds));
    expect(huge.objects.length).toBeLessThanOrEqual(300);
    expect(huge.areas.length).toBeLessThanOrEqual(150);
  });

  it("a Huge swamp has more pools and a Huge dungeon more rooms", () => {
    const pools = (l: ReturnType<typeof generateFallbackLayout>) => l.areas.filter((a) => a.terrain === "water" && a.shape === "ellipse").length;
    expect(pools(generateFallbackLayout("a swamp", { seed: 3, w: 64, h: 48 }))).toBeGreaterThan(pools(generateFallbackLayout("a swamp", { seed: 3, w: 30, h: 20 })));
    const rooms = (l: ReturnType<typeof generateFallbackLayout>) => l.areas.filter((a) => a.shape === "rect").length;
    expect(rooms(generateFallbackLayout("a dungeon", { seed: 3, w: 64, h: 48 }))).toBeGreaterThan(rooms(generateFallbackLayout("a dungeon", { seed: 3, w: 30, h: 20 })));
  });
});
