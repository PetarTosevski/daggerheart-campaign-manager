import { describe, expect, it } from "vitest";

import { neighbours, type Hex } from "@/lib/world/hex";
import { addRegionEncounter, generateRegion, nearestEchoes, rollEncounterEntries } from "@/lib/world/hex-crawl";
import { enclosedHexes, paintProblem, pieces, unpaintProblem } from "@/lib/world/hex-regions";

const at = (q: number, r: number): Hex => ({ q, r });
const CENTRE = at(0, 0);
const RING = neighbours(CENTRE);
/** Dice in order; throws when the list runs out. */
function dice(...values: number[]) {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error("out of dice");
    return values[i++]!;
  };
}

describe("region shapes (HF p.170; dcm-bxp.17 Q7)", () => {
  it("counts connected pieces", () => {
    expect(pieces([])).toBe(0);
    expect(pieces([at(0, 0), at(1, 0), at(2, 0)])).toBe(1);
    expect(pieces([at(0, 0), at(2, 0)])).toBe(2);
    expect(pieces(RING)).toBe(1);
  });

  it("finds the hexes a region encircles", () => {
    expect(enclosedHexes(RING)).toEqual([CENTRE]);
    expect(enclosedHexes(RING.slice(0, 5))).toEqual([]);
    expect(enclosedHexes([...RING, CENTRE])).toEqual([]);
  });

  it("refuses a hex that is not next to the region; a region's first hex goes anywhere", () => {
    expect(paintProblem(at(5, 5), [], () => true)).toBeNull();
    expect(paintProblem(at(1, 0), [at(0, 0)], () => true)).toBeNull();
    expect(paintProblem(at(2, 0), [at(0, 0)], () => true)).toMatch(/one piece/);
  });

  it("refuses the hex that closes a ring around an empty hex, and allows it around a painted one", () => {
    const open = RING.slice(0, 5);
    const last = RING[5]!;
    expect(paintProblem(last, open, () => true)).toMatch(/encircle an empty hex/);
    expect(paintProblem(last, open, () => false)).toBeNull();
    // Filling the hole of a ring that already exists is fine.
    expect(paintProblem(CENTRE, RING, () => true)).toBeNull();
  });

  it("refuses to take out a hex that splits the region or leaves a hole", () => {
    expect(unpaintProblem(at(1, 0), [at(0, 0), at(2, 0)], true)).toMatch(/split/);
    expect(unpaintProblem(at(2, 0), [at(0, 0), at(1, 0)], true)).toBeNull();
    expect(unpaintProblem(CENTRE, RING, true)).toMatch(/encircled/);
    // Repainted with another region, the middle hex is not empty.
    expect(unpaintProblem(CENTRE, RING, false)).toBeNull();
  });
});

describe("an Encounter-table 2 (HF p.171; dcm-bxp.17 Q2)", () => {
  it("rolls two more entries and rolls a further 2 again", () => {
    // 2, then 2 (again), 5, then 2 (again), 8.
    expect(rollEncounterEntries(dice(1, 1, 1, 1, 3, 2, 1, 1, 4, 4))).toEqual([
      { dice: [3, 2], total: 5, combine: true },
      { dice: [4, 4], total: 8, combine: true },
    ]);
    expect(rollEncounterEntries(dice(3, 3))).toEqual([{ dice: [3, 3], total: 6 }]);
  });

  it("a new region and another roll never store a 2", () => {
    // Habitat d20 5, size d12 3, encounter 2 -> 7 and 9, terrain d4 2, rumor d100 40 (the order `generateRegion` rolls in).
    const region = generateRegion(dice(5, 3, 1, 1, 4, 3, 5, 4, 2, 40), { id: 1, name: "Test", oneIsDouble: false, now: 1 });
    expect(region.encounters.map((e) => [e.total, e.combine, e.used])).toEqual([
      [7, true, false],
      [9, true, false],
    ]);
    const more = addRegionEncounter(region, dice(1, 1, 2, 2, 6, 6));
    expect(more.encounters.map((e) => e.total)).toEqual([7, 9, 4, 12]);
  });
});

describe("nearest Soul Echo sanctuaries (HF p.176; dcm-bxp.17 Q5)", () => {
  it("returns every sanctuary at the nearest distance, by marker id", () => {
    const s = (tokenId: number, q: number, r: number) => ({ tokenId, hex: at(q, r) });
    expect(nearestEchoes(at(0, 0), [])).toEqual([]);
    expect(nearestEchoes(at(0, 0), [s(3, 2, 0), s(1, 5, 0)]).map((x) => x.tokenId)).toEqual([3]);
    expect(nearestEchoes(at(0, 0), [s(3, 2, 0), s(2, -2, 0), s(1, 5, 0)]).map((x) => x.tokenId)).toEqual([2, 3]);
  });
});
