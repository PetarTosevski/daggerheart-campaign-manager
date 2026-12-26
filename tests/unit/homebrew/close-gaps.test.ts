// Plan homebrew HB21: the readers that still took the book's version, one test each (docs/tasks/TASK-HB21.md). Without the
// campaign's overlay each of these gave the book's answer.
//
// Expected values: I Am the Weapon (HF p.10: with no other Active Weapon, Brawler's Strike and +1 Evasion); Channel Raw
// Power (CB p.46: Hope equal to the card's level, or twice it as damage); Unshakable (CB p.59); Cinder Grasp's On Fire
// (CB p.328: 2d6 magic damage after the bearer acts).
import { describe, expect, it } from "vitest";

import { attackedRidersOn, gmControlOf, instanceBearerRiders } from "../../../convex/lib/adversaryFeatures";
import { fearEndsOnSheet, holdsSource, usesLookup } from "../../../convex/lib/cardRows";
import { endableHides, sourcedCloak } from "../../../convex/lib/combatMovement";
import { effectKeyOf } from "../../../convex/lib/conditionMarkers";
import { sheetModsOn } from "../../../convex/lib/cardRunner";
import { recallRiderOptions } from "../../../convex/lib/cardHandView";
import { holdsUnshakable } from "../../../convex/lib/unshakable";
import { pcTarget } from "@/lib/domain/adversary-actions/attack";
import { CLASS_FEATURES } from "@/lib/domain/class-features/index";
import { findFeature, overrideEvasion, weaponOverrides } from "@/lib/domain/class-features/hooks";
import { createDelegator } from "@/lib/domain/feature-effects/delegate";
import { itemFeatureId } from "@/lib/domain/feature-effects/ids";
import { homebrewFeatureId } from "@/lib/homebrew/ids";
import { buildOverlay, NO_HOMEBREW, type HomebrewOverlay } from "@/lib/homebrew/overlay";
import { HOMEBREW_SCHEMA_VERSION, type HomebrewCardRow, type HomebrewFeatureRow, type HomebrewWeaponRow } from "@/lib/homebrew/types";
import type { CharacterSheet } from "@/lib/validation/characters";

const base = { schemaVersion: HOMEBREW_SCHEMA_VERSION, version: 1 } as const;
const fixed = (value: number) => ({ kind: "fixed", value });

const cardRow = (row: Partial<HomebrewCardRow> & Pick<HomebrewCardRow, "key">): HomebrewCardRow => ({ ...base, mode: "beside", name: "Card", domain: "arcana", level: 1, type: "spell", recallCost: 0, text: "Words.", ...row });
const featureRow = (row: Partial<HomebrewFeatureRow> & Pick<HomebrewFeatureRow, "key">): HomebrewFeatureRow => ({ ...base, mode: "beside", source: "ancestry", name: "Feature", text: "Words.", ...row });
const overlayOf = (cards: HomebrewCardRow[], features: HomebrewFeatureRow[] = [], items: HomebrewWeaponRow[] = []): HomebrewOverlay => buildOverlay({ cards, features, items });

const sheetOf = (patch: Partial<CharacterSheet>): CharacterSheet =>
  ({
    name: "Ash",
    level: 1,
    classId: "warrior",
    subclassId: "call-of-the-brave",
    subclassRank: "foundation",
    ancestry: { kind: "single", id: "human" },
    communityId: "highborne",
    traits: { agility: 0, strength: 0, finesse: 0, instinct: 0, presence: 0, knowledge: 0 },
    proficiency: 1,
    hope: 2,
    hpMax: 6,
    stressMax: 6,
    hp: 0,
    stress: 0,
    armorMarked: 0,
    scars: 0,
    primaryWeaponId: "broadsword",
    domainCards: { owned: [], loadout: [] },
    conditions: [],
    effects: [],
    classState: {},
    heldDice: [],
    featureUses: [],
    experiences: [],
    inventory: [],
    ...patch,
  }) as unknown as CharacterSheet;

describe("a homebrew weapon is a weapon (I Am the Weapon)", () => {
  const blade: HomebrewWeaponRow = { ...base, key: "blade", mode: "beside", kind: "weapon", name: "Blade", slot: "primary", category: "physical", tier: 1, trait: "agility", range: "Melee", damage: "d8 phy", damageType: "physical", burden: "one-handed", feature: null };
  const overlay = overlayOf([], [], [blade]);
  const brawler = sheetOf({ classId: "brawler", primaryWeaponId: "hb-blade" });

  it("a Brawler who holds one gets neither Brawler's Strike nor its Evasion", () => {
    expect(weaponOverrides(brawler, CLASS_FEATURES, { hopeAndFear: true, ikonis: false, overlay })).toEqual([]);
    expect(overrideEvasion(brawler, overlay)).toBe(0);
  });

  it("with homebrew off the weapon is nothing, so they fight barehanded", () => {
    expect(weaponOverrides(brawler, CLASS_FEATURES, { hopeAndFear: true, ikonis: false, overlay: NO_HOMEBREW }).map((o) => o.key)).toEqual(["brawlersStrike"]);
    expect(overrideEvasion(brawler, NO_HOMEBREW)).toBe(1);
  });
});

