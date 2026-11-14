import { describe, expect, it } from "vitest";

import { readSheet } from "../../convex/lib/characterSheet";
import { effectiveSpellcast, multiclassSpellcastOption, multiclassSpellcastProblem, resolvedMulticlassSpellcast, spellcastTraitOf } from "@/lib/domain/characters/spellcast";
import { prayerDiceCount } from "@/lib/domain/class-features/classes/seraph";
import { warlockSpellcast } from "@/lib/domain/class-features/classes/warlock";
import { witchSpellcast } from "@/lib/domain/class-features/classes/witch";
import { assertEquipment, type EquipmentSheet } from "@/lib/equipment-rules";
import { RuleError } from "@/lib/errors/app-error";
import type { TraitId } from "@/lib/srd/types";
import type { CharacterSheet } from "@/lib/validation/characters";

// SS2 (CB 111): the effective Spellcast trait with a multiclass, and every reader of it.

function sheetOf(classId: string, subclassId: string, multiclass?: CharacterSheet["multiclass"]): CharacterSheet {
  const sheet = readSheet({
    schemaVersion: 2,
    name: "Vex",
    pronouns: "",
    description: "",
    level: 5,
    classId,
    subclassId,
    ancestry: { kind: "single", id: "elf" },
    communityId: "wildborne",
    traits: { agility: 0, strength: 1, finesse: 3, instinct: 2, presence: 1, knowledge: 4 },
    traitMarks: {},
    evasion: 10,
    hpMax: 6,
    hp: 0,
    stressMax: 6,
    stress: 0,
    hope: 2,
    scars: 0,
    armorMarked: 0,
    proficiency: 1,
    primaryWeaponId: "dagger",
    inventory: [],
    gold: { handfuls: 1, bags: 0, chest: false },
    experiences: [],
    domainCards: { owned: [], loadout: [] },
    background: [],
    connections: [],
    notes: "",
  });
  return multiclass ? { ...sheet, multiclass } : sheet;
}

const codeOf = (run: () => void): string | null => {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof RuleError) return error.code;
    throw error;
  }
};

describe("multiclassSpellcastOption", () => {
  it("is a choice when both subclasses have different traits, forced without an original, none otherwise", () => {
    expect(multiclassSpellcastOption("nightwalker", "school-of-knowledge")).toEqual({ kind: "choose", original: "finesse", added: "knowledge" });
    expect(multiclassSpellcastOption("call-of-the-brave", "school-of-knowledge")).toEqual({ kind: "forced", trait: "knowledge" });
    expect(multiclassSpellcastOption("nightwalker", "call-of-the-brave")).toEqual({ kind: "none", trait: "finesse" });
    expect(multiclassSpellcastOption("warden-of-renewal", "elemental-origin")).toEqual({ kind: "none", trait: "instinct" });
  });
});

describe("spellcastTraitOf", () => {
  const wizard = { classId: "wizard", domainId: "codex", subclassId: "school-of-knowledge" };

  it("is the own subclass's without a multiclass, null without one", () => {
    expect(spellcastTraitOf(sheetOf("rogue", "nightwalker"))).toBe("finesse");
    expect(spellcastTraitOf(sheetOf("warrior", "call-of-the-brave"))).toBeNull();
  });

  it("follows the multiclass choice", () => {
    expect(spellcastTraitOf(sheetOf("rogue", "nightwalker", { ...wizard, spellcastTrait: "knowledge" }))).toBe("knowledge");
    expect(spellcastTraitOf(sheetOf("rogue", "nightwalker", { ...wizard, spellcastTrait: "finesse" }))).toBe("finesse");
  });

  it("older multiclass data without a choice keeps the original; no original gives the new one", () => {
    expect(spellcastTraitOf(sheetOf("rogue", "nightwalker", wizard))).toBe("finesse");
    expect(spellcastTraitOf(sheetOf("warrior", "call-of-the-brave", wizard))).toBe("knowledge");
  });

  it("ignores a stored trait that is neither subclass's", () => {
    expect(spellcastTraitOf(sheetOf("rogue", "nightwalker", { ...wizard, spellcastTrait: "agility" }))).toBe("finesse");
  });
});

