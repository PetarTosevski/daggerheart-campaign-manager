// Plan homebrew HB17 (Q4 a): the 13 features that run on built-in code. A live replacing copy with steps of its own
// switches the built-in part off (no dice-box option, no prompt, no session-start Hope or moon die, no Tide token);
// a text-only copy, a beside copy, an archived copy or steps set back to the book's leave it on; what the built-in
// version already put on a sheet ends as before. docs/tasks/TASK-HB17.md.
import { describe, expect, it } from "vitest";

import { readSheet } from "../../../convex/lib/characterSheet";
import { BUILT_IN_FEATURES, BUILT_IN_KEYS, isBuiltInCopy } from "@/lib/domain/class-features/built-in";
import { builtInKeyOff, builtInOff, hasOwnSteps } from "@/lib/domain/class-features/built-in-off";
import { afterDualityRoll, classActions, hopeFeature, onRest, onSessionEnd, rollOptions } from "@/lib/domain/class-features/hooks";
import { CLASS_FEATURES } from "@/lib/domain/class-features/index";
import type { FeatureScope } from "@/lib/domain/class-features/types";
import type { RollRecord } from "@/lib/domain/duality";
import { holdsLunarPhases, holdsTide, lunarBonuses, placeTideToken, sessionStartFeatures, spendTideTokens, tideTokens, withFeatures } from "@/lib/domain/session-features";
import { buildOverlay, NO_HOMEBREW } from "@/lib/homebrew/overlay";
import { HOMEBREW_SCHEMA_VERSION, type HomebrewFeatureRow } from "@/lib/homebrew/types";
import { featureEffect } from "@/lib/srd/feature-effects";
import type { CharacterSheet } from "@/lib/validation/characters";

function sheetOf(classId: string, patch: Partial<CharacterSheet> = {}): CharacterSheet {
  const sheet = readSheet({
    schemaVersion: 2,
    name: "Vex",
    pronouns: "",
    description: "",
    level: 3,
    classId,
    subclassId: "any",
    ancestry: { kind: "single", id: "elf" },
    communityId: "wildborne",
    traits: { agility: 2, strength: 1, finesse: 1, instinct: 0, presence: 0, knowledge: -1 },
    traitMarks: {},
    evasion: 10,
    hpMax: 6,
    hp: 0,
    stressMax: 6,
    stress: 2,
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
  return { ...sheet, ...patch };
}

/** A copy of built-in `basedOn`; `steps: "book"` keeps the book's entry (a text-only edit), `"own"` gives new steps. */
function copyOf(basedOn: string, steps: "book" | "own", patch: Partial<HomebrewFeatureRow> = {}): HomebrewFeatureRow {
  const book = featureEffect(basedOn)!;
  const own = { ...book, uses: [{ id: "main", name: "Homebrew", activation: { kind: "action" }, steps: [{ kind: "gainHope", to: "self", amount: { kind: "fixed", value: 1 } }] }] };
  const [source] = basedOn.split(":") as [HomebrewFeatureRow["source"]];
  return {
    key: basedOn.replace(/[^a-z]+/g, "-"),
    mode: "replace",
    basedOn,
    source,
    name: "Homebrew",
    text: "Homebrew words.",
    schemaVersion: HOMEBREW_SCHEMA_VERSION,
    version: 2,
    effects: JSON.stringify(steps === "book" ? book : own),
    ...patch,
  };
}

const overlayOf = (...rows: HomebrewFeatureRow[]) => buildOverlay({ cards: [], features: rows, items: [] });
const scopeOf = (overlay = NO_HOMEBREW): FeatureScope => ({ hopeAndFear: true, ikonis: false, overlay });
const off = (id: string) => scopeOf(overlayOf(copyOf(id, "own")));
const textOnly = (id: string) => scopeOf(overlayOf(copyOf(id, "book")));

const action = (hope: number, fear: number, outcome: RollRecord["outcome"]): RollRecord => ({
  kind: "action",
  dice: [
    { sides: 12, value: hope, role: "hope" },
    { sides: 12, value: fear, role: "fear" },
  ],
  modifier: 0,
  total: hope + fear,
  outcome,
  manual: false,
});

/** The same value with every object's keys in reverse order (as another editor might write it). */
const reverseKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(reverseKeys)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).reverse().map(([k, x]) => [k, reverseKeys(x)]))
      : value;

const optionKeys = (sheet: CharacterSheet, kind: "action" | "damage", scope: FeatureScope) => rollOptions(sheet, kind, CLASS_FEATURES, scope).map((o) => o.key);

