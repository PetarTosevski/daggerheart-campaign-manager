// Plan homebrew, HB4: `scope.overlay` (FeatureScope) is the campaign's homebrew: the equipped weapons and armor resolve
// through it (a replacing or beside row's numbers and feature line), and so do the held features and their passives.
// No scope at all: the SRD's, and a replaced feature reads as it stands (the numbers as before homebrew, `homebrewCounts`);
// in src and convex a caller must pass the argument, `undefined` included (ESLint `homebrew/scope-argument`). Marked Armor Slots above a lowered Armor Score are clamped on read (`armorMarked`), never written.
// HB13: a homebrew item whose effects have a passive use gets its bonus from them only: the "+1 to Armor Score" of its
// printed line is not also parsed (`equipmentModifiers`), so nothing counts twice.
import { entryEffectsOf } from "../../homebrew/resolve/effects";
import { resolveArmor } from "../../homebrew/resolve/armor";
import { resolveWeapon } from "../../homebrew/resolve/weapon";
import { NO_HOMEBREW } from "../../homebrew/overlay";
import type { HomebrewBase } from "../../homebrew/types";
import { augmentDefense } from "../../frames/extras/motherboard-defense";
import { overrideEvasion } from "../class-features/hooks";
import type { FeatureScope } from "../class-features/types";
import { lunarBonuses } from "../session-features/lunar";
import type { CharacterSheet } from "../../validation/characters";
import { TRAIT_IDS, type TraitId } from "../../srd/types";
import { cardPassives, cardTraitBonuses, type CardPassiveSheet } from "../feature-effects/card-passives";
import { passiveMods, type PassiveSheet, type PassiveState } from "../feature-effects/passives";
import { permanentThresholds } from "../level-up/on-choose";
import { damageThresholds, equipmentModifiers, type Thresholds } from "./index";

type SubclassBonus = { thresholds?: number; severe?: number; evasion?: number };

/** What the passive feature tables read from the sheet (all optional: partial sheets hold what they name). */
type SubclassFields = Partial<Pick<CharacterSheet, "subclassId" | "subclassRank" | "multiclass">> & PassiveSheet;

/** What the passives of the loadout's domain cards read (dcm-i4h8); a partial sheet without `domainCards` holds none. */
type CardFields = Partial<Pick<CharacterSheet, "domainCards" | "traits">>;

/** The Lunar Phases die (session-features): a Moon Witch's Waning adds Evasion, Full adds to both thresholds (HF 17). */
type MoonFields = Partial<Pick<CharacterSheet, "sessionFeatures">>;

/** The moon die's bonuses; all 0 without a mastery Moon Witch holding a die (E6: such sheets are unchanged). */
function moon(sheet: SubclassFields & MoonFields, scope: FeatureScope | undefined) {
  return sheet.subclassId === undefined ? { evasion: 0, thresholds: 0 } : lunarBonuses({ ...sheet, subclassId: sheet.subclassId }, scope);
}

/**
 * Summed always-on bonuses of the subclass cards held, plus a multiclass foundation card (CB 111), read from the feature
 * tables (Unwavering, Fleeting Shadow, Ascendant, Rugged, ...). `thresholds` is the bonus to both thresholds, `severe` the
 * part that only the Severe threshold gets.
 */
export function subclassBonuses(sheet: SubclassFields, scope?: FeatureScope): Required<SubclassBonus> {
  const m = passiveMods(sheet, {}, ownedScope(scope), (f) => f.source === "subclass");
  return { thresholds: m.majorThreshold, severe: m.severeThreshold - m.majorThreshold, evasion: m.evasion };
}

/**
 * Plan homebrew, HB13: whether a homebrew item's effects hold a passive use. Its printed feature line's modifiers are
 * then left to those effects (derivedDefense does not parse the line), so a bonus written in both counts once.
 */
