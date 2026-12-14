import { describe, expect, it } from "vitest";

import { derivedDefense } from "@/lib/domain/characters/derived";
import { assertEquipment, besideItemIds, weaponDamageProblem, type EquipmentSheet } from "@/lib/equipment-rules";
import { RuleError } from "@/lib/errors/app-error";
import { buildOverlay } from "@/lib/homebrew/overlay";
import { HOMEBREW_SCHEMA_VERSION, type HomebrewArmorRow, type HomebrewWeaponRow } from "@/lib/homebrew/types";
import { sheetFromImport } from "@/lib/import/sheet";

const bard: EquipmentSheet = { level: 1, classId: "bard", subclassId: "troubadour", primaryWeaponId: "rapier", armorId: "gambeson-armor" };

function codeOf(run: () => void): string | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof RuleError) return error.code;
    throw error;
  }
}

describe("assertEquipment (one source for the server and the photo import)", () => {
  it("accepts a legal loadout", () => {
    expect(codeOf(() => assertEquipment(bard, false))).toBeNull();
    expect(codeOf(() => assertEquipment({ ...bard, secondaryWeaponId: "small-dagger" }, false))).toBeNull();
  });

  it("refuses a weapon above the character's tier, and allows it once the tier is reached (CB 109)", () => {
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "improved-broadsword" }, false))).toBe("INVALID");
    expect(codeOf(() => assertEquipment({ ...bard, level: 2, primaryWeaponId: "improved-broadsword" }, false))).toBeNull();
  });

  it("refuses a secondary with a two-handed primary, and a barehanded primary with any other weapon", () => {
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "battleaxe", secondaryWeaponId: "small-dagger" }, false))).toBe("INVALID");
    const brawler = { ...bard, classId: "brawler", subclassId: "juggernaut", primaryWeaponId: "brawler-s-strike", secondaryWeaponId: "small-dagger" };
    expect(codeOf(() => assertEquipment(brawler, true))).toBe("INVALID");
  });

  it("refuses Hope & Fear items when the campaign doesn't use them, and another class's weapon", () => {
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "katana" }, false))).toBe("INVALID");
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "katana" }, true))).toBeNull();
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "brawler-s-strike" }, true))).toBe("INVALID");
  });

  it("refuses unknown or too-high armor", () => {
    expect(codeOf(() => assertEquipment({ ...bard, armorId: "nope" }, false))).toBe("INVALID");
    expect(codeOf(() => assertEquipment({ ...bard, armorId: "improved-chainmail-armor" }, false))).toBe("INVALID");
  });

  it("treats an empty primary as the two-handed Ikonis in Motherboard (CB 301)", () => {
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "" }, false, { ikonis: true }))).toBeNull();
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "", secondaryWeaponId: "small-dagger" }, false, { ikonis: true }))).toBe("INVALID");
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "" }, false))).toBe("INVALID");
  });

  it("throws the caller's code", () => {
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "battleaxe", secondaryWeaponId: "small-dagger" }, false, { code: "PHOTO_IMPORT_RULE" }))).toBe(
      "PHOTO_IMPORT_RULE",
    );
  });
});

describe("sheetFromImport uses the shared equipment rules", () => {
  const draft = {
    name: "Liriel",
    pronouns: "",
    description: "",
    level: 1,
    classId: "bard",
    subclassId: "troubadour",
    ancestry: { kind: "single" as const, id: "elf" },
    communityId: "loreborne",
    traits: { agility: 0, strength: -1, finesse: 1, instinct: 0, presence: 2, knowledge: 1 },
    evasion: 10,
    hpMax: 5,
    hp: 0,
    stressMax: 6,
    stress: 0,
    hope: 2,
    armorMarked: 0,
    proficiency: 1,
    primaryWeaponId: "battleaxe",
    secondaryWeaponId: "small-dagger",
    armorId: "gambeson-armor",
    inventory: [],
    gold: { handfuls: 1, bags: 0, chest: false },
    experiences: [],
    // PI1 (dcm-d5tz): an import holds exactly the cards its level allows, two at level 1.
    domainCards: ["deft-deceiver", "enrapture"],
  };

  it("refuses a secondary with a two-handed primary as PHOTO_IMPORT_RULE", () => {
    expect(codeOf(() => sheetFromImport(draft, false, () => "x"))).toBe("PHOTO_IMPORT_RULE");
    expect(sheetFromImport({ ...draft, secondaryWeaponId: undefined }, false, () => "x").primaryWeaponId).toBe("battleaxe");
  });
});

