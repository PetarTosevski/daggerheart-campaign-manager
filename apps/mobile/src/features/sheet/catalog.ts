import { hopeMax, MAX_LEVEL, scarsMax, tierForLevel } from "../../../../../src/lib/domain/characters";
import { derivedDefense, derivedThresholds } from "../../../../../src/lib/domain/characters/derived";
import { withEffects } from "../../../../../src/lib/domain/characters/effects";
import { spellcastTraitOf } from "../../../../../src/lib/domain/characters/spellcast";
import type { FeatureScope } from "../../../../../src/lib/domain/class-features/types";
import { cardsWithin } from "../../../../../src/lib/domain/level-up";
import { MOVE_LABELS, REST_MOVES, type RestKind, type RestMove } from "../../../../../src/lib/domain/rest/moves";
import { besideItemIds } from "../../../../../src/lib/equipment-rules";
import { isEmptyOverlay, NO_HOMEBREW, type HomebrewOverlay } from "../../../../../src/lib/homebrew/overlay";
import { resolveArmor } from "../../../../../src/lib/homebrew/resolve/armor";
import { resolveCard } from "../../../../../src/lib/homebrew/resolve/card";
import { resolveWeapon } from "../../../../../src/lib/homebrew/resolve/weapon";
import type { HomebrewMark } from "../../../../../src/lib/homebrew/types";
import { sourcesFor } from "../../../../../src/lib/party/level-up";
import { ARMOR as TIER1_ARMOR, WEAPONS as TIER1_WEAPONS } from "../../../../../src/lib/srd/equipment";
import { TIERED_ARMOR, TIERED_WEAPONS } from "../../../../../src/lib/srd/equipment-tiers";
import { CLASSES } from "../../../../../src/lib/srd/classes";
import { DOMAINS } from "../../../../../src/lib/srd/domains";
import { ANCESTRIES, COMMUNITIES } from "../../../../../src/lib/srd/heritage";
import { SUBCLASSES } from "../../../../../src/lib/srd/subclasses";
import { TRAIT_IDS, type TraitId } from "../../../../../src/lib/srd/types";

import type { Ancestry, SheetData } from "./types";

const WEAPONS = [...TIER1_WEAPONS, ...TIERED_WEAPONS];
const ARMOR = [...TIER1_ARMOR, ...TIERED_ARMOR];

export { hopeMax, MOVE_LABELS, REST_MOVES, scarsMax, TRAIT_IDS };
export type { RestKind, RestMove, TraitId };

export function className(id: string): string {
  return CLASSES.find((item) => item.id === id)?.name ?? id;
}

export function classDomains(id: string): readonly string[] {
  return CLASSES.find((item) => item.id === id)?.domains ?? [];
}

export function subclassName(id: string): string {
  return SUBCLASSES.find((item) => item.id === id)?.name ?? id;
}

export function domainName(id: string): string {
  return DOMAINS.find((item) => item.id === id)?.name ?? id;
}

export function communityName(id: string): string {
  return COMMUNITIES.find((item) => item.id === id)?.name ?? id;
}

export function ancestryName(id: string): string {
  return ANCESTRIES.find((item) => item.id === id)?.name ?? id;
}

export function ancestryLabel(ancestry: Ancestry): string {
  if (ancestry.kind === "single") return ancestryName(ancestry.id);
  if (ancestry.kind === "mixed") {
    return ancestry.name || `${ancestryName(ancestry.first)} / ${ancestryName(ancestry.second)}`;
  }
  return `Shapeshifter (${ancestryName(ancestry.form)} form)`;
}

export function heritageLine(sheet: Pick<SheetData, "ancestry" | "communityId">): string {
  return [ancestryLabel(sheet.ancestry), communityName(sheet.communityId)].filter(Boolean).join(" · ");
}

/** What a name on the sheet carries when the campaign's own version answers (docs/glossary.md, "Homebrew"). */
export function homebrewTag(item: { homebrew?: unknown } | null | undefined): string {
  return item?.homebrew ? " · Homebrew" : "";
}

