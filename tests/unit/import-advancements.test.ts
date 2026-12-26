import { describe, expect, it } from "vitest";

import { applyLevelUp, availableOptions, cardsAllowed, isMarked, type LevelUpChoice } from "@/lib/domain/level-up";
import { RuleError } from "@/lib/errors/app-error";
import { NO_HOMEBREW } from "@/lib/homebrew/overlay";
import { importAdvancements, importCardsAllowed, picksNeeded } from "@/lib/import/advancements";
import type { AdvancementTick, ImportDraft } from "@/lib/import/draft";
import { importProblem, sheetFromImport } from "@/lib/import/sheet";
import { TRAIT_IDS } from "@/lib/srd/types";
import { characterSheetSchema, type CharacterSheet } from "@/lib/validation/characters";

import { validDraft } from "../fixtures/photo-import";

// PI1 (bug dcm-d5tz): an imported level 2+ character carries the advancements the paper sheet's ticks show, so a
// later level-up continues exactly as if it had levelled up in the app.

const ctx = { allowExpansion: false, newId: () => "new", overlay: NO_HOMEBREW };

/** A level 3 Warrior with tier 2 equipment, four cards and three Experiences; `ticks` are its tier 2 boxes. */
function level3(ticks: AdvancementTick[], overrides: Partial<ImportDraft> = {}): ImportDraft {
  return validDraft({
    level: 3,
    primaryWeaponId: "battleaxe",
    secondaryWeaponId: undefined,
    armorId: undefined,
    experiences: [
      { name: "Sellsword", value: 2 },
      { name: "Mountain Guide", value: 2 },
      { name: "Tavern Brawler", value: 2 },
    ],
    domainCards: ["get-back-up", "whirlwind", "reckless", "scramble"],
    advancementTicks: ticks,
    ...overrides,
  });
}

const TRAITS_HP_STRESS_EVASION: AdvancementTick[] = [
  { tier: 2, option: "traits", slot: 0, targets: ["agility", "finesse"] },
  { tier: 2, option: "hp", slot: 0 },
  { tier: 2, option: "stress", slot: 0 },
  { tier: 2, option: "evasion", slot: 0 },
];

let ids = 0;
const imported = (draft: ImportDraft): CharacterSheet => characterSheetSchema.parse(sheetFromImport(draft, false, () => `id-${ids++}`));

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof RuleError ? error.code : "other";
  }
}

/** The same character levelled up in the app: a level 1 import, then levels 2 and 3 with the same picks. */
function inApp(): CharacterSheet {
  const start = imported(level3([], { level: 1, experiences: level3([]).experiences.slice(0, 2), domainCards: ["get-back-up", "whirlwind"] }));
  const level2: LevelUpChoice = { picks: [{ option: "hp", tier: 2 }, { option: "stress", tier: 2 }], cardId: "reckless", experienceName: "Tavern Brawler" };
  const level3Choice: LevelUpChoice = { picks: [{ option: "traits", tier: 2, targets: ["agility", "finesse"] }, { option: "evasion", tier: 2 }], cardId: "scramble" };
  return applyLevelUp(applyLevelUp(start, level2, ctx), level3Choice, ctx);
}

const marks = (sheet: CharacterSheet) => TRAIT_IDS.map((t) => [t, isMarked(sheet, t)]);
const offered = (sheet: CharacterSheet) => availableOptions(sheet);

