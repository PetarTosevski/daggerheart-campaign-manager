/**
 * Map editor resize (RB16, bead dcm-5rhs.30, answer E5): a centre-anchored change by an odd number of squares puts the
 * extra column / row on the side the GM picks; the default stays right / below (the old behaviour).
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_ODD_SIDE, oddAxes, sidesFor } from "@/components/combat-map/editor/area-model";

const CENTRE = { col: 1, row: 1 } as const;

describe("oddAxes", () => {
  it("flags an axis only when it is centred and changes by an odd number", () => {
    expect(oddAxes(30, 20, 35, 23, CENTRE)).toEqual({ x: true, y: true });
    expect(oddAxes(30, 20, 36, 24, CENTRE)).toEqual({ x: false, y: false });
    expect(oddAxes(30, 20, 25, 20, CENTRE)).toEqual({ x: true, y: false });
    expect(oddAxes(30, 20, 35, 23, { col: 0, row: 2 })).toEqual({ x: false, y: false });
    expect(oddAxes(30, 20, 35, 23, { col: 1, row: 0 })).toEqual({ x: true, y: false });
  });
});

describe("sidesFor with the odd-square pick (E5)", () => {
  it("defaults to right / below, as before", () => {
    expect(DEFAULT_ODD_SIDE).toEqual({ x: "right", y: "below" });
    expect(sidesFor(30, 20, 35, 23, CENTRE)).toEqual({ left: 2, top: 1, right: 3, bottom: 2 });
    expect(sidesFor(30, 20, 35, 23, CENTRE, DEFAULT_ODD_SIDE)).toEqual({ left: 2, top: 1, right: 3, bottom: 2 });
  });

  it("puts the extra added square left / above when picked", () => {
    expect(sidesFor(30, 20, 35, 23, CENTRE, { x: "left", y: "above" })).toEqual({ left: 3, top: 2, right: 2, bottom: 1 });
    expect(sidesFor(30, 20, 35, 23, CENTRE, { x: "left", y: "below" })).toEqual({ left: 3, top: 1, right: 2, bottom: 2 });
  });

  it("takes the extra removed square from the picked side on a crop", () => {
    expect(sidesFor(30, 20, 25, 15, CENTRE)).toEqual({ left: -2, top: -2, right: -3, bottom: -3 });
    expect(sidesFor(30, 20, 25, 15, CENTRE, { x: "left", y: "above" })).toEqual({ left: -3, top: -3, right: -2, bottom: -2 });
  });

  it("ignores the pick on an even change and on a corner or edge anchor", () => {
    const pick = { x: "left", y: "above" } as const;
    expect(sidesFor(30, 20, 36, 24, CENTRE, pick)).toEqual({ left: 3, top: 2, right: 3, bottom: 2 });
    expect(sidesFor(30, 20, 35, 23, { col: 0, row: 0 }, pick)).toEqual({ left: 0, top: 0, right: 5, bottom: 3 });
    expect(sidesFor(30, 20, 35, 23, { col: 2, row: 2 }, pick)).toEqual({ left: 5, top: 3, right: 0, bottom: 0 });
  });
});