/** A card as the campaign has it (plan homebrew HB19); an unknown id shows as itself. */
export function cardOf(id: string, overlay: HomebrewOverlay = NO_HOMEBREW): { name: string; recall: number; homebrew?: HomebrewMark } {
  const card = resolveCard(overlay, id);
  return card ? { name: card.name, recall: card.recallCost, homebrew: card.homebrew } : { name: id, recall: 0 };
}

/** A weapon as the campaign has it, its name marked when it is homebrew. */
export function weaponOf(
  id: string | undefined,
  overlay: HomebrewOverlay = NO_HOMEBREW,
): { name: string; range: string; damage: string; trait: string } | null {
  if (!id) return null;
  const weapon = resolveWeapon(overlay, id);
  if (!weapon) return { name: id, range: "", damage: "", trait: "" };
  return { name: `${weapon.name}${homebrewTag(weapon)}`, range: weapon.range, damage: weapon.damage, trait: weapon.trait };
}

/** An armor as the campaign has it, its name marked when it is homebrew. */
export function armorOf(
  id: string | undefined,
  overlay: HomebrewOverlay = NO_HOMEBREW,
): { name: string; score: number; major: number; severe: number } | null {
  if (!id) return null;
  const armor = resolveArmor(overlay, id);
  if (!armor) return { name: id, score: 0, major: 0, severe: 0 };
  return {
    name: `${armor.name}${homebrewTag(armor)}`,
    score: armor.baseScore,
    major: armor.baseThresholds.major,
    severe: armor.baseThresholds.severe,
  };
}

/** The scope only when the campaign has homebrew: the sheet's numbers without any stay as they were (as HB18's roster). */
function homebrewScope(scope: FeatureScope | undefined): FeatureScope | undefined {
  return scope?.overlay === undefined || isEmptyOverlay(scope.overlay) ? undefined : scope;
}

/**
 * What a call without the campaign's overlay reads of given features that take another's place (HB12b): the pairs as
 * they stand. With an empty overlay (no homebrew, switched off, or still loading) the replaced one is held, as `owned`.
 */
function replacesOf(sheet: SheetData, scope: FeatureScope | undefined): Pick<SheetData, "homebrewFeatures" | "homebrewReplaces"> {
  if (scope?.overlay !== undefined) return {};
  return { homebrewFeatures: sheet.homebrewFeatures, homebrewReplaces: sheet.homebrewReplaces };
}

/**
 * Evasion, Armor Score and marked Armor Slots. With homebrew in `scope` they come from the whole sheet with its active
 * effects, as the website's `useDefense` (campaign equipment, held features' passives, the features the GM gave), and
 * marked slots above a lowered Armor Score are clamped on read.
 */
export function defenseOf(
  sheet: SheetData,
  augments: readonly string[] = [],
  scope?: FeatureScope,
): { evasion: number; armorScore: number; armorMarked: number } {
  const homebrew = homebrewScope(scope);
  if (homebrew) {
    const live = derivedDefense(withEffects(sheet), augments, homebrew);
    return { evasion: live.evasion, armorScore: live.armorScore, armorMarked: live.armorMarked };
  }
  const defense = derivedDefense(
    {
      evasion: sheet.evasion,
      primaryWeaponId: sheet.primaryWeaponId,
      secondaryWeaponId: sheet.secondaryWeaponId,
      armorId: sheet.armorId,
      subclassId: sheet.subclassId,
      subclassRank: sheet.subclassRank,
      ...replacesOf(sheet, scope),
      classId: sheet.classId,
      proficiency: sheet.proficiency,
      ...(sheet.multiclass
        ? {
            multiclass: {
              classId: sheet.multiclass.classId,
              domainId: sheet.multiclass.domainId,
              subclassId: sheet.multiclass.subclassId,
            },
          }
        : {}),
    },
    augments,
  );
  return { evasion: defense.evasion, armorScore: defense.armorScore, armorMarked: sheet.armorMarked };
}