describe("importing advancements (PI1)", () => {
  it("saves a level 3's advancements and trait marks so a level-up continues as in the app", () => {
    const sheet = imported(level3(TRAITS_HP_STRESS_EVASION));
    expect(sheet.advancements.map((a) => a.level)).toEqual([2, 3]);
    expect(sheet.advancements.every((a) => a.at === undefined)).toBe(true);
    expect(sheet.advancements[0]!.experienceId).toBe(sheet.experiences[2]!.id);
    expect(sheet.traitMarks).toEqual({ agility: 1, finesse: 1 });
    expect(sheet.advancements.flatMap((a) => a.picks.map((p) => p.option)).sort()).toEqual(["evasion", "hp", "stress", "traits"]);
    // The numbers read off paper stay as they were: the picks are a record, not applied again.
    expect(sheet.hpMax).toBe(7);

    const app = inApp();
    expect(offered(sheet)).toEqual(offered(app));
    expect(marks(sheet)).toEqual(marks(app));

    // Level 4: agility is marked on both; the same choice gives the same result.
    const marked: LevelUpChoice = { picks: [{ option: "traits", tier: 2, targets: ["agility", "strength"] }, { option: "hp", tier: 2 }], cardId: "deadly-focus" };
    expect(() => applyLevelUp(sheet, marked, ctx)).toThrow(/agility is marked/);
    expect(() => applyLevelUp(app, marked, ctx)).toThrow(/agility is marked/);
    const next: LevelUpChoice = { picks: [{ option: "traits", tier: 2, targets: ["strength", "presence"] }, { option: "hp", tier: 2 }], cardId: "deadly-focus" };
    const sheet4 = applyLevelUp(sheet, next, ctx);
    const app4 = applyLevelUp(app, next, ctx);
    expect(offered(sheet4)).toEqual(offered(app4));
    expect(marks(sheet4)).toEqual(marks(app4));
    expect(cardsAllowed(sheet4)).toBe(cardsAllowed(app4));
  });

  it("needs exactly the picks the level implies, from options the tier offers", () => {
    expect(picksNeeded(3)).toEqual({ 2: 4, 3: 0, 4: 0 });
    expect(picksNeeded(6)).toEqual({ 2: 6, 3: 4, 4: 0 });
    expect(importProblem(level3(TRAITS_HP_STRESS_EVASION.slice(0, 2)), false)).toBe(
      "Tier 2 needs 4 advancement picks at level 3 (two per level, Proficiency and Multiclass take both); 2 ticked.",
    );
    expect(codeOf(() => sheetFromImport(level3(TRAITS_HP_STRESS_EVASION.slice(0, 3)), false))).toBe("PHOTO_IMPORT_RULE");
    expect(importProblem(level3([...TRAITS_HP_STRESS_EVASION.slice(0, 2), { tier: 2, option: "proficiency", slot: 0 }]), false)).toBe("Proficiency isn't offered in tier 2.");
    expect(importProblem(level3([...TRAITS_HP_STRESS_EVASION, { tier: 3, option: "hp", slot: 0 }]), false)).toBe("Tier 3 opens at level 5: untick its advancements.");
    expect(importProblem(level3([...TRAITS_HP_STRESS_EVASION.slice(0, 3), { tier: 2, option: "comboDie", slot: 0 }]), false)).toBe("Combo Die: only a Brawler has a Combo Die.");
    const twoEvasion: AdvancementTick[] = [...TRAITS_HP_STRESS_EVASION.slice(0, 3), { tier: 2, option: "evasion", slot: 0 }, { tier: 2, option: "evasion", slot: 0 }];
    expect(importProblem(level3(twoEvasion.slice(1)), false)).toBe("Evasion has one box in tier 2.");
    // A level 1 import has no ticks: drafts from before PI1 (no advancementTicks) still save.
    expect(importProblem(level3([], { level: 1, experiences: [{ name: "A", value: 2 }, { name: "B", value: 2 }], domainCards: ["get-back-up", "whirlwind"], advancementTicks: undefined }), false)).toBeNull();
  });

  it("refuses one card too many or too few, and a domain card tick raises the count by one", () => {
    expect(importProblem(level3(TRAITS_HP_STRESS_EVASION), false)).toBeNull();
    expect(importProblem(level3(TRAITS_HP_STRESS_EVASION, { domainCards: ["get-back-up", "whirlwind", "reckless"] }), false)).toBe("A level 3 character has exactly 4 domain cards; 3 chosen.");
    const five = ["get-back-up", "whirlwind", "reckless", "scramble", "not-good-enough"];
    expect(codeOf(() => sheetFromImport(level3(TRAITS_HP_STRESS_EVASION, { domainCards: five }), false))).toBe("PHOTO_IMPORT_RULE");

    const withCard: AdvancementTick[] = [...TRAITS_HP_STRESS_EVASION.slice(0, 3), { tier: 2, option: "domainCard", slot: 0 }];
    expect(importCardsAllowed(3, withCard)).toBe(5);
    expect(importProblem(level3(withCard), false)).toBe("A level 3 character has exactly 5 domain cards with the additional domain card advancement; 4 chosen.");
    const sheet = imported(level3(withCard, { domainCards: five }));
    expect(cardsAllowed(sheet)).toBe(5);
    expect(sheet.domainCards.owned).toHaveLength(5);
    // Lowest first: two level 1 cards start, level 2 takes the third; level 3 (stress + domain card, OPTION_ORDER) takes
    // Reckless, then its domain card pick Scramble.
    expect(sheet.advancements.map((a) => [a.cardId, ...a.picks.flatMap((p) => (p.option === "domainCard" ? (p.targets ?? []) : []))])).toEqual([
      ["not-good-enough"],
      ["reckless", "scramble"],
    ]);
  });

  it("needs the achievement Experiences and points them at the imported ones in order", () => {
    expect(importProblem(level3(TRAITS_HP_STRESS_EVASION, { experiences: [{ name: "Sellsword", value: 2 }, { name: "Guide", value: 2 }] }), false)).toBe(
      "A level 3 character has at least 3 Experiences (two to start, one more at levels 2, 5 and 8); 2 listed.",
    );
    const sheet = imported(validDraft());
    expect(sheet.advancements.filter((a) => a.experienceId).map((a) => [a.level, sheet.experiences.find((e) => e.id === a.experienceId)?.name])).toEqual([
      [2, "Tavern Brawler"],
      [5, "Old Soldier"],
    ]);
  });

  it("maps an Experiences tick's draft positions to the sheet's Experience ids", () => {
    const ticks: AdvancementTick[] = [...TRAITS_HP_STRESS_EVASION.slice(0, 3), { tier: 2, option: "experiences", slot: 0, targets: ["0", "1"] }];
    const sheet = imported(level3(ticks));
    const pick = sheet.advancements.flatMap((a) => a.picks).find((p) => p.option === "experiences");
    expect(pick?.targets).toEqual([sheet.experiences[0]!.id, sheet.experiences[1]!.id]);
    expect(importProblem(level3([...TRAITS_HP_STRESS_EVASION.slice(0, 3), { tier: 2, option: "experiences", slot: 0 }]), false)).toBe("Level 3: Choose two different Experiences.");
  });

  it("refuses a traits tick without two traits and a second tick on a trait marked this tier", () => {
    const noTargets: AdvancementTick[] = [{ tier: 2, option: "traits", slot: 0 }, ...TRAITS_HP_STRESS_EVASION.slice(1)];
    expect(importProblem(level3(noTargets), false)).toBe("Level 2: Choose two different character traits.");
    const twice: AdvancementTick[] = [...TRAITS_HP_STRESS_EVASION.slice(0, 2), { tier: 2, option: "traits", slot: 1, targets: ["agility", "strength"] }, TRAITS_HP_STRESS_EVASION[3]!];
    expect(importProblem(level3(twice), false)).toBe("Level 2: agility is marked this tier.");
  });

  it("imports a multiclass with its domain's cards and crosses out the tier's upgraded subclass", () => {
    const tier2 = validDraft().advancementTicks!.filter((t) => t.tier === 2);
    const draft = validDraft({
      advancementTicks: [...tier2, { tier: 3, option: "multiclass", slot: 0 }],
      domainCards: ["get-back-up", "whirlwind", "reckless", "scramble", "deadly-focus", "deft-deceiver"],
    });
    expect(importProblem(draft, false)).toBe("Choose the class you multiclassed into.");
    const sheet = imported({ ...draft, multiclass: { classId: "rogue", domainId: "grace", subclassId: "nightwalker" } });
    expect(sheet.multiclass).toMatchObject({ classId: "rogue", domainId: "grace", subclassId: "nightwalker" });
    expect(sheet.advancements.at(-1)).toMatchObject({ level: 5, cardId: "deft-deceiver" });
    expect(sheet.traitMarks).toEqual({});
    expect(availableOptions(sheet).find((o) => o.tier === 3 && o.option === "subclass")?.blocked).toBe("Multiclassing in this tier crossed it out.");
    // The multiclass domain's card without the multiclass is outside the class's domains.
    expect(importProblem({ ...draft, advancementTicks: validDraft().advancementTicks }, false)).toBe("Domain cards must come from the class's domains.");
  });

  it("raises the subclass rank for an upgraded subclass tick", () => {
    const tier2 = validDraft().advancementTicks!.filter((t) => t.tier === 2);
    const sheet = imported(validDraft({ advancementTicks: [...tier2, { tier: 3, option: "subclass", slot: 0 }, { tier: 3, option: "hp", slot: 0 }] }));
    expect(sheet.subclassRank).toBe("specialization");
    expect(availableOptions(sheet).find((o) => o.tier === 3 && o.option === "multiclass")?.blocked).toBe("The upgraded subclass in this tier crossed it out.");
  });

  it("reports every problem at once for the review", () => {
    const result = importAdvancements(
      { level: 3, classId: "warrior", subclassId: "call-of-the-brave", ticks: [{ tier: 2, option: "proficiency", slot: 0 }], domainCards: [], experiences: [] },
      false,
    );
    expect(result.problems).toEqual([
      "Proficiency isn't offered in tier 2.",
      "Tier 2 needs 4 advancement picks at level 3 (two per level, Proficiency and Multiclass take both); 2 ticked.",
      "A level 3 character has exactly 4 domain cards; 0 chosen.",
      "A level 3 character has at least 3 Experiences (two to start, one more at levels 2, 5 and 8); 0 listed.",
    ]);
    expect(importAdvancements({ level: Number.NaN, classId: "warrior", subclassId: "", ticks: [], domainCards: [], experiences: [] }, false).problems).toEqual(["Fill in the level."]);
  });
});