describe("readers of the effective trait", () => {
  it("magic weapons: a Warrior who multiclassed into a Spellcast subclass may wield them", () => {
    const warrior: EquipmentSheet = { level: 5, classId: "warrior", subclassId: "call-of-the-brave", primaryWeaponId: "arcane-gauntlets" };
    expect(codeOf(() => assertEquipment(warrior, false))).toBe("INVALID");
    expect(codeOf(() => assertEquipment({ ...warrior, multiclass: { classId: "wizard", domainId: "codex", subclassId: "school-of-knowledge" } }, false))).toBeNull();
  });

  it("warlock and witch read the chosen trait", () => {
    // Warlock (Presence 1) multiclassed into Hedge (Knowledge 4).
    const hedge = { classId: "witch", domainId: "dread", subclassId: "hedge" };
    expect(warlockSpellcast(sheetOf("warlock", "pact-of-the-endless", { ...hedge, spellcastTrait: "presence" }), "book")).toBe(1);
    expect(warlockSpellcast(sheetOf("warlock", "pact-of-the-endless", { ...hedge, spellcastTrait: "knowledge" }), "book")).toBe(4);
    expect(witchSpellcast(sheetOf("warlock", "pact-of-the-endless", { ...hedge, spellcastTrait: "knowledge" }), "book")).toBe(4);
    expect(witchSpellcast(sheetOf("warlock", "pact-of-the-endless", { ...hedge, spellcastTrait: "presence" }), "book")).toBe(1);
  });

  it("seraph Prayer Dice follow the chosen trait, and only for a Seraph", () => {
    // Seraph (Strength 1) multiclassed into Nightwalker (Finesse 3).
    const rogue = { classId: "rogue", domainId: "midnight", subclassId: "nightwalker" };
    expect(prayerDiceCount(sheetOf("seraph", "divine-wielder"), "book")).toBe(1);
    expect(prayerDiceCount(sheetOf("seraph", "divine-wielder", { ...rogue, spellcastTrait: "finesse" }), "book")).toBe(3);
    expect(prayerDiceCount(sheetOf("seraph", "divine-wielder", { ...rogue, spellcastTrait: "strength" }), "book")).toBe(1);
    expect(prayerDiceCount(sheetOf("rogue", "nightwalker"), "book")).toBe(0);
  });
});