describe("which copies switch the built-in part off", () => {
  it("lists the 13 and maps every D5 key that starts one to it", () => {
    expect(BUILT_IN_FEATURES.size).toBe(13);
    for (const id of BUILT_IN_FEATURES.keys()) expect(featureEffect(id), id).toBeDefined();
    for (const id of Object.values(BUILT_IN_KEYS)) expect(BUILT_IN_FEATURES.has(id), id).toBe(true);
    expect(isBuiltInCopy("class:bard:rally")).toBe(true);
    expect(isBuiltInCopy("class:warrior:combat-training")).toBe(false);
  });

  it("the book's steps (any key order) are not steps of its own; changed or removed uses are", () => {
    for (const id of BUILT_IN_FEATURES.keys()) {
      const book = featureEffect(id)!;
      expect(hasOwnSteps(id, JSON.stringify(book)), id).toBe(false);
      const reordered = reverseKeys(book) as Record<string, unknown>;
      expect(hasOwnSteps(id, reordered), id).toBe(false);
      expect(hasOwnSteps(id, { ...book, uses: [] }), id).toBe(true);
    }
    expect(hasOwnSteps("class:bard:rally", undefined)).toBe(false);
    expect(hasOwnSteps("class:bard:rally", "{not json")).toBe(false);
    // Only the uses count: a changed upgrade alone keeps the built-in part on.
    const rally = featureEffect("class:bard:rally")!;
    expect(hasOwnSteps("class:bard:rally", { ...rally, upgrades: [] })).toBe(false);
    expect(hasOwnSteps("class:warrior:combat-training", { uses: [] })).toBe(false);
  });

  it("only a live replacing copy with its own steps", () => {
    const id = "class:guardian:unstoppable";
    expect(builtInOff(undefined, id)).toBe(false);
    expect(builtInOff(NO_HOMEBREW, id)).toBe(false);
    expect(builtInOff(overlayOf(copyOf(id, "book")), id)).toBe(false);
    expect(builtInOff(overlayOf(copyOf(id, "own")), id)).toBe(true);
    expect(builtInOff(overlayOf(copyOf(id, "own", { archivedAt: 1 })), id)).toBe(false);
    expect(builtInOff(overlayOf(copyOf(id, "own", { mode: "beside" })), id)).toBe(false);
    expect(builtInOff(overlayOf(copyOf(id, "own", { effects: undefined })), id)).toBe(false);
    expect(builtInKeyOff(overlayOf(copyOf(id, "own")), "unstoppable")).toBe(true);
    // Ending what the built-in version left is never switched off.
    expect(builtInKeyOff(overlayOf(copyOf(id, "own")), "endUnstoppable")).toBe(false);
    expect(builtInKeyOff(overlayOf(copyOf(id, "own")), "unstoppableHit")).toBe(false);
    expect(builtInKeyOff(overlayOf(copyOf("class:bard:rally", "own")), "rallyDieStress")).toBe(false);
  });

  it("every D5 key the map names exists on its class", () => {
    const owners: Record<string, string> = { bard: "rally", wizard: "strangePatterns", druid: "beastform", sorcerer: "channelRawPower", guardian: "unstoppable", witch: "hex", assassin: "markedForDeath", brawler: "comboStrike" };
    for (const [classId, key] of Object.entries(owners)) expect(classActions(sheetOf(classId)).some((f) => f.key === key), key).toBe(true);
    expect(hopeFeature(sheetOf("druid"))?.key).toBe("evolution");
    expect(hopeFeature(sheetOf("rogue"))?.key).toBe("roguesDodge");
  });
});

