import { describe, expect, it } from "vitest";

import { adversariesFor } from "@/lib/domain/adversaries";
import { ADVERSARIES } from "@/lib/srd/adversaries";
import { ADVERSARY_INDEX } from "@/lib/srd/adversary-index";

// RD4b: the Adversaries route lists and counts from the light index and loads the full table only to open a stat block,
// so the index must be the table cut down, entry for entry (regenerate with `node scripts/srd/gen-adversary-index.mjs`).
const FIELDS = ["id", "name", "tier", "type", "hordePerHp", "motives", "difficulty", "hp", "stress", "source", "frameId", "page"] as const;

describe("ADVERSARY_INDEX", () => {
  it("is every adversary, in table order, with the list's fields and nothing else", () => {
    const cut = ADVERSARIES.map((def) => Object.fromEntries(FIELDS.filter((k) => def[k] !== undefined).map((k) => [k, def[k]])));
    expect(ADVERSARY_INDEX).toEqual(cut);
  });

  it("gives every campaign the same visible set as the table", () => {
    for (const hopeAndFear of [false, true]) {
      for (const frameId of [null, "witherwild", "reign-of-the-weredragon"]) {
        const ids = (list: readonly { id: string }[]) => list.map((d) => d.id);
        expect(ids(adversariesFor(ADVERSARY_INDEX, { hopeAndFear, frameId }))).toEqual(ids(adversariesFor(ADVERSARIES, { hopeAndFear, frameId })));
      }
    }
  });
});
