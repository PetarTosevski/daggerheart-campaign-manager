// A photo-imported character's advancements (PI1, bug dcm-d5tz): the ticked boxes of the paper sheet's level-up page
// turned into the sheet's `advancements`, `traitMarks`, subclass rank, multiclass and Combo Die, exactly as levelling up
// in the app would have produced them, so a later level-up continues from there. Pure: no framework imports, relative
// imports only (bundled into Convex and the client; the review screen calls it to list what is wrong).
//
// How a paper tick becomes a level (orchestrator defaults, .omc/plans/import-advancements.yaml):
// - Tier 2 ticks fill levels 2-4, tier 3 ticks 5-7, tier 4 ticks 8-10, up to the character's level; each level takes
//   two picks (Proficiency and Multiclass take both). Within a tier the ticks go in OPTION_ORDER, each into the first
//   level with room for it.
// - Cards: the imported cards, lowest level first, are the two starting cards, then each level's card, then each
//   "domainCard" pick's card (after its level's card); a slot skips cards not yet within reach (a multiclass domain's
//   cards wait for the multiclass).
// - The achievement Experiences of levels 2, 5 and 8 are the imported Experiences after the first two, in order.
// - Each level is checked and applied with the level-up rules (validateLevelUp / applyLevelUp, Book card reach), on a
//   stand-in sheet whose numbers can't hit a cap: the imported sheet keeps the numbers read off paper, and takes only
//   the advancement record and what follows from it. Imported advancements carry no `at`, so they can't be undone as a
//   session's level-up.

import type { MulticlassSpellcastMode } from "../domain/characters/spellcast";
import { tierForLevel } from "../domain/characters/index";
import {
  ACHIEVEMENT_LEVELS,
  applyLevelUp,
  offersOption,
  OPTION_ORDER,
  OPTION_RULES,
  TIERS,
  unlockLevel,
  validateLevelUp,
  type LevelUpChoice,
  type MulticlassChoice,
  type PickChoice,
  type Tier,
} from "../domain/level-up/index";
import { NO_HOMEBREW, type HomebrewOverlay } from "../homebrew/overlay";
import { resolveCard } from "../homebrew/resolve/card";
import { TRAIT_IDS } from "../srd/types";
import { characterSheetSchema, type Advancement, type AdvancementOption, type CharacterSheet, type SubclassRank } from "../validation/characters";
import type { AdvancementTick } from "./draft";

/** A short name per option, for the problem messages and the review's grid. */
export const OPTION_NAMES: Record<AdvancementOption, string> = {
  traits: "Character traits",
  hp: "Hit Point slot",
  stress: "Stress slot",
  experiences: "Experiences",
  domainCard: "Additional domain card",
  evasion: "Evasion",
  subclass: "Upgraded subclass",
  proficiency: "Proficiency",
  multiclass: "Multiclass",
  comboDie: "Combo Die",
};

/** The first level of each tier. */
const TIER_START: Record<Tier, number> = { 2: 2, 3: 5, 4: 8 };
const PICKS_PER_LEVEL = 2;
const STARTING_CARDS = 2;
const STARTING_EXPERIENCES = 2;

/** The levels gained within `tier` by a character at `level` (tier 2 at level 3: [2, 3]). */
export function levelsInTier(tier: Tier, level: number): number[] {
  const out: number[] = [];
  for (let l = 2; l <= level; l++) if (tierForLevel(l) === tier) out.push(l);
  return out;
}

/** The pick slots each tier's ticks must fill at `level`: two per level gained in that tier (level 3: tier 2 → 4). */
export function picksNeeded(level: number): Record<Tier, number> {
  return { 2: levelsInTier(2, level).length * PICKS_PER_LEVEL, 3: levelsInTier(3, level).length * PICKS_PER_LEVEL, 4: levelsInTier(4, level).length * PICKS_PER_LEVEL };
}

/** The pick slots the ticks of `tier` fill (Proficiency and Multiclass count two). */
export function picksTicked(ticks: readonly AdvancementTick[], tier: Tier): number {
  return ticks.filter((t) => t.tier === tier).reduce((sum, t) => sum + OPTION_RULES[t.option].cost, 0);
}

/** The domain cards the character holds: level + 1, plus one per "domainCard" tick (`cardsAllowed` of the saved sheet). */
export function importCardsAllowed(level: number, ticks: readonly AdvancementTick[]): number {
  return level + 1 + ticks.filter((t) => t.option === "domainCard").length;
}

/** The Experiences a character has at `level`: two to start, one more at levels 2, 5 and 8 (CB 109). */
export function experiencesNeeded(level: number): number {
  return STARTING_EXPERIENCES + ACHIEVEMENT_LEVELS.filter((l) => l <= level).length;
}

