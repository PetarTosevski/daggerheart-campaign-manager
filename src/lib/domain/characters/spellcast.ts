// The Spellcast trait a character rolls with (CB 111). A multiclass whose foundation card has a Spellcast trait lets
// the player choose that trait or the original subclass's (`multiclass.spellcastTrait`); without an original
// Spellcast trait the new one is forced. Older multiclass data without the choice keeps the original trait.
//
// House rule `multiclassSpellcast` (rule registry, dcm-jh6d.72, docs/tasks/TASK-RULES-MCS.md): without an original
// Spellcast trait, "Any trait" lets the player pick any of the six traits at the multiclass level-up (no pick = the
// new subclass's), and "Any trait, halved" counts a picked trait other than the new subclass's at half its value,
// rounded down (+3 → +1, +1 → 0, −1 → −1). The mode is read live: back on Book, a stored pick Book doesn't allow
// resolves as the new subclass's trait (the stored value stays). Every reader of the value uses `effectiveSpellcast`.
import { SUBCLASSES } from "../../srd/subclasses";
import type { TraitId } from "../../srd/types";
import type { ModeOf } from "../../rules/registry";
import type { CharacterSheet } from "../../validation/characters";

/** The campaign's `multiclassSpellcast` mode (unset = Book). */
export type MulticlassSpellcastMode = ModeOf<"multiclassSpellcast">;

/** What multiclassing into a subclass means for the Spellcast trait: nothing new, a forced trait, a choice of two, or any trait (house rule). */
export type SpellcastOption =
  | { kind: "none"; trait: TraitId | null }
  | { kind: "forced"; trait: TraitId }
  | { kind: "choose"; original: TraitId; added: TraitId }
  | { kind: "any"; added: TraitId; halved: boolean };

// CL9: the subclasses leaf module, not the srd/index barrel (it closes over every SRD list).
const getSubclass = (id: string) => SUBCLASSES.find((s) => s.id === id);

const traitOf = (subclassId: string | undefined): TraitId | null => (subclassId ? (getSubclass(subclassId)?.spellcastTrait ?? null) : null);

/** The Spellcast trait choice multiclassing into `subclassId` offers a character of subclass `ownSubclassId`. */
export function multiclassSpellcastOption(ownSubclassId: string, subclassId: string, mode: MulticlassSpellcastMode = "book"): SpellcastOption {
  const original = traitOf(ownSubclassId);
  const added = traitOf(subclassId);
  if (!added || added === original) return { kind: "none", trait: original };
  if (!original) return mode === "book" ? { kind: "forced", trait: added } : { kind: "any", added, halved: mode === "anyTraitHalved" };
  return { kind: "choose", original, added };
}

/** The trait stored with the multiclass: the player's pick, else the forced one (any trait: else the new subclass's); undefined when nothing new. */
export function resolvedMulticlassSpellcast(ownSubclassId: string, subclassId: string, picked: TraitId | undefined, mode: MulticlassSpellcastMode = "book"): TraitId | undefined {
  const option = multiclassSpellcastOption(ownSubclassId, subclassId, mode);
  if (option.kind === "forced") return option.trait;
  if (option.kind === "any") return picked ?? option.added;
  if (option.kind === "choose") return picked;
  return undefined;
}

/** Why the picked trait doesn't fit the multiclass (null when it does). */
export function multiclassSpellcastProblem(ownSubclassId: string, subclassId: string, picked: TraitId | undefined, mode: MulticlassSpellcastMode = "book"): string | null {
  const option = multiclassSpellcastOption(ownSubclassId, subclassId, mode);
  if (option.kind === "choose") {
    if (!picked) return "Choose the Spellcast trait for Spellcast Rolls.";
    if (picked !== option.original && picked !== option.added) return "Choose the Spellcast trait of one of your subclasses.";
    return null;
  }
  // House rule: any of the six traits (the validators allow trait ids only); no pick = the new subclass's.
  if (option.kind === "any") return null;
  if (picked === undefined) return null;
  if (option.kind === "forced") return picked === option.trait ? null : "Without a Spellcast trait before, you must use your new subclass's.";
  return picked === option.trait ? null : "Choose the Spellcast trait of one of your subclasses.";
}

type SpellcastSheet = Pick<CharacterSheet, "subclassId" | "multiclass">;

/** The stored pick when the house rule's "any trait" applies: no original Spellcast trait, a multiclass with one, mode not Book. */
function anyTraitPick(sheet: SpellcastSheet, mode: MulticlassSpellcastMode): TraitId | null {
  const mc = sheet.multiclass;
  if (mode === "book" || !mc?.spellcastTrait || traitOf(sheet.subclassId) !== null || traitOf(mc.subclassId) === null) return null;
  return mc.spellcastTrait;
}

/**
 * The effective Spellcast trait: the multiclass choice, else the original subclass's, else the multiclass's; null
 * without one. `mode` is the campaign's `multiclassSpellcast` (default Book: a pick Book doesn't allow resolves as the
 * new subclass's). Whether a character has a Spellcast trait at all (magic weapons) does not depend on it.
 */
export function spellcastTraitOf(sheet: SpellcastSheet, mode: MulticlassSpellcastMode = "book"): TraitId | null {
  const any = anyTraitPick(sheet, mode);
  if (any) return any;
  const original = traitOf(sheet.subclassId);
  const mc = sheet.multiclass;
  if (!mc) return original;
  const added = traitOf(mc.subclassId);
  const picked = mc.spellcastTrait;
  if (picked && (picked === original || picked === added)) return picked;
  return original ?? added;
}

/** The Spellcast trait, the value every reader uses, and whether it counts half (house rule "Any trait, halved"). */
export type EffectiveSpellcast = { trait: TraitId | null; value: number; halved: boolean };

/**
 * The one helper behind every Spellcast value (Spellcast Rolls, "dice equal to your Spellcast trait", Prayer Dice,
 * Favor, Hexes, Commune): the trait's value from `traits` (default the sheet's base traits; pass the traits after
 * effects where the reader uses those), halved and rounded down (Math.floor) when the mode is "Any trait, halved" and
 * the picked trait is not the new subclass's. Value 0 without a Spellcast trait.
 */
export function effectiveSpellcast(
  sheet: SpellcastSheet & { traits: Readonly<Record<TraitId, number>> },
  mode: MulticlassSpellcastMode,
  traits: Readonly<Record<TraitId, number>> = sheet.traits,
): EffectiveSpellcast {
  const trait = spellcastTraitOf(sheet, mode);
  if (!trait) return { trait: null, value: 0, halved: false };
  const any = anyTraitPick(sheet, mode);
  const halved = mode === "anyTraitHalved" && any !== null && any !== traitOf(sheet.multiclass?.subclassId);
  const raw = traits[trait] ?? 0;
  return { trait, value: halved ? Math.floor(raw / 2) : raw, halved };
}