export function hasPassiveEffects(row: HomebrewBase | undefined): boolean {
  const uses = row === undefined ? undefined : entryEffectsOf(row)?.uses;
  return Array.isArray(uses) && uses.some((u: unknown) => (u as { activation?: { kind?: unknown } } | null)?.activation?.kind === "passive");
}

/** The loadout's card passives, with the traits after every passive bonus (a sheet without traits reads 0). */
function cards(sheet: CardPassiveSheet, scope: FeatureScope | undefined, state: PassiveState) {
  const traits = () => derivedTraits({ ...sheet, traits: sheet.traits ?? (Object.fromEntries(TRAIT_IDS.map((id) => [id, 0])) as CharacterSheet["traits"]) }, scope, state);
  return cardPassives(sheet, state, scope?.overlay ?? NO_HOMEBREW, traits);
}

const ownedScope = (scope: FeatureScope | undefined) => (scope === undefined ? undefined : { hopeAndFear: scope.hopeAndFear, overlay: scope.overlay });

/**
 * Evasion and Armor Score after equipped items' modifiers, subclass bonuses,
 * the active weapon override's Evasion (Brawler's Strike +1, HF 10; needs
 * `classId` and `proficiency`), installed Ikonis augments (Motherboard:
 * Guard, Deny, Block, CB 301-303) and a Waning moon die (+1, Lunar Phases,
 * HF 17; `scope` as in `holdsLunarPhases`, default: allowed); `evasion` on the sheet is the base. A Beastform's
 * Evasion bonus is a passive of the drawer's table (DA9, B1: CB p.30 "add their Evasion bonus to your Evasion").
 * The loadout's domain cards add their passive bonuses (Armorer, Untouchable); Bare Bones sets the base Armor Score.
 * `armorMarked`: the sheet's marked Armor Slots, at most the Armor Score (HB4: a lowered homebrew Armor Score).
 */
export function derivedDefense(
  sheet: Pick<CharacterSheet, "evasion" | "primaryWeaponId" | "secondaryWeaponId" | "armorId"> & SubclassFields & MoonFields & CardFields & Partial<Pick<CharacterSheet, "classId" | "proficiency">>,
  installedAugments: readonly string[] = [],
  scope?: FeatureScope,
  state: PassiveState = {},
) {
  const overlay = scope?.overlay ?? NO_HOMEBREW;
  const items = [resolveWeapon(overlay, sheet.primaryWeaponId), sheet.secondaryWeaponId ? resolveWeapon(overlay, sheet.secondaryWeaponId) : undefined];
  const armor = sheet.armorId ? resolveArmor(overlay, sheet.armorId) : undefined;
  // HB13: a homebrew item with passive effects gets its bonus from them, not from its printed line too.
  const weaponLine = (id: string | null | undefined, w: (typeof items)[number]) => (id && hasPassiveEffects(overlay.weapons.get(id)) ? undefined : w?.feature?.text);
  const armorLine = sheet.armorId && hasPassiveEffects(overlay.armor.get(sheet.armorId)) ? undefined : armor?.feature?.text;
  const mods = equipmentModifiers([weaponLine(sheet.primaryWeaponId, items[0]), weaponLine(sheet.secondaryWeaponId, items[1]), armorLine]);
  const subclassEvasion = subclassBonuses(sheet, scope).evasion;
  const passives = passiveMods(sheet, state, ownedScope(scope));
  const card = cards(sheet, scope, state);
  const augments = augmentDefense(installedAugments);
  const { classId, proficiency } = sheet;
  const weaponEvasion =
    classId !== undefined && proficiency !== undefined
      ? overrideEvasion({ classId, proficiency, primaryWeaponId: sheet.primaryWeaponId, secondaryWeaponId: sheet.secondaryWeaponId, multiclass: sheet.multiclass }, overlay)
      : 0;
  const armorScore = Math.max(0, (card.base.armorScore ?? armor?.baseScore ?? 0) + mods.armorScore + augments.armorScore + passives.armorScore + card.armorScore);
  return {
    evasion: sheet.evasion + mods.evasion + passives.evasion + card.evasion + weaponEvasion + augments.evasion + moon(sheet, scope).evasion,
    evasionModifier: mods.evasion + augments.evasion,
    subclassEvasion,
    armorScore,
    armorMarked: Math.min(sheet.armorMarked ?? 0, armorScore),
  };
}