/** Damage thresholds; `scope` as for `defenseOf`. */
export function thresholdsOf(sheet: SheetData, scope?: FeatureScope): { major: number; severe: number } {
  const homebrew = homebrewScope(scope);
  if (homebrew) return derivedThresholds(sheet, homebrew);
  const thresholds = derivedThresholds({
    level: sheet.level,
    armorId: sheet.armorId,
    subclassId: sheet.subclassId,
    subclassRank: sheet.subclassRank,
    ...replacesOf(sheet, scope),
    ...(sheet.multiclass
      ? {
          multiclass: {
            classId: sheet.multiclass.classId,
            domainId: sheet.multiclass.domainId,
            subclassId: sheet.multiclass.subclassId,
          },
        }
      : {}),
  });
  return { major: thresholds.major, severe: thresholds.severe };
}

/**
 * The ids a picker offers: the book's (which answer with a live replacing copy), the live beside and new ones, and the
 * equipped one (an archived homebrew item stays while it is held).
 */
function pickerIds(book: readonly { id: string }[], beside: readonly string[], current: string | undefined): string[] {
  return [...new Set([...book.map((item) => item.id), ...beside, ...(current ? [current] : [])])];
}

export function weaponChoices(
  slot: "primary" | "secondary",
  sheet: SheetData,
  hopeAndFear: boolean,
  overlay: HomebrewOverlay = NO_HOMEBREW,
): { id: string; name: string }[] {
  const tier = tierForLevel(sheet.level);
  const spellcaster = spellcastTraitOf({
    subclassId: sheet.subclassId,
    ...(sheet.multiclass
      ? {
          multiclass: {
            classId: sheet.multiclass.classId,
            domainId: sheet.multiclass.domainId,
            subclassId: sheet.multiclass.subclassId,
          },
        }
      : {}),
  });
  const current = slot === "primary" ? sheet.primaryWeaponId : sheet.secondaryWeaponId;
  return pickerIds(WEAPONS, besideItemIds(overlay.weapons), current)
    .flatMap((id) => resolveWeapon(overlay, id) ?? [])
    .filter(
      (weapon) =>
        weapon.id === current ||
        (weapon.slot === slot &&
          weapon.tier <= tier &&
          (hopeAndFear || weapon.source === "core") &&
          (!weapon.classId || weapon.classId === sheet.classId) &&
          (weapon.category !== "magic" || spellcaster !== null)),
    )
    .map((weapon) => ({ id: weapon.id, name: `${weapon.name}${homebrewTag(weapon)}` }));
}

export function armorChoices(
  sheet: SheetData,
  hopeAndFear: boolean,
  overlay: HomebrewOverlay = NO_HOMEBREW,
): { id: string; name: string }[] {
  const tier = tierForLevel(sheet.level);
  return pickerIds(ARMOR, besideItemIds(overlay.armor), sheet.armorId)
    .flatMap((id) => resolveArmor(overlay, id) ?? [])
    .filter((armor) => armor.id === sheet.armorId || (armor.tier <= tier && (hopeAndFear || armor.source === "core")))
    .map((armor) => ({ id: armor.id, name: `${armor.name}${homebrewTag(armor)}` }));
}

/** Domain cards the character can take at their level and does not own yet, as the campaign has them (`cardsWithin`). */
export function deckChoices(
  sheet: SheetData,
  hopeAndFear: boolean,
  overlay: HomebrewOverlay = NO_HOMEBREW,
): { id: string; name: string; level: number }[] {
  return cardsWithin(sheet, sheet.level, MAX_LEVEL, sourcesFor(hopeAndFear), "book", overlay).map((card) => ({
    id: card.id,
    name: `${card.name}${homebrewTag(card)}`,
    level: card.level,
  }));
}

export function traitLabel(id: string): string {
  const labels: Record<string, string> = {
    agility: "Agility",
    strength: "Strength",
    finesse: "Finesse",
    instinct: "Instinct",
    presence: "Presence",
    knowledge: "Knowledge",
  };
  return labels[id] ?? id;
}

export function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

/** "d8 phy" at Proficiency 2 reads "2d8 phy". */
export function weaponDamageLine(damage: string, proficiency: number): string {
  return damage.replace(/^d(\d+)/, `${proficiency}d$1`);
}