describe("Channel Raw Power reads the campaign's card", () => {
  const overlay = overlayOf([cardRow({ key: "ember", mode: "replace", basedOn: "cinder-grasp", name: "Ember", level: 4 }), cardRow({ key: "gale", name: "Gale", level: 3 })]);
  const sorcerer = sheetOf({ classId: "sorcerer", hope: 0, domainCards: { owned: ["cinder-grasp", "hb-gale"], loadout: ["cinder-grasp", "hb-gale"] } });
  const feature = findFeature(sorcerer, "channelRawPower")!;

  it("offers a new card, and a replaced one by the campaign's name and level", () => {
    const input = feature.inputs![0]!;
    const labels = input.kind === "select" ? input.options(sorcerer, overlay).map((o) => o.label) : [];
    expect(labels).toEqual(["Ember: 4 Hope", "Ember: +8 spell damage", "Gale: 3 Hope", "Gale: +6 spell damage"]);
  });

  it("gives Hope for the campaign's level, from the sheet and from the feature drawer's step", () => {
    const params = { choice: "hope:cinder-grasp" };
    const used = feature.use!({ sheet: sorcerer, params, rng: () => 1, others: [], overlay });
    expect(used.sheet.hope).toBe(4);
    expect(used.summary).toContain("vaulted Ember for 4 Hope");
    const d = createDelegator({ sheet: sorcerer, rng: () => 1, overlay });
    const actor = { hope: 0, stress: 0, hp: 0, armor: 0, heldDice: [], featureUses: [] };
    const answer = d.handler({ feature: "channelRawPower", params, actor } as unknown as Parameters<typeof d.handler>[0]);
    expect(answer).toMatchObject({ ok: true, actor: { hope: 4 } });
  });
});

describe("a feature a given one takes the place of", () => {
  const given = homebrewFeatureId("ancestry", "calm");
  const replaced = (id: string) => ({ homebrewFeatures: [given], homebrewReplaces: [{ given, replaced: id }] });
  const overlay = overlayOf([], [featureRow({ key: "calm" })]);

  it("Unshakable rolls no d6 while it is replaced, and rolls again with homebrew off", () => {
    const firbolg = sheetOf({ ancestry: { kind: "single", id: "firbolg" }, ...replaced("ancestry:firbolg:unshakable") });
    expect(holdsUnshakable(firbolg, overlay)).toBe(false);
    expect(holdsUnshakable(firbolg, NO_HOMEBREW)).toBe(true);
  });

  it("Sturdy gives no disadvantage while it is replaced, and does again with homebrew off", () => {
    const orc = sheetOf({ ancestry: { kind: "single", id: "orc" }, hp: 5, ...replaced("ancestry:orc:sturdy") });
    expect(pcTarget("orc", orc, 10, {}, {}, overlay).disadvantage ?? 0).toBe(0);
    expect(pcTarget("orc", orc, 10, {}, {}, NO_HOMEBREW).disadvantage).toBe(1);
  });
});