export type ImportAdvancementsInput = {
  level: number;
  classId: string;
  subclassId: string;
  multiclass?: MulticlassChoice;
  ticks: readonly AdvancementTick[];
  /** The imported domain card ids. */
  domainCards: readonly string[];
  /** The imported Experiences with the ids the sheet gives them, in the draft's order. */
  experiences: readonly { id: string; name: string }[];
};

export type ImportedAdvancements = {
  advancements: Advancement[];
  traitMarks: Record<string, number>;
  subclassRank: SubclassRank;
  multiclass?: CharacterSheet["multiclass"];
  /** The Combo Die's size after Combo Die picks (Brawler), or undefined (a d4). */
  comboDie?: number;
  /** Every problem, in the review's order; the import saves only when this is empty. */
  problems: string[];
};

/** Problems with the ticks themselves: an option a tier doesn't offer, too many in one option, the wrong pick count. */
function tickProblems(input: ImportAdvancementsInput): string[] {
  const problems: string[] = [];
  const needed = picksNeeded(input.level);
  for (const tier of TIERS) {
    const ticks = input.ticks.filter((t) => t.tier === tier);
    for (const option of OPTION_ORDER) {
      const rule = OPTION_RULES[option];
      const of = ticks.filter((t) => t.option === option);
      if (of.length === 0) continue;
      if (tier < rule.fromTier) problems.push(`${OPTION_NAMES[option]} isn't offered in tier ${tier}.`);
      else if (!offersOption(input, option)) problems.push(`${OPTION_NAMES[option]}: only a Brawler has a Combo Die.`);
      else if (of.length > rule.slots || of.some((t) => t.slot >= rule.slots) || new Set(of.map((t) => t.slot)).size !== of.length) {
        problems.push(`${OPTION_NAMES[option]} has ${rule.slots === 1 ? "one box" : `${rule.slots} boxes`} in tier ${tier}.`);
      }
    }
    const have = picksTicked(input.ticks, tier);
    if (have === needed[tier]) continue;
    if (needed[tier] === 0) problems.push(`Tier ${tier} opens at level ${TIER_START[tier]}: untick its advancements.`);
    else problems.push(`Tier ${tier} needs ${needed[tier]} advancement picks at level ${input.level} (two per level, Proficiency and Multiclass take both); ${have} ticked.`);
  }
  return problems;
}

/** A tier's ticks packed into its levels, in OPTION_ORDER, each into the first level with room. Null when they don't fit. */
function packTier(ticks: readonly AdvancementTick[], levels: readonly number[]): Map<number, AdvancementTick[]> | null {
  const sorted = [...ticks].sort((a, b) => OPTION_ORDER.indexOf(a.option) - OPTION_ORDER.indexOf(b.option) || a.slot - b.slot);
  const out = new Map<number, AdvancementTick[]>(levels.map((l) => [l, []]));
  const room = (l: number) => PICKS_PER_LEVEL - (out.get(l) ?? []).reduce((sum, t) => sum + OPTION_RULES[t.option].cost, 0);
  for (const tick of sorted) {
    const level = levels.find((l) => room(l) >= OPTION_RULES[tick.option].cost);
    if (level === undefined) return null;
    out.get(level)!.push(tick);
  }
  return out;
}

/** A level-1 sheet of the class whose numbers stay clear of every cap while the picks are applied. */
function standIn(input: ImportAdvancementsInput, cards: string[]): CharacterSheet {
  return characterSheetSchema.parse({
    name: "Import",
    pronouns: "",
    description: "",
    level: 1,
    classId: input.classId,
    subclassId: input.subclassId,
    ancestry: { kind: "single", id: "elf" },
    communityId: "wildborne",
    traits: Object.fromEntries(TRAIT_IDS.map((t) => [t, 0])),
    traitMarks: {},
    evasion: 10,
    hpMax: 5,
    hp: 0,
    stressMax: 5,
    stress: 0,
    hope: 2,
    scars: 0,
    armorMarked: 0,
    proficiency: 1,
    primaryWeaponId: "",
    inventory: [],
    gold: { handfuls: 0, bags: 0, chest: false },
    experiences: input.experiences.slice(0, STARTING_EXPERIENCES).map((e) => ({ id: e.id, name: "Experience", value: 2 })),
    domainCards: { owned: cards, loadout: cards },
    background: [],
    connections: [],
    notes: "",
  });
}

/** A tick as the level-up's pick: trait ids as they are, Experiences from draft positions to ids. */
function pickOf(tick: AdvancementTick, input: ImportAdvancementsInput): PickChoice {
  if (tick.option === "experiences") return { option: tick.option, tier: tick.tier, targets: (tick.targets ?? []).map((i) => input.experiences[Number(i)]?.id ?? `missing-${i}`) };
  if (tick.option === "traits") return { option: tick.option, tier: tick.tier, targets: tick.targets ?? [] };
  return { option: tick.option, tier: tick.tier };
}

