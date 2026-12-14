// Equipment rules (Core ch. 1 step 5, CB 109 tiers; Motherboard CB 301): the
// one source for the checks `characters.ts` (create, sheet edits) and the
// photo import (src/lib/import/sheet.ts) apply. Pure: relative imports only.
//
// ```ts
// assertEquipment(sheet, allowExpansion);                                  // INVALID
// assertEquipment(sheet, allowExpansion, { code: "PHOTO_IMPORT_RULE" });  // import review
// assertEquipment(sheet, allowExpansion, { ikonis: true });               // Motherboard
// assertEquipment(next, allowExpansion, { overlay, kept: before });        // homebrew (HB13)
// weaponDamageProblem("d8+1 phy");                                         // null: the engine reads it
// ```
//
// Plan homebrew, HB13: with `overlay` the equipped ids resolve to the campaign's weapons and armor (a replacing copy
// under the original's id, a beside or new one under `hb-<key>`), checked by the same rules. A new pick of an archived
// item, or of a replacing copy's own `hb-` id (the original's id stands for it), is refused like an unknown one. An item
// in `kept` (the sheet before the change) that the campaign's homebrew answers for stays equipped whatever an edit or
// an archive did to it: only the slots that change are checked.

import { tierForLevel } from "./domain/characters/index";
import { weaponDice } from "./domain/dice/index";
import { RuleError, type AppErrorCode } from "./errors/app-error";
import { spellcastTraitOf } from "./domain/characters/spellcast";
import { homebrewId } from "./homebrew/ids";
import { NO_HOMEBREW, type HomebrewOverlay } from "./homebrew/overlay";
import { resolveArmor } from "./homebrew/resolve/armor";
import { resolveWeapon } from "./homebrew/resolve/weapon";
import type { HomebrewBase } from "./homebrew/types";
import type { Source } from "./srd/types";
import type { CharacterSheet } from "./validation/characters";

export const IKONIS_ONLY = "In a Motherboard campaign your Ikonis replaces weapons (CB 301).";

/** Hope & Fear content only when the campaign uses it. */
export function assertSource(source: Source, allowExpansion: boolean, what: string, code: AppErrorCode = "INVALID"): void {
  if (source === "hope-and-fear" && !allowExpansion) throw new RuleError(code, `${what} is Hope & Fear content, which this campaign doesn't use.`);
}

export type EquipmentSheet = {
  level: number;
  classId: string;
  subclassId: string;
  primaryWeaponId: string;
  secondaryWeaponId?: string | null;
  armorId?: string | null;
  /** A multiclass can bring a Spellcast trait (CB 111). */
  multiclass?: CharacterSheet["multiclass"];
};

export type EquipmentOptions = {
  /** A Motherboard campaign (CB 301): an empty primary is the two-handed Ikonis. */
  ikonis?: boolean;
  /** The RuleError code: INVALID on the server, PHOTO_IMPORT_RULE for the import. */
  code?: AppErrorCode;
  /** Plan homebrew, HB13: the campaign's homebrew (absent: the SRD's equipment only). */
  overlay?: HomebrewOverlay;
  /** Plan homebrew, HB13: the equipment before the change; a homebrew item kept in its slot is not checked again. */
  kept?: Partial<Pick<EquipmentSheet, "primaryWeaponId" | "secondaryWeaponId" | "armorId">>;
};

/** A homebrew row a new pick may not take: archived, or a replacing copy asked for under its own `hb-` id. */
function unpickable(row: HomebrewBase | undefined, id: string): boolean {
  return row !== undefined && (row.archivedAt !== undefined || (row.mode === "replace" && id === homebrewId(row.key)));
}

/**
 * Equipment the character can use: known items, at or below their tier,
 * Hope & Fear items only when the campaign uses them, class-bound weapons only
 * for that class, no secondary with a two-handed or barehanded primary, and
 * magic weapons only with a Spellcast trait (Core ch. 1 step 5). With
 * `ikonis` an empty primary is the Ikonis, which is two-handed: no secondary
 * (CB 301). A weapon a Motherboard character got before T9 is still checked
 * as a weapon. Throws `RuleError(code)`.
 */
