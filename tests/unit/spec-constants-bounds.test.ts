import { describe, expect, it } from "vitest";

import { MAP_SIZES, MAX_MAP_H, MAX_MAP_W, MIN_MAP_H, MIN_MAP_W, assertMapSize } from "../../convex/lib/combatMaps";
import { MAP_SIZE_PRESETS } from "../../src/components/combat-map/maps/sizes";
import { imageMapSize } from "../../src/components/combat-map/map-view/grid";
import { generateFallbackLayout } from "../../src/lib/combat-map/fallback-layout";
import { MAP_H_MAX, MAP_H_MIN, MAP_W_MAX, MAP_W_MIN } from "../../src/lib/domain/combat-map/spec-constants";
import { clean, mapSpecSchema } from "../../src/lib/domain/combat-map/spec";

/** Map editor ME2b (dcm-5rhs.4): 64 x 64 squares reachable from every create path; one source for the bounds. */

describe("map size bounds", () => {
  it("the server's bounds are spec-constants' (12..64 x 10..64)", () => {
    expect({ MIN_MAP_W, MAX_MAP_W, MIN_MAP_H, MAX_MAP_H }).toEqual({ MIN_MAP_W: MAP_W_MIN, MAX_MAP_W: MAP_W_MAX, MIN_MAP_H: MAP_H_MIN, MAX_MAP_H: MAP_H_MAX });
    expect([MAP_W_MIN, MAP_W_MAX, MAP_H_MIN, MAP_H_MAX]).toEqual([12, 64, 10, 64]);
  });

  it("every preset is a valid size, Huge is 64 x 48, and the client's presets are the server's", () => {
    expect(MAP_SIZES.huge).toMatchObject({ w: 64, h: 48 });
    for (const size of Object.values(MAP_SIZES)) expect(() => assertMapSize(size.w, size.h)).not.toThrow();
    expect(MAP_SIZE_PRESETS.map(({ key, label, w, h }) => [key, { label, w, h }])).toEqual(Object.entries(MAP_SIZES));
  });

  it("the generator's spec keeps 64 x 64 and clamps past it", () => {
    const at = (w: number, h: number) => clean({ w, h, base: "grass", areas: [], objects: [] }, 1);
    expect(at(64, 64)).toMatchObject({ w: 64, h: 64 });
    expect(at(65, 100)).toMatchObject({ w: 64, h: 64 });
    expect(mapSpecSchema.safeParse(at(64, 64)).success).toBe(true);
  });

  it("an image grid reaches 64 x 64", () => {
    expect(imageMapSize({ width: 9000, height: 9000 }, { cell: 50, offsetX: 0, offsetY: 0 })).toEqual({ w: 64, h: 64 });
  });
});

describe("keyword layout at the largest sizes", () => {
  it("draws a Huge 64 x 48 layout that passes the spec schema", () => {
    for (const prompt of ["A forest clearing", "A dungeon of stone rooms", "A ship deck at sea", "A cavern"]) {
      const layout = generateFallbackLayout(prompt, { seed: 3, w: 64, h: 48 });
      expect(layout).toMatchObject({ w: 64, h: 48 });
      expect(mapSpecSchema.safeParse(clean(layout, 3)).success).toBe(true);
    }
  });

  it("clamps a requested size to the bounds", () => {
    expect(generateFallbackLayout("A road", { seed: 1, w: 100, h: 100 })).toMatchObject({ w: 64, h: 64 });
    expect(generateFallbackLayout("A road", { seed: 1, w: 2, h: 2 })).toMatchObject({ w: 12, h: 10 });
  });
});