// House rule `multiclassSpellcast` (dcm-jh6d.72): without an original Spellcast trait, Any trait / Any trait, halved.
describe("house rule: multiclass Spellcast from any trait", () => {
  // A Guardian (Stalwart: no Spellcast trait) multiclassed into the Wizard's School of Knowledge (Knowledge 4).
  const wizard = { classId: "wizard", domainId: "codex", subclassId: "school-of-knowledge" };
  const guardian = (spellcastTrait?: TraitId) => sheetOf("guardian", "stalwart", { ...wizard, ...(spellcastTrait ? { spellcastTrait } : {}) });
  const withTraits = (sheet: CharacterSheet, traits: Partial<CharacterSheet["traits"]>): CharacterSheet => ({ ...sheet, traits: { ...sheet.traits, ...traits } });

  it("offers any trait off Book only without an original trait; Book keeps the forced trait", () => {
    expect(multiclassSpellcastOption("stalwart", "school-of-knowledge")).toEqual({ kind: "forced", trait: "knowledge" });
    expect(multiclassSpellcastOption("stalwart", "school-of-knowledge", "anyTrait")).toEqual({ kind: "any", added: "knowledge", halved: false });
    expect(multiclassSpellcastOption("stalwart", "school-of-knowledge", "anyTraitHalved")).toEqual({ kind: "any", added: "knowledge", halved: true });
    // An own Spellcast trait: the book's choice of two in every mode.
    expect(multiclassSpellcastOption("nightwalker", "school-of-knowledge", "anyTraitHalved")).toEqual({ kind: "choose", original: "finesse", added: "knowledge" });
    // A foundation without one: nothing new.
    expect(multiclassSpellcastOption("stalwart", "call-of-the-brave", "anyTrait")).toEqual({ kind: "none", trait: null });
  });

  it("validates and resolves the pick per mode", () => {
    expect(multiclassSpellcastProblem("stalwart", "school-of-knowledge", "strength")).toBe("Without a Spellcast trait before, you must use your new subclass's.");
    expect(multiclassSpellcastProblem("stalwart", "school-of-knowledge", "strength", "anyTrait")).toBeNull();
    expect(multiclassSpellcastProblem("stalwart", "school-of-knowledge", undefined, "anyTraitHalved")).toBeNull();
    expect(multiclassSpellcastProblem("nightwalker", "school-of-knowledge", "strength", "anyTrait")).toBe("Choose the Spellcast trait of one of your subclasses.");
    expect(resolvedMulticlassSpellcast("stalwart", "school-of-knowledge", "strength", "anyTrait")).toBe("strength");
    expect(resolvedMulticlassSpellcast("stalwart", "school-of-knowledge", undefined, "anyTraitHalved")).toBe("knowledge");
    expect(resolvedMulticlassSpellcast("stalwart", "school-of-knowledge", "strength")).toBe("knowledge");
  });

  it("Any trait: the picked trait at full value", () => {
    const sheet = guardian("strength");
    expect(spellcastTraitOf(sheet, "anyTrait")).toBe("strength");
    expect(effectiveSpellcast(sheet, "anyTrait")).toEqual({ trait: "strength", value: 1, halved: false });
  });

  it("Any trait, halved: half the picked trait, rounded down (+3 → +1, +1 → 0, −1 → −1, −3 → −2)", () => {
    const at = (strength: number) => effectiveSpellcast(withTraits(guardian("strength"), { strength }), "anyTraitHalved");
    expect(at(3)).toEqual({ trait: "strength", value: 1, halved: true });
    expect(at(4).value).toBe(2);
    expect(at(1).value).toBe(0);
    expect(at(0).value).toBe(0);
    expect(at(-1).value).toBe(-1);
    expect(at(-3).value).toBe(-2);
  });

  it("halved: the new subclass's own trait is not halved", () => {
    expect(effectiveSpellcast(guardian("knowledge"), "anyTraitHalved")).toEqual({ trait: "knowledge", value: 4, halved: false });
    // No stored pick: the new subclass's.
    expect(effectiveSpellcast(guardian(), "anyTraitHalved")).toEqual({ trait: "knowledge", value: 4, halved: false });
  });

  it("back on Book, a pick Book doesn't allow resolves as the new subclass's trait; the stored pick stays", () => {
    const sheet = guardian("strength");
    expect(spellcastTraitOf(sheet)).toBe("knowledge");
    expect(effectiveSpellcast(sheet, "book")).toEqual({ trait: "knowledge", value: 4, halved: false });
    expect(sheet.multiclass?.spellcastTrait).toBe("strength");
  });

  it("a character with an own Spellcast trait is unaffected by the mode", () => {
    const rogue = sheetOf("rogue", "nightwalker", { ...wizard, spellcastTrait: "knowledge" });
    for (const mode of ["book", "anyTrait", "anyTraitHalved"] as const) expect(effectiveSpellcast(rogue, mode)).toEqual({ trait: "knowledge", value: 4, halved: false });
    // A stray stored pick on a Rogue is still ignored (the original trait), as before.
    const stray = sheetOf("rogue", "nightwalker", { ...wizard, spellcastTrait: "strength" });
    expect(effectiveSpellcast(stray, "anyTraitHalved")).toEqual({ trait: "finesse", value: 3, halved: false });
    expect(effectiveSpellcast(sheetOf("rogue", "nightwalker"), "anyTraitHalved")).toEqual({ trait: "finesse", value: 3, halved: false });
  });

  it("uses the traits it is given (after effects) and is 0 without a Spellcast trait", () => {
    const sheet = guardian("strength");
    expect(effectiveSpellcast(sheet, "anyTraitHalved", { ...sheet.traits, strength: 5 }).value).toBe(2);
    expect(effectiveSpellcast(sheetOf("warrior", "call-of-the-brave"), "anyTraitHalved")).toEqual({ trait: null, value: 0, halved: false });
  });

  it("readers that are not Spellcast Rolls use the same effective value (Prayer Dice, Favor, Hexes, Commune)", () => {
    // Warrior (no trait) into Seraph's Divine Wielder (Strength 1) picking Finesse 3: halved to 1.
    const seraph = { classId: "seraph", domainId: "splendor", subclassId: "divine-wielder" };
    const warrior = sheetOf("warrior", "call-of-the-brave", { ...seraph, spellcastTrait: "finesse" });
    expect(prayerDiceCount(warrior, "anyTrait")).toBe(3);
    expect(prayerDiceCount(warrior, "anyTraitHalved")).toBe(1);
    expect(prayerDiceCount(warrior, "book")).toBe(1);
    // Guardian into Warlock (Presence 1) picking Knowledge 4: halved to 2 Favor on a Tribute.
    const warlock = sheetOf("guardian", "stalwart", { classId: "warlock", domainId: "dread", subclassId: "pact-of-the-endless", spellcastTrait: "knowledge" });
    expect(warlockSpellcast(warlock, "anyTrait")).toBe(4);
    expect(warlockSpellcast(warlock, "anyTraitHalved")).toBe(2);
    expect(warlockSpellcast(warlock, "book")).toBe(1);
    // Guardian into Hedge Witch (Knowledge 4) picking Finesse 3: halved to 1 Hex.
    const witch = sheetOf("guardian", "stalwart", { classId: "witch", domainId: "dread", subclassId: "hedge", spellcastTrait: "finesse" });
    expect(witchSpellcast(witch, "anyTrait")).toBe(3);
    expect(witchSpellcast(witch, "anyTraitHalved")).toBe(1);
    expect(witchSpellcast(witch, "book")).toBe(4);
  });
});