export function assertEquipment(
  sheet: EquipmentSheet,
  allowExpansion: boolean,
  { ikonis = false, code = "INVALID", overlay = NO_HOMEBREW, kept }: EquipmentOptions = {},
): void {
  const refuse = (message: string): never => {
    throw new RuleError(code, message);
  };
  if (ikonis && sheet.primaryWeaponId === "") {
    if (sheet.secondaryWeaponId) refuse(IKONIS_ONLY);
    assertArmor(sheet, allowExpansion, code, overlay, kept?.armorId);
    return;
  }
  const tier = tierForLevel(sheet.level);
  const spellcaster = spellcastTraitOf(sheet) !== null;
  /** HB13: a homebrew weapon already in this slot before the change stays, whatever its row says now. */
  const keptHomebrew = (weaponId: string, slot: "primary" | "secondary") =>
    overlay.weapons.has(weaponId) && (slot === "primary" ? kept?.primaryWeaponId : kept?.secondaryWeaponId) === weaponId;
  const check = (weaponId: string, slot: "primary" | "secondary") => {
    const w = resolveWeapon(overlay, weaponId);
    if (w && keptHomebrew(weaponId, slot)) return w;
    if (!w || w.slot !== slot || unpickable(overlay.weapons.get(weaponId), weaponId)) return refuse(`Choose a ${slot} weapon.`);
    if (w.tier > tier) refuse(`${w.name} is Tier ${w.tier}; a level ${sheet.level} character is Tier ${tier}.`);
    assertSource(w.source, allowExpansion, w.name, code);
    if (w.classId && w.classId !== sheet.classId) refuse(`${w.name} belongs to another class.`);
    if (w.category === "magic" && !spellcaster) refuse("Magic weapons need a Spellcast trait from the subclass.");
    return w;
  };
  const primary = check(sheet.primaryWeaponId, "primary");
  // HB13: two kept homebrew weapons are not paired again (an edit may have changed a burden).
  const bothKept = keptHomebrew(sheet.primaryWeaponId, "primary") && sheet.secondaryWeaponId !== undefined && sheet.secondaryWeaponId !== null && keptHomebrew(sheet.secondaryWeaponId, "secondary");
  if (sheet.secondaryWeaponId) {
    check(sheet.secondaryWeaponId, "secondary");
    if (!bothKept && primary.burden === "two-handed") refuse("A two-handed primary weapon leaves no hand for a secondary.");
    if (!bothKept && primary.burden === "barehanded") refuse(`${primary.name} can't be used with other weapons.`);
  }
  assertArmor(sheet, allowExpansion, code, overlay, kept?.armorId);
}

/**
 * Armor, when worn: known, at or below the character's tier, Hope & Fear only when allowed. With `overlay` (HB13): the
 * campaign's armor; a homebrew armor equal to `keptId` (worn before the change) stays.
 */
export function assertArmor(
  sheet: Pick<EquipmentSheet, "level" | "armorId">,
  allowExpansion: boolean,
  code: AppErrorCode = "INVALID",
  overlay: HomebrewOverlay = NO_HOMEBREW,
  keptId?: string | null,
): void {
  if (!sheet.armorId) return;
  const tier = tierForLevel(sheet.level);
  const a = resolveArmor(overlay, sheet.armorId);
  if (a && overlay.armor.has(sheet.armorId) && keptId === sheet.armorId) return;
  if (!a || unpickable(overlay.armor.get(sheet.armorId), sheet.armorId)) throw new RuleError(code, "Choose armor.");
  if (a.tier > tier) throw new RuleError(code, `${a.name} is Tier ${a.tier}; a level ${sheet.level} character is Tier ${tier}.`);
  assertSource(a.source, allowExpansion, a.name, code);
}

// ---------------------------------------------------------------- homebrew items (plan homebrew HB13)

/** The ranges a homebrew item's printed fields keep to (the SRD's own stay well inside them). */
export const ITEM_LIMITS = {
  /** Name of an item or of its feature line (the SRD's longest is about 30 characters). */
  name: 60,
  /** A loot item's or consumable's text, and a feature line's text. */
  text: 2000,
  /** Armor base thresholds: whole numbers, Major below Severe (the SRD's highest Severe is 40). */
  threshold: 99,
  /** Base Armor Score (the sheet shows at most 12 Armor Slots). */
  score: 12,
  /** The flat part of a weapon's damage (the dice box's modifier limit). */
  flat: 30,
  /** Damage dice at the highest Proficiency (6): the dice box rolls at most 30 dice. */
  dice: 30,
} as const;

const DAMAGE_DIE_SIDES: readonly number[] = [4, 6, 8, 10, 12, 20];
const DAMAGE_TYPE_WORDS: readonly string[] = ["phy", "mag", "phy/mag"];

/**
 * Why a weapon's damage text is refused, or null. Read with the engine's own parser (`weaponDice`, as rolls.ts reads
 * it): "<dice>[+<dice or number>…] [phy|mag|phy/mag]", e.g. "d8+1 phy", "d8+d6 phy". Dice are d4 to d20; at the
 * highest Proficiency (6) it rolls at most ITEM_LIMITS.dice dice, and its flat part is at most ITEM_LIMITS.flat.
 */
export function weaponDamageProblem(damage: string): string | null {
  const words = damage.trim().split(/\s+/);
  if (words.length > 2 || (words.length === 2 && !DAMAGE_TYPE_WORDS.includes(words[1] ?? ""))) return 'Write the damage as dice and a type, like "d8+1 phy".';
  let parsed: ReturnType<typeof weaponDice>;
  try {
    parsed = weaponDice(damage, 6);
  } catch {
    return 'Write the damage as dice and a type, like "d8+1 phy".';
  }
  if (parsed.dice.some((d) => !DAMAGE_DIE_SIDES.includes(d.sides))) return "Damage dice are d4, d6, d8, d10, d12 or d20.";
  if (parsed.dice.reduce((n, d) => n + d.count, 0) > ITEM_LIMITS.dice) return `Too many damage dice: at most ${ITEM_LIMITS.dice} at Proficiency 6.`;
  if (parsed.flat > ITEM_LIMITS.flat) return `The damage's flat part is at most ${ITEM_LIMITS.flat}.`;
  return null;
}

/**
 * The ids of the live (not archived) homebrew items of one overlay list that sit beside the book (`hb-<key>`): the
 * pickers add them to the book's items, whose ids already answer with a live replacing copy.
 */
export function besideItemIds(rows: ReadonlyMap<string, HomebrewBase>): string[] {
  const out: string[] = [];
  for (const [id, row] of rows) if (row.mode === "beside" && row.archivedAt === undefined && id === homebrewId(row.key)) out.push(id);
  return out;
}