describe("what a homebrew entry left on a sheet or an adversary", () => {
  const given = homebrewFeatureId("class", "veil");
  const effect = (id: string, text: string) => ({ id, text, source: "Veil", until: "scene" as const });

  it("a condition a new feature gave keeps its own endings (a move or an attack doesn't end it)", () => {
    const veil = featureRow({ key: "veil", source: "class", effects: JSON.stringify({ uses: [{ id: "main", name: "Veil", activation: { kind: "action" }, steps: [{ kind: "condition", to: "self", condition: { kind: "standard", condition: "cloaked" }, duration: "scene", endsOnRoll: { roll: "any", duality: "fear" } }] }] }) });
    const overlay = overlayOf([], [veil]);
    const sheet = { conditions: ["cloaked" as const], effects: [effect(`${effectKeyOf(given)}:1`, "cloaked")] };
    expect(sourcedCloak(sheet, overlay)).toBe(true);
    expect(endableHides(sheet, overlay)).toEqual([]);
    expect(endableHides(sheet, NO_HOMEBREW)).toEqual(["cloaked"]);
  });

  it("the GM can end a new card's effect with Fear when the card says so", () => {
    const glow = cardRow({ key: "glow", effects: JSON.stringify({ uses: [{ id: "main", name: "Glow", activation: { kind: "action" }, steps: [{ kind: "effect", to: "self", label: "Glowing", duration: "scene", mods: [], endsOn: ["gmSpendsFear"], endFear: fixed(2) }] }] }) });
    const sheet = sheetOf({ effects: [effect(`${effectKeyOf("hb-glow")}:1`, "Glowing")] as never });
    expect(fearEndsOnSheet(sheet, usesLookup(overlayOf([glow]))).map((e) => [e.label, e.fear])).toEqual([["Glowing", 2]]);
    expect(fearEndsOnSheet(sheet, usesLookup(NO_HOMEBREW))).toEqual([]);
  });

  it("a used item's effect lasts with the item's own numbers and ends as it says", () => {
    const tonic = { ...base, key: "tonic", mode: "beside" as const, kind: "loot" as const, name: "Tonic", lootKind: "consumable" as const, text: "", effects: JSON.stringify({ uses: [{ id: "main", name: "Tonic", activation: { kind: "action" }, steps: [{ kind: "effect", to: "self", label: "Fortified", duration: "scene", mods: [{ kind: "stat", stat: "evasion", delta: fixed(3) }], endsOn: ["gmSpendsFear"] }] }] }) };
    const overlay = buildOverlay({ cards: [], features: [], items: [tonic] });
    const sheet = sheetOf({ effects: [effect(`${effectKeyOf(itemFeatureId("hb-tonic"))}:1`, "Fortified")] as never });
    expect(sheetModsOn(sheet, overlay)).toEqual([{ kind: "stat", stat: "evasion", delta: fixed(3) }]);
    expect(fearEndsOnSheet(sheet, usesLookup(overlay))).toHaveLength(1);
  });

  it("a given feature counts as held by its caster", () => {
    const sheet = sheetOf({ homebrewFeatures: [given] });
    expect(holdsSource(sheet, given, overlayOf([], [featureRow({ key: "veil", source: "class" })]))).toBe(true);
    expect(holdsSource(sheet, given, NO_HOMEBREW)).toBe(false);
  });

  it("On Fire burns with the campaign's dice", () => {
    const steps = [{ kind: "damage", to: "self", roll: { kind: "dice", dice: { count: fixed(1), sides: 12 } }, type: "magic" }];
    const ember = cardRow({ key: "ember", mode: "replace", basedOn: "cinder-grasp", effects: JSON.stringify({ uses: [{ id: "main", name: "Ember", activation: { kind: "action" }, steps: [{ kind: "condition", to: "targets", condition: { kind: "tag", tag: "On Fire" }, duration: "temporary", mods: [{ kind: "bearerRider", rider: { on: "acts", timing: "after", steps } }] }] }] }) });
    const sides = (overlay: HomebrewOverlay) => instanceBearerRiders({ effects: [], tags: ["On Fire"] }, ["acts"], overlay).map((r) => JSON.stringify(r.rider.steps).match(/"sides":(\d+)/)![1]);
    expect(sides(overlayOf([ember]))).toEqual(["12"]);
    expect(sides(NO_HOMEBREW)).toEqual(["6"]);
    expect(attackedRidersOn(sheetOf({}), "bear", NO_HOMEBREW)).toEqual([]);
  });

  it("a PC played as an adversary is the campaign's version of it, named by its book name", () => {
    const bear = { ...base, key: "bear", mode: "replace" as const, basedOn: "bear", name: "Ursine", tier: 1, type: "Bruiser" as const, description: "", motives: "", difficulty: 20, thresholds: { major: 5, severe: 9 }, hp: 9, stress: 2, attack: { modifier: 1, name: "Swipe", range: "Melee", damage: "1d8 phy" }, experiences: [], features: [] };
    const turn = cardRow({ key: "turn", effects: JSON.stringify({ uses: [{ id: "main", name: "Turn", activation: { kind: "action" }, steps: [{ kind: "effect", to: "self", label: "Turned", duration: "scene", mods: [{ kind: "gmControl", asAdversary: "Bear" }] }] }] }) });
    const sheet = { effects: [effect(`${effectKeyOf("hb-turn")}:1`, "Turned")] };
    expect(gmControlOf(sheet, buildOverlay({ cards: [turn], features: [], items: [], adversaries: [bear] }))?.asAdversary?.name).toBe("Ursine");
  });
});

it("a given feature's recall rider is offered with a recall", () => {
  const swift = featureRow({ key: "swift", source: "subclass", effects: JSON.stringify({ uses: [{ id: "main", name: "Swift Recall", activation: { kind: "rider", trigger: { kind: "whenYouRecall" } }, steps: [{ kind: "loadout", to: "self", op: "reduceRecallCost", amount: fixed(2) }] }] }) });
  const sheet = sheetOf({ homebrewFeatures: [homebrewFeatureId("subclass", "swift")] });
  const campaign = { frameId: "witherwild" as const, options: {} } as Parameters<typeof recallRiderOptions>[1];
  expect(recallRiderOptions(sheet, campaign, overlayOf([], [swift]))).toMatchObject([{ name: "Swift Recall", amount: 2, ready: true }]);
  expect(recallRiderOptions(sheet, campaign, NO_HOMEBREW)).toEqual([]);
});
