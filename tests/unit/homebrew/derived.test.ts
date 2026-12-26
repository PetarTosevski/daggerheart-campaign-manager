// Plan homebrew HB4: derived stats read the campaign's overlay. Evasion, Armor Score, thresholds and traits come from
// the campaign's features and equipment (a replaced feature's passive, a granted feature, a homebrew armor's numbers and
// an equipped homebrew item's effects); marked Armor Slots above a lowered Armor Score are clamped on read; a sheet
// without homebrew is unchanged. docs/tasks/TASK-HB4.md.
import { describe, expect, it } from "vitest";

import { derivedDefense, derivedThresholds, derivedTraits } from "@/lib/domain/characters/derived";
import type { FeatureScope } from "@/lib/domain/class-features/types";
import { homebrewFeatureId } from "@/lib/homebrew/ids";
import { buildOverlay, NO_HOMEBREW } from "@/lib/homebrew/overlay";
import { HOMEBREW_SCHEMA_VERSION, type HomebrewArmorRow, type HomebrewFeatureRow } from "@/lib/homebrew/types";

const base = { schemaVersion: HOMEBREW_SCHEMA_VERSION, version: 1 } as const;
const fixed = (value: number) => ({ kind: "fixed", value });
const passive = (mods: object[]) => JSON.stringify({ uses: [{ id: "main", name: "Main", activation: { kind: "passive" }, mods, steps: [] }] });

// Chainmail Armor: base thresholds 7 / 15, Armor Score 4 (CB 126). Stalwart foundation, Unwavering: +1 (CB 36).
const guardian = {
  level: 5,
  evasion: 9,
  primaryWeaponId: "broadsword",
  secondaryWeaponId: undefined,
  armorId: "chainmail-armor",
  classId: "guardian",
  subclassId: "stalwart",
  subclassRank: "foundation" as const,
  traits: { agility: 0, strength: 2, finesse: 0, instinct: 1, presence: 0, knowledge: -1 },
};

const unwavering: HomebrewFeatureRow = {
  ...base,
  key: "iron-spine",
  mode: "replace",
  basedOn: "subclass:stalwart:unwavering",
  source: "subclass",
  name: "Iron Spine",
  text: "+3 to your damage thresholds and +1 Strength.",
  effects: passive([
    { kind: "stat", stat: "majorThreshold", delta: fixed(3) },
    { kind: "stat", stat: "severeThreshold", delta: fixed(3) },
    { kind: "trait", trait: "strength", delta: fixed(1) },
  ]),
};

const nimble: HomebrewFeatureRow = { ...base, key: "light-step", mode: "beside", source: "ancestry", name: "Light Step", text: "+2 Evasion.", effects: passive([{ kind: "stat", stat: "evasion", delta: fixed(2) }]) };

/** Chainmail replaced by a lighter copy: Armor Score 2, thresholds 6 / 13, and a feature that adds 1 Evasion. */
const thinMail: HomebrewArmorRow = {
  ...base,
  key: "thin-mail",
  mode: "replace",
  basedOn: "chainmail-armor",
  kind: "armor",
  name: "Thin Mail",
  tier: 1,
  baseThresholds: { major: 6, severe: 13 },
  baseScore: 2,
  feature: { name: "Light", text: "Easy to move in." },
  effects: passive([{ kind: "stat", stat: "evasion", delta: fixed(1) }]),
};

const scope = (overlay = NO_HOMEBREW): FeatureScope => ({ hopeAndFear: true, ikonis: false, overlay });

describe("derived stats with an overlay", () => {
  it("an empty overlay changes nothing", () => {
    expect(derivedDefense(guardian, [], scope())).toEqual(derivedDefense(guardian, [], { hopeAndFear: true, ikonis: false, overlay: NO_HOMEBREW }));
    expect(derivedThresholds(guardian, scope())).toEqual(derivedThresholds(guardian));
    expect(derivedThresholds(guardian)).toEqual({ major: 13, severe: 21 });
  });

  it("a replaced passive changes thresholds and traits", () => {
    const o = buildOverlay({ cards: [], features: [unwavering], items: [] });
    expect(derivedThresholds(guardian, scope(o))).toEqual({ major: 15, severe: 23 });
    const traits = derivedTraits(guardian, scope(o));
    expect(traits.strength).toBe(3);
  });

  it("a granted feature's passive adds to Evasion", () => {
    const o = buildOverlay({ cards: [], features: [nimble], items: [] });
    const sheet = { ...guardian, homebrewFeatures: [homebrewFeatureId("ancestry", "light-step")] };
    expect(derivedDefense(sheet, [], scope(o)).evasion).toBe(derivedDefense(sheet).evasion + 2);
  });

  it("a replaced armor gives its own Armor Score, thresholds and feature effects", () => {
    const o = buildOverlay({ cards: [], features: [], items: [thinMail] });
    const before = derivedDefense(guardian);
    const after = derivedDefense(guardian, [], scope(o));
    expect(before.armorScore).toBe(4);
    expect(after.armorScore).toBe(2);
    // Chainmail's printed "Heavy: −1 to Evasion" goes with it; the copy's effects add 1.
    expect(before.evasion).toBe(guardian.evasion - 1);
    expect(after.evasion).toBe(guardian.evasion + 1);
    expect(derivedThresholds(guardian, scope(o))).toEqual({ major: 12, severe: 19 });
  });

  it("marked Armor Slots above a lowered Armor Score are clamped on read", () => {
    const o = buildOverlay({ cards: [], features: [], items: [thinMail] });
    const sheet = { ...guardian, armorMarked: 4 };
    expect(derivedDefense(sheet).armorMarked).toBe(4);
    expect(derivedDefense(sheet, [], scope(o)).armorMarked).toBe(2);
    expect(sheet.armorMarked).toBe(4);
  });
});