// Plan homebrew HB13: the same rules with the campaign's weapons and armor (docs/tasks/TASK-HB13.md).
describe("assertEquipment with homebrew items", () => {
  const base = { schemaVersion: HOMEBREW_SCHEMA_VERSION, version: 1 } as const;
  const blade: HomebrewWeaponRow = {
    ...base,
    key: "moon-blade",
    mode: "beside",
    kind: "weapon",
    name: "Moon Blade",
    slot: "primary",
    category: "physical",
    tier: 1,
    trait: "finesse",
    range: "Melee",
    damage: "d8+1 phy",
    damageType: "physical",
    burden: "two-handed",
    feature: null,
  };
  const heavyRapier: HomebrewWeaponRow = { ...blade, key: "rapier", mode: "replace", basedOn: "rapier", name: "Heavy Rapier", tier: 3 };
  const quilt: HomebrewArmorRow = { ...base, key: "quilt", mode: "beside", kind: "armor", name: "Quilt", tier: 1, baseThresholds: { major: 4, severe: 9 }, baseScore: 2, feature: null };
  const overlay = (...items: (HomebrewWeaponRow | HomebrewArmorRow)[]) => buildOverlay({ cards: [], features: [], items });

  it("a beside item is a pick under hb-<key> and follows the tier and burden rules", () => {
    const o = overlay(blade, quilt);
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "hb-moon-blade", armorId: "hb-quilt" }, false, { overlay: o }))).toBeNull();
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "hb-moon-blade" }, false))).toBe("INVALID");
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "hb-moon-blade", secondaryWeaponId: "small-dagger" }, false, { overlay: o }))).toBe("INVALID");
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "hb-moon-blade" }, false, { overlay: overlay({ ...blade, tier: 2 }) }))).toBe("INVALID");
  });

  it("a replacing copy answers under the original's id; its own hb- id and an archived item are no new pick", () => {
    const o = overlay(heavyRapier);
    expect(codeOf(() => assertEquipment(bard, false, { overlay: o }))).toBe("INVALID");
    expect(codeOf(() => assertEquipment({ ...bard, level: 5 }, false, { overlay: o }))).toBeNull();
    expect(codeOf(() => assertEquipment({ ...bard, level: 5, primaryWeaponId: "hb-rapier" }, false, { overlay: o }))).toBe("INVALID");
    const archived = overlay({ ...blade, archivedAt: 1 });
    expect(codeOf(() => assertEquipment({ ...bard, primaryWeaponId: "hb-moon-blade" }, false, { overlay: archived }))).toBe("INVALID");
  });

  it("a homebrew item kept in its slot stays equipped after an edit or an archive", () => {
    const edited = overlay({ ...blade, tier: 4, archivedAt: 1 }, { ...quilt, tier: 4 });
    const sheet = { ...bard, primaryWeaponId: "hb-moon-blade", armorId: "hb-quilt" };
    expect(codeOf(() => assertEquipment(sheet, false, { overlay: edited }))).toBe("INVALID");
    expect(codeOf(() => assertEquipment(sheet, false, { overlay: edited, kept: sheet }))).toBeNull();
    // A changed slot is checked: the kept armor does not let a new weapon past the rules.
    expect(codeOf(() => assertEquipment({ ...sheet, primaryWeaponId: "improved-broadsword" }, false, { overlay: edited, kept: sheet }))).toBe("INVALID");
    // A book item is checked as before, kept or not.
    expect(codeOf(() => assertEquipment({ ...bard, armorId: "improved-chainmail-armor" }, false, { kept: { armorId: "improved-chainmail-armor" } }))).toBe("INVALID");
  });

  it("lists the live beside items for the pickers", () => {
    expect(besideItemIds(overlay(blade, heavyRapier, { ...blade, key: "old", archivedAt: 1 }).weapons)).toEqual(["hb-moon-blade"]);
  });

  it("an item with passive effects does not also get its printed line's bonus", () => {
    const plated: HomebrewArmorRow = { ...quilt, feature: { name: "Plated", text: "+1 to Armor Score" } };
    const sheet = { evasion: 10, primaryWeaponId: "rapier", armorId: "hb-quilt" };
    const scope = (row: HomebrewArmorRow) => ({ hopeAndFear: true, ikonis: false, overlay: overlay(row) });
    expect(derivedDefense(sheet, [], scope(plated)).armorScore).toBe(3);
    const passive = JSON.stringify({ uses: [{ id: "main", name: "Plated", activation: { kind: "passive" }, mods: [{ kind: "stat", stat: "armorScore", delta: { kind: "fixed", value: 1 } }], steps: [] }] });
    expect(derivedDefense(sheet, [], scope({ ...plated, effects: passive })).armorScore).toBe(3);
  });
});

describe("weaponDamageProblem (the engine's damage parser)", () => {
  it("accepts the SRD's forms and refuses the rest", () => {
    for (const ok of ["d8 phy", "d8+1 phy", "d8+d6 phy", "d8 phy/mag", "d10+3 mag", "2d6+2"]) expect(weaponDamageProblem(ok)).toBeNull();
    for (const bad of ["", "lots", "d7 phy", "d8 fire", "6d8 phy", "d8+31 phy", "d8 phy extra"]) expect(weaponDamageProblem(bad)).not.toBeNull();
  });
});