/**
 * The traits with the passive features' trait bonuses (DA9, B1: user 2026-10-29, dcm-bxp.99.19.19): a Beastform's
 * statistics (CB p.30: "use the trait specified in their statistics"; CB p.32: "While transformed, you gain a bonus to the
 * listed trait") and Evolved's "+1 [+2] bonus to the trait used by this form" (CB p.34-35) come from the drawer's table
 * through `passiveMods`, no longer from D5's Beastform effect. Pass the sheet after `withEffects` (Evolution's +1 and
 * other effects stay effects); an older sheet whose Beastform effect still carries the mods is not counted twice.
 *
 * The loadout's cards add theirs too (Bone-Touched's +1 Agility).
 *
 * ```ts
 * derivedTraits(withEffects(sheet)).agility;   // Agile Scout: + 1
 * ```
 */
export function derivedTraits<T extends Pick<CharacterSheet, "traits"> & SubclassFields & CardFields>(sheet: T, scope?: FeatureScope, state: PassiveState = {}): CharacterSheet["traits"] {
  const traits = { ...sheet.traits };
  for (const bonus of [passiveMods(sheet, state, ownedScope(scope)).traits, cardTraitBonuses(sheet, state, scope?.overlay ?? NO_HOMEBREW)]) {
    for (const [id, delta] of Object.entries(bonus) as [TraitId, number][]) traits[id] += delta;
  }
  return traits;
}

/** The sheet with `derivedTraits` in place of its traits (for the callers that read `withEffects(sheet).traits`). */
export function withPassiveTraits<T extends Pick<CharacterSheet, "traits"> & SubclassFields & CardFields>(sheet: T, scope?: FeatureScope, state: PassiveState = {}): T {
  return { ...sheet, traits: derivedTraits(sheet, scope, state) };
}

/**
 * Damage thresholds: armor base + level (CB 18, 111) + the passive features' bonuses (Unwavering, Shell, Stoneskin, Rugged,
 * ...; the Severe threshold alone for Ascendant and Rugged) + a Full moon die (+3 to both, HF 17) + the permanent bonuses
 * of chosen cards (plan lanes-2 E8.4, dcm-u9pv: Vitality's "+2 bonus to your damage thresholds", CB p.330, recorded in
 * `slotBonuses` by level-up/on-choose.ts) + the passive bonuses of the loadout's cards (Fortified Armor, Rise Up). Bare Bones
 * sets the base thresholds in place of the armor's.
 */
export function derivedThresholds(
  sheet: Pick<CharacterSheet, "level" | "armorId"> & SubclassFields & MoonFields & CardFields & Partial<Pick<CharacterSheet, "slotBonuses">>,
  scope?: FeatureScope,
  state: PassiveState = {},
): Thresholds {
  const armor = sheet.armorId ? resolveArmor(scope?.overlay ?? NO_HOMEBREW, sheet.armorId) : undefined;
  const passives = passiveMods(sheet, state, ownedScope(scope));
  const chosen = permanentThresholds(sheet);
  const card = cards(sheet, scope, state);
  const { majorThreshold, severeThreshold } = card.base;
  const base = majorThreshold !== undefined && severeThreshold !== undefined ? { major: majorThreshold, severe: severeThreshold } : (armor?.baseThresholds ?? null);
  const t = damageThresholds(sheet.level, base, passives.majorThreshold + moon(sheet, scope).thresholds + chosen.major + card.majorThreshold);
  return { major: t.major, severe: t.severe + (passives.severeThreshold - passives.majorThreshold) + (chosen.severe - chosen.major) + (card.severeThreshold - card.majorThreshold) };
}
