// Sounds placed on a combat map (plan .omc/plans/audio-player-v2.yaml, tracer AV4): the falloff and the limits.
import { describe, expect, it } from "vitest";

import { clampSpotCentre, clampSpotRadius, DEFAULT_SPOT_RADIUS, nearestDistance, spotGain, tokenCentre } from "@/lib/domain/audio";

describe("placed sounds (AV4)", () => {
  it("falls in a straight line from full at the centre to silence at the radius", () => {
    expect(spotGain(0, 6)).toBe(1);
    expect(spotGain(1.5, 6)).toBeCloseTo(0.75);
    expect(spotGain(3, 6)).toBeCloseTo(0.5);
    expect(spotGain(6, 6)).toBe(0);
    expect(spotGain(20, 6)).toBe(0);
    expect(spotGain(Infinity, 6)).toBe(0);
    expect(spotGain(0, 0)).toBe(0);
  });

  it("measures from the nearest listener's token centre", () => {
    expect(tokenCentre({ x: 4, y: 7, size: 1 })).toEqual({ x: 4.5, y: 7.5 });
    expect(tokenCentre({ x: 4, y: 7, size: 3 })).toEqual({ x: 5.5, y: 8.5 });
    expect(nearestDistance({ x: 0, y: 0 }, [{ x: 30, y: 0 }, { x: 3, y: 4 }])).toBe(5);
    expect(nearestDistance({ x: 0, y: 0 }, [])).toBe(Infinity);
  });

  it("keeps the radius and the centre within their limits", () => {
    expect([0, 1, 7.26, 60, 61].map(clampSpotRadius)).toEqual([1, 1, 7.3, 60, 60]);
    expect(clampSpotRadius(NaN)).toBe(DEFAULT_SPOT_RADIUS);
    const map = { w: 30, h: 20 };
    expect(clampSpotCentre({ x: 12.345, y: 3 }, map)).toEqual({ x: 12.35, y: 3 });
    expect(clampSpotCentre({ x: -4, y: 99 }, map)).toEqual({ x: 0, y: 20 });
    expect(clampSpotCentre({ x: NaN, y: Infinity }, map)).toEqual({ x: 15, y: 10 });
  });
});