/**
 * The advancement record of an imported character at `input.level`, built level by level with the level-up rules, and
 * every problem with it. `allowExpansion`: the campaign uses Hope & Fear (cards and multiclass classes).
 * `multiclassSpellcast`: the campaign's house rule for the multiclass Spellcast trait (dcm-jh6d.72). `overlay`: the
 * campaign's homebrew (plan homebrew HB20), for the levels and domains of the cards.
 */
export function importAdvancements(
  input: ImportAdvancementsInput,
  allowExpansion: boolean,
  multiclassSpellcast: MulticlassSpellcastMode = "book",
  overlay: HomebrewOverlay = NO_HOMEBREW,
): ImportedAdvancements {
  const empty: ImportedAdvancements = { advancements: [], traitMarks: {}, subclassRank: "foundation", problems: [] };
  if (!Number.isInteger(input.level) || input.level < 1 || input.level > 10) return { ...empty, problems: ["Fill in the level."] };

  const problems = tickProblems(input);
  const allowed = importCardsAllowed(input.level, input.ticks);
  if (input.domainCards.length !== allowed) {
    const extra = input.ticks.some((t) => t.option === "domainCard") ? " with the additional domain card advancement" : "";
    problems.push(`A level ${input.level} character has exactly ${allowed} domain cards${extra}; ${input.domainCards.length} chosen.`);
  }
  const experiences = experiencesNeeded(input.level);
  // Only the achievements need them (they point at imported Experiences); a level 1 import may list fewer.
  if (input.level >= 2 && input.experiences.length < experiences) {
    problems.push(`A level ${input.level} character has at least ${experiences} Experiences (two to start, one more at levels 2, 5 and 8); ${input.experiences.length} listed.`);
  }
  if (problems.length > 0) return { ...empty, problems };

  const byLevel = new Map<number, AdvancementTick[]>();
  for (const tier of TIERS) {
    const packed = packTier(
      input.ticks.filter((t) => t.tier === tier),
      levelsInTier(tier, input.level),
    );
    if (packed === null) return { ...empty, problems: [`Tier ${tier}'s advancements don't fit two picks per level: Proficiency and Multiclass take a whole level.`] };
    for (const [level, ticks] of packed) byLevel.set(level, ticks);
  }

  // Lowest level first, ties in the imported order; each slot takes the first card within reach at its level (a
  // multiclass domain's cards only from the multiclass on), else the first left, which validateLevelUp then refuses.
  const queue = [...input.domainCards].sort((a, b) => (resolveCard(overlay, a)?.level ?? 99) - (resolveCard(overlay, b)?.level ?? 99));
  const takeCard = (level: number, multiclass: MulticlassChoice | undefined): string => {
    const reach = { classId: input.classId, multiclass };
    const at = queue.findIndex((id) => {
      const card = resolveCard(overlay, id);
      return card !== undefined && (unlockLevel(reach, card) ?? Infinity) <= level;
    });
    return queue.splice(Math.max(at, 0), 1)[0] ?? "";
  };
  const starting = Array.from({ length: STARTING_CARDS }, () => takeCard(1, undefined)).filter((id) => id !== "");
  let sheet = standIn(input, starting);
  const ctx = { allowExpansion, domainCardLevels: "book" as const, multiclassSpellcast, overlay };
  let achievement = STARTING_EXPERIENCES;

  for (let level = 2; level <= input.level; level++) {
    const ticks = byLevel.get(level) ?? [];
    const multiclass = sheet.multiclass ?? (ticks.some((t) => t.option === "multiclass") ? input.multiclass : undefined);
    const cardId = takeCard(level, multiclass);
    const picks = ticks.map((tick) => {
      const pick = pickOf(tick, input);
      return tick.option === "domainCard" ? { ...pick, targets: [takeCard(level, multiclass)] } : pick;
    });
    const gained = ACHIEVEMENT_LEVELS.includes(level) ? input.experiences[achievement] : undefined;
    const choice: LevelUpChoice = {
      picks,
      cardId,
      ...(gained ? { experienceName: gained.name } : {}),
      ...(ticks.some((t) => t.option === "multiclass") && input.multiclass ? { multiclass: input.multiclass } : {}),
    };
    const found = validateLevelUp(sheet, choice, ctx);
    if (found.length > 0) return { ...empty, problems: found.map((p) => `Level ${level}: ${p}`) };
    sheet = applyLevelUp(sheet, choice, { ...ctx, newId: () => gained!.id });
    if (gained) achievement += 1;
  }

  return {
    advancements: sheet.advancements,
    traitMarks: sheet.traitMarks,
    subclassRank: sheet.subclassRank,
    ...(sheet.multiclass ? { multiclass: sheet.multiclass } : {}),
    ...(sheet.classState.comboDie === undefined ? {} : { comboDie: sheet.classState.comboDie }),
    problems: [],
  };
}
