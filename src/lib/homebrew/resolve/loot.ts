// Resolver leaf: loot and consumables (plan homebrew, architecture 5). Overlay only for now: the SRD loot list
// (src/lib/srd/loot.ts, tracer LT1) lands in parallel, and its lookup joins this leaf when the inventory reads it (LT2).

import { markOf, type HomebrewOverlay } from "../overlay";
import type { HomebrewLootRow, HomebrewMark } from "../types";

/** A homebrew loot item or consumable as the campaign has it. */
export type ResolvedLoot = Pick<HomebrewLootRow, "name" | "lootKind" | "text"> & { id: string; homebrew: HomebrewMark };

/** The campaign's loot entry for `id` (a replacing or beside row), or undefined. */
export function resolveLoot(overlay: HomebrewOverlay, id: string): ResolvedLoot | undefined {
  const row = overlay.loot.get(id);
  if (row === undefined) return undefined;
  return { id, name: row.name, lootKind: row.lootKind, text: row.text, homebrew: markOf(row) };
}
