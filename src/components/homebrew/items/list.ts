// The book's items as the Homebrew page's copy picker lists them (plan homebrew HB13): weapons and armor from the
// equipment lists, loot items and consumables from the LT1 list (src/lib/srd/loot.ts). A book item that a live copy
// replaces in this campaign shows as that copy ("stands in for it wherever the list is shown"). Pure: no React.
//
// Also the editor's note on a printed bonus that its passive effects take over (HB4: a bonus written in both the
// printed line and the effects would count twice; derived.ts now counts the effects only).

import { hasPassiveEffects } from "@/lib/domain/characters/derived";
import { equipmentModifiers } from "@/lib/domain/characters/index";
import type { HomebrewOverlay } from "@/lib/homebrew/overlay";
import type { HomebrewBase, HomebrewItemKind } from "@/lib/homebrew/types";
import { ARMOR, WEAPONS } from "@/lib/srd/equipment";
import { TIERED_ARMOR, TIERED_WEAPONS } from "@/lib/srd/equipment-tiers";
import { LOOT } from "@/lib/srd/loot";

export interface BookItem {
  /** The book's id (what `homebrewItems.create` copies). */
  id: string;
  /** The name the campaign shows: the live replacing copy's, else the book's. */
  name: string;
  /** "Tier 2 primary weapon", "Tier 1 armor", "Consumable · CB 132". */
  detail: string;
  /** The book's name when a live copy replaces it in this campaign. */
  replaces?: string;
}

const LOOT_KIND_LABEL = { item: "Loot item", consumable: "Consumable" } as const;

/** Every book item of `kind`, with a live replacing copy in its place. */
export function bookItems(kind: HomebrewItemKind, overlay: HomebrewOverlay): BookItem[] {
  const shown = (id: string, name: string, detail: string, rows: ReadonlyMap<string, { name: string }>): BookItem => {
    const copy = rows.get(id);
    return copy === undefined ? { id, name, detail } : { id, name: copy.name, detail, replaces: name };
  };
  if (kind === "weapon") return [...WEAPONS, ...TIERED_WEAPONS].map((w) => shown(w.id, w.name, `Tier ${w.tier} ${w.slot} weapon`, overlay.weapons));
  if (kind === "armor") return [...ARMOR, ...TIERED_ARMOR].map((a) => shown(a.id, a.name, `Tier ${a.tier} armor`, overlay.armor));
  return LOOT.map((l) => shown(l.id, l.name, `${LOOT_KIND_LABEL[l.kind]} · ${l.source === "core" ? "CB" : "HF"} ${l.page}`, overlay.loot));
}

/**
 * The note for an item whose printed feature line gives Evasion or Armor Score (as `equipmentModifiers` reads it) while
 * its effects have a passive use: only the effects count, so the bonus must be in them. Null otherwise.
 */
export function printedBonusNote(featureText: string | undefined, row: HomebrewBase): string | null {
  if (!featureText || !hasPassiveEffects(row)) return null;
  const mods = equipmentModifiers([featureText]);
  if (mods.evasion === 0 && mods.armorScore === 0) return null;
  return "The printed line gives a bonus to Evasion or Armor Score, and the effects have a passive use: only the effects count, so the bonus is not added twice. Put it in the effects if it should apply.";
}