describe("dice box options and prompts", () => {
  it("Unstoppable: no old damage option; the held die stays until the session ends", () => {
    const id = "class:guardian:unstoppable";
    const guardian = sheetOf("guardian", { classState: { unstoppable: { value: 2, max: 4 } } });
    expect(optionKeys(guardian, "damage", scopeOf())).toContain("unstoppable");
    expect(optionKeys(guardian, "damage", textOnly(id))).toContain("unstoppable");
    expect(optionKeys(guardian, "damage", off(id))).not.toContain("unstoppable");
    expect(guardian.classState.unstoppable).toEqual({ value: 2, max: 4 });
    expect(onSessionEnd(guardian).classState.unstoppable).toBeUndefined();
  });

  it("Channel Raw Power and Marked for Death: their options go, other features' stay", () => {
    const sorcerer = sheetOf("sorcerer", { effects: [{ id: "channel-raw-power-4", source: "Channel Raw Power", text: "+4", until: "scene" }] });
    expect(optionKeys(sorcerer, "damage", scopeOf())).toContain("channelRawPower");
    expect(optionKeys(sorcerer, "damage", off("class:sorcerer:channel-raw-power"))).not.toContain("channelRawPower");

    const marked = [
      { id: "marked-for-death", source: "Marked for Death", text: "x", until: "rest" as const },
      { id: "get-in-get-out", source: "Get In & Get Out", text: "y", until: "session" as const },
    ];
    const assassin = sheetOf("assassin", { effects: marked });
    const scope = off("class:assassin:marked-for-death");
    expect(optionKeys(assassin, "damage", scopeOf())).toContain("markedForDeath");
    expect(optionKeys(assassin, "damage", scope)).not.toContain("markedForDeath");
    expect(optionKeys(assassin, "action", scope)).toContain("getInGetOut");
  });

  it("Rally: Rally Dice already held are still offered and spent", () => {
    const held = sheetOf("warrior", { heldDice: [{ id: "rally-1", kind: "rally", sides: 6, until: "session" }] });
    expect(optionKeys(held, "action", off("class:bard:rally"))).toContain("rally:rally-1");
  });

  it("Strange Patterns: no old prompt after a roll showing the number", () => {
    const wizard = sheetOf("wizard", { classState: { strangeNumber: 7 } });
    const result = { hope: 7, fear: 3, roll: action(7, 3, "successHope") };
    expect(afterDualityRoll(wizard, result, CLASS_FEATURES, scopeOf()).map((p) => p.key)).toContain("strangePatterns");
    expect(afterDualityRoll(wizard, result, CLASS_FEATURES, textOnly("class:wizard:strange-patterns")).map((p) => p.key)).toContain("strangePatterns");
    expect(afterDualityRoll(wizard, result, CLASS_FEATURES, off("class:wizard:strange-patterns"))).toEqual([]);
  });

  it("Lunar Phases: no Waxing option and no phase numbers; the placed die ends with the session", () => {
    const moon = withFeatures(sheetOf("witch", { subclassId: "moon", subclassRank: "mastery" }), { moonDie: 2 });
    const id = "subclass:moon:lunar-phases";
    expect(optionKeys(moon, "damage", scopeOf())).toContain("waxingMoon");
    expect(optionKeys(moon, "damage", off(id))).not.toContain("waxingMoon");
    expect(holdsLunarPhases(moon, off(id))).toBe(false);
    expect(holdsLunarPhases(moon, textOnly(id))).toBe(true);
    expect(lunarBonuses(withFeatures(moon, { moonDie: 5 }), off(id))).toEqual({ damage: 0, thresholds: 0, evasion: 0 });
  });
});

describe("session start and rolls", () => {
  const halfling = sheetOf("bard", { name: "Pip", ancestry: { kind: "single", id: "halfling" }, hope: 1 });
  const moon = sheetOf("witch", { name: "Mira", subclassId: "moon", subclassRank: "mastery", hope: 1 });

  it("Luckbringer: no party Hope with its own steps; as before with a text-only copy", () => {
    const rng = () => 3;
    expect(sessionStartFeatures([halfling, moon], rng, scopeOf()).sheets.map((s) => s.hope)).toEqual([2, 2]);
    expect(sessionStartFeatures([halfling, moon], rng, textOnly("ancestry:halfling:luckbringer")).sheets.map((s) => s.hope)).toEqual([2, 2]);
    const start = sessionStartFeatures([halfling, moon], rng, off("ancestry:halfling:luckbringer"));
    expect(start.sheets.map((s) => s.hope)).toEqual([1, 1]);
    expect(start.notes.some((n) => n.startsWith("Luckbringer"))).toBe(false);
  });

  it("Lunar Phases: no moon die at session start", () => {
    const rng = () => 4;
    expect(sessionStartFeatures([moon], rng, scopeOf()).sheets[0]!.sessionFeatures?.moonDie).toBe(4);
    expect(sessionStartFeatures([moon], rng, off("subclass:moon:lunar-phases")).sheets[0]!.sessionFeatures?.moonDie).toBeUndefined();
  });

  it("Know the Tide: no token placed; tokens already held are still spent", () => {
    const sailor = withFeatures(sheetOf("warrior", { communityId: "seaborne" }), { tideTokens: 2 });
    const scope = off("community:seaborne:know-the-tide");
    expect(placeTideToken(sailor, "successFear", "action").placed).toBe(true);
    expect(placeTideToken(sailor, "successFear", "action", textOnly("community:seaborne:know-the-tide")).placed).toBe(true);
    expect(placeTideToken(sailor, "successFear", "action", scope).placed).toBe(false);
    expect(holdsTide(sailor, scope)).toBe(false);
    expect(holdsTide(sailor)).toBe(true);
    expect(tideTokens(spendTideTokens(sailor, 2).sheet)).toBe(0);
  });

  it("rest clean-ups of the built-in state still run (Rogue's Dodge, Hexes)", () => {
    const rogue = sheetOf("rogue", { effects: [{ id: "rogues-dodge", source: "Rogue’s Dodge", text: "+2", until: "hit", mods: { evasion: 2 } }] });
    expect(onRest(rogue, "short").effects).toEqual([]);
    const witch = sheetOf("witch", { classState: { hexes: ["Target 1"] } });
    expect(onRest(witch, "short").classState.hexes).toBeUndefined();
  });
});
