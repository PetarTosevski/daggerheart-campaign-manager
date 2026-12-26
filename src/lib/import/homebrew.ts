// The campaign's homebrew in the photo import (plan homebrew HB20): the entries a name on a paper sheet can mean and the
// review screens (website and phone) offer. Pure: no framework imports, relative imports only (bundled into Convex and
// the clients).
//
// Matching (the plan's risk note): a replacing copy stands in for the original under both names, its own and the book's.
// A beside copy with the same name as a book entry is ambiguous: the book entry (or its replacing copy) is taken and the
// field is marked uncertain, so the person chooses. Archived entries, and a replacing copy's own `hb-` id, are never
// offered. Without homebrew every function returns the book's lists and matches as before.

import { besideItemIds } from "../equipment-rules";
import { deckCards } from "../domain/level-up/index";
import { parseHomebrewId } from "../homebrew/ids";
import { NO_HOMEBREW, type HomebrewOverlay } from "../homebrew/overlay";
import { resolveArmor, type ResolvedArmor } from "../homebrew/resolve/armor";
import { resolveCard, type ResolvedCard } from "../homebrew/resolve/card";
import { resolveWeapon, type ResolvedWeapon } from "../homebrew/resolve/weapon";
import type { HomebrewMark } from "../homebrew/types";
import type { Armor, Weapon } from "../srd/types";
import { MATCH_THRESHOLD, normalise, similarity } from "./names";

/** An entry an import field can hold: `homebrew` is set when the campaign's row answers for the id. */
export type ImportEntry = { id: string; name: string; homebrew?: HomebrewMark };

/** Every weapon the campaign offers: the book's in `book` (a live copy in its place), then the live beside and new ones. */
export function importWeapons(book: readonly Weapon[], overlay: HomebrewOverlay = NO_HOMEBREW): ResolvedWeapon[] {
  return [...book.map((w) => (overlay.weapons.has(w.id) ? (resolveWeapon(overlay, w.id) ?? w) : w)), ...besideItemIds(overlay.weapons).flatMap((id) => resolveWeapon(overlay, id) ?? [])];
}

/** Every armor the campaign offers, as `importWeapons`. */
export function importArmor(book: readonly Armor[], overlay: HomebrewOverlay = NO_HOMEBREW): ResolvedArmor[] {
  return [...book.map((a) => (overlay.armor.has(a.id) ? (resolveArmor(overlay, a.id) ?? a) : a)), ...besideItemIds(overlay.armor).flatMap((id) => resolveArmor(overlay, id) ?? [])];
}

/** Every domain card the campaign offers (the level-up deck's list). */
export function importCards(overlay: HomebrewOverlay = NO_HOMEBREW): ResolvedCard[] {
  return deckCards(overlay);
}

/** Card `id` as an import may take it: undefined for an unknown or archived card and a replacing copy's own `hb-` id. */
export function importCard(id: string, overlay: HomebrewOverlay = NO_HOMEBREW): ResolvedCard | undefined {
  const card = resolveCard(overlay, id);
  if (card?.homebrew === undefined) return card;
  if (card.homebrew.archived || (card.homebrew.mode === "replace" && parseHomebrewId(id) !== null)) return undefined;
  return card;
}

/** The book's name of the entry with this id: the original of a replacing copy (undefined for a beside entry's id). */
export function bookName(id: string): string | undefined {
  return (resolveCard(NO_HOMEBREW, id) ?? resolveWeapon(NO_HOMEBREW, id) ?? resolveArmor(NO_HOMEBREW, id))?.name;
}

/** The names a paper sheet may use for the entry: its own, and the book's for a replacing copy. */
function namesOf(entry: ImportEntry): string[] {
  const book = entry.homebrew?.mode === "replace" ? bookName(entry.id) : undefined;
  return book === undefined ? [entry.name] : [entry.name, book];
}

/** On a tie the book's own entry wins, then a replacing copy, then a beside or new entry. */
const rank = (entry: ImportEntry) => (entry.homebrew === undefined ? 0 : entry.homebrew.mode === "replace" ? 1 : 2);

/**
 * The entry whose name (either name of a replacing copy) is closest to `text`, or null when none reaches
 * `MATCH_THRESHOLD`. `ambiguous`: another entry is exactly as close and one of the two is homebrew, so the person must
 * choose. Without homebrew it is `bestMatch`.
 */
export function matchEntry<T extends ImportEntry>(text: string, entries: readonly T[]): { entry: T; ambiguous: boolean } | null {
  let best: T | undefined;
  let bestScore = MATCH_THRESHOLD;
  let ambiguous = false;
  for (const entry of entries) {
    const score = Math.max(...namesOf(entry).map((name) => similarity(text, name)));
    if (score < bestScore) continue;
    if (best === undefined || score > bestScore) {
      best = entry;
      bestScore = score;
      ambiguous = false;
      continue;
    }
    if (best.homebrew !== undefined || entry.homebrew !== undefined) ambiguous = true;
    if (rank(entry) < rank(best)) best = entry;
  }
  return best === undefined ? null : { entry: best, ambiguous };
}

/** How the review screens name an entry: "Storm Edge · Homebrew", with the book's name when a copy renamed it. */
export function importLabel(entry: ImportEntry): string {
  if (entry.homebrew === undefined) return entry.name;
  const book = entry.homebrew.mode === "replace" ? bookName(entry.id) : undefined;
  return `${entry.name} · Homebrew${book === undefined || book === entry.name ? "" : ` (the book's ${book})`}`;
}

/**
 * The review's note when a chosen entry shares a name with another one offered and either is homebrew, else null. The
 * paper sheet can't settle this, so the usual "check it against the sheet" would not help.
 */
export function sameNameNote(chosen: readonly string[], offered: readonly ImportEntry[]): string | null {
  for (const id of chosen) {
    const entry = offered.find((o) => o.id === id);
    if (entry === undefined) continue;
    const names = new Map(namesOf(entry).map((name) => [normalise(name), name]));
    for (const other of offered) {
      if (other.id === id || (entry.homebrew === undefined && other.homebrew === undefined)) continue;
      const shared = namesOf(other).find((name) => names.has(normalise(name)));
      if (shared !== undefined) return `This campaign has more than one “${shared}”, and one is homebrew: choose the one this character has.`;
    }
  }
  return null;
}
