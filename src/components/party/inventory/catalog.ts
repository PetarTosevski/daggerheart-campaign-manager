// The loot list the inventory picks from (plan homebrew LT2): the books' loot items and consumables (LT1,
// src/lib/srd/loot.ts) with the campaign's live replacing copies in their place, plus its live beside and new entries.
// Pure: no React, no Convex. The server (convex/inventory.ts) and the sheet share it. It imports the whole LOOT list,
// so the sheet loads it with next/dynamic only (docs/performance.md).
//
// ```ts
// lootOf(overlay, "minor-health-potion"); // { id, name, kind: "consumable", text, … } (the campaign's copy if one replaces it)
// lootList(overlay);                      // every pickable entry, book order, then homebrew
// ```

import { homebrewId } from "../../../lib/homebrew/ids";
import type { HomebrewOverlay } from "../../../lib/homebrew/overlay";
import { resolveLoot } from "../../../lib/homebrew/resolve/loot";
import { LOOT } from "../../../lib/srd/loot";
import type { LootKind, LootRarity } from "../../../lib/srd/loot-types";

/** "You can carry up to five of each consumable at a time" (CB p.132). */
export const MAX_CONSUMABLES = 5;

/** The most of one reusable item on one line (the sheet schema's `count` cap). */
export const MAX_ITEM_COUNT = 99;

export interface LootEntry {
  /** What an inventory line's `ref` stores: the book id (also for a copy that replaces it) or `hb-<key>`. */
  id: string;
  name: string;
  kind: LootKind;
  text: string;
  /** The book's rarities; empty for a homebrew entry made from scratch or beside (the books print none for it). */
  rarities: readonly LootRarity[];
  /** "CB 132" / "HF 57"; absent for homebrew. */
  page?: string;
  /** The campaign's homebrew (a copy in the book's place, a beside copy or a new entry). */
  homebrew: boolean;
  /** Archived homebrew: holders keep it, no picker offers it. */
  archived: boolean;
}

const BOOK = new Map(LOOT.map((l) => [l.id, l]));

/** The entry an inventory line's `ref` stands for (the campaign's version first), or undefined. */
export function lootOf(overlay: HomebrewOverlay, ref: string): LootEntry | undefined {
  const book = BOOK.get(ref);
  const hb = resolveLoot(overlay, ref);
  if (hb !== undefined) {
    return {
      id: ref,
      name: hb.name,
      kind: hb.lootKind,
      text: hb.text,
      rarities: book?.rarities ?? [],
      ...(book ? { page: pageOf(book) } : {}),
      homebrew: true,
      archived: hb.homebrew.archived,
    };
  }
  if (book === undefined) return undefined;
  return { id: book.id, name: book.name, kind: book.kind, text: book.text, rarities: book.rarities, page: pageOf(book), homebrew: false, archived: false };
}

/** Every entry a picker offers: the books' (a live copy in its place), then the live beside and new homebrew entries. */
export function lootList(overlay: HomebrewOverlay): LootEntry[] {
  const out = LOOT.map((l) => lootOf(overlay, l.id)!);
  for (const [id, row] of overlay.loot) {
    if (row.archivedAt !== undefined || id !== homebrewId(row.key)) continue;
    if (row.mode === "replace" && row.basedOn !== undefined && BOOK.has(row.basedOn)) continue;
    out.push(lootOf(overlay, id)!);
  }
  return out;
}

export interface LootFilter {
  query: string;
  kind: LootKind | "any";
  rarity: LootRarity | "any";
}

/** The entries whose name contains `query` (case ignored), of `kind` and `rarity` ("any" passes everything). */
export function filterLoot(list: readonly LootEntry[], { query, kind, rarity }: LootFilter): LootEntry[] {
  const q = query.trim().toLowerCase();
  return list.filter((e) => (kind === "any" || e.kind === kind) && (rarity === "any" || e.rarities.includes(rarity)) && (q === "" || e.name.toLowerCase().includes(q)));
}

/** The most of `kind` one line may hold. */
export function maxCountOf(kind: LootKind): number {
  return kind === "consumable" ? MAX_CONSUMABLES : MAX_ITEM_COUNT;
}

function pageOf(book: { source: string; page: number }): string {
  return `${book.source === "core" ? "CB" : "HF"} ${book.page}`;
}
