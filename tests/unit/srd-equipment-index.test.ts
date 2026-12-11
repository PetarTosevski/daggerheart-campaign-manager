import { describe, expect, it } from "vitest";

import { ARMOR, WEAPONS, getArmor as barrelArmor, getWeapon as barrelWeapon } from "@/lib/srd";
import { getArmor, getWeapon } from "@/lib/srd/equipment-index";

// RD4b: derived.ts reads armor and weapons from the equipment leaf instead of the @/lib/srd barrel; both must find the
// same entry for every id (Tier 1 first), and nothing for an unknown one.
describe("equipment-index", () => {
  it("finds every weapon and armor the barrel finds", () => {
    for (const { id } of WEAPONS) expect(getWeapon(id), id).toBe(barrelWeapon(id));
    for (const { id } of ARMOR) expect(getArmor(id), id).toBe(barrelArmor(id));
  });

  it("finds nothing for an unknown id", () => {
    expect(getWeapon("no-such-weapon")).toBeUndefined();
    expect(getArmor("no-such-armor")).toBeUndefined();
  });
});
