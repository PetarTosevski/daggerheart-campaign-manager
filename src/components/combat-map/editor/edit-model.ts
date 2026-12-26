/**
 * Editing a combat map by hand (D9 C5): edit-core.ts plus the two lookups that read the built-in sprite catalog. The
 * editor and `convex/combatMapEdit.ts` import from here; whatever loads with the Combat Map itself takes edit-core.ts,
 * so the catalog stays off its first load (SW6).
 */

import type { Terrain } from "../../../lib/domain/combat-map/spec";
import { catalogEntry } from "../../../lib/sprite-packs/catalog/index";
import { spriteRadius, type SpritePlacement } from "./edit-core";

export * from "./edit-core";

/** The placement of a built-in object sprite, or null when the key is not an object in the catalog. */
export function builtinPlacement(key: string): SpritePlacement | null {
  const entry = catalogEntry(key);
  if (entry === null || entry.category !== "object") return null;
  return { kind: entry.classic.kind, ...(entry.classic.variant === undefined ? {} : { variant: entry.classic.variant }), r: spriteRadius(entry.w, entry.h) };
}

/** The terrain class a built-in texture paints, or null when the key is not a texture in the catalog. */
export function builtinTextureTerrain(key: string): Terrain | null {
  const entry = catalogEntry(key);
  return entry !== null && entry.category === "texture" ? entry.terrain : null;
}
