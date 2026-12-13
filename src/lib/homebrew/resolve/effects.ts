// Reads a homebrew row's `effects` text for the resolver leaves (plan homebrew, HB1). Pure; imports no SRD list.
//
// The text is one entry of its kind's vocabulary: a card or feature row holds an object with a `uses` array (a
// `CardEffect` / `FeatureEffect`), an adversary row an array of `AdversaryFeatureEffect` (one per feature). HB1 checks
// only that outer shape, at the current schemaVersion; the full check of the vocabulary is HB2's `validateEffect`
// (./effect-schema/validate.ts), which every write runs. Not `readEffect` here: it builds the zod schema from the
// descriptor, which must stay out of every bundle but the Homebrew route's (plan risk "Bundle"). A row whose text does not parse, or whose schemaVersion is unknown, reads as "no effect": it shows its
// text and runs nothing (plan risk "User-authored effects").
//
// Parsed text is cached per row object (a WeakMap), so the cache dies with the overlay that holds the row and never
// carries one campaign's content into another call.

import { HOMEBREW_SCHEMA_VERSION, type HomebrewBase } from "../types";

const parsed = new WeakMap<HomebrewBase, unknown>();

/** The row's parsed `effects`, or undefined (no effects, unparsable or unknown version). */
function parse(row: HomebrewBase): unknown {
  if (parsed.has(row)) return parsed.get(row);
  let value: unknown = undefined;
  if (row.effects !== undefined && row.schemaVersion === HOMEBREW_SCHEMA_VERSION) {
    try {
      value = JSON.parse(row.effects);
    } catch {
      value = undefined;
    }
  }
  parsed.set(row, value);
  return value;
}

/** A card or feature row's effect entry: a plain object with a `uses` array, or null. */
export function entryEffectsOf(row: HomebrewBase): Record<string, unknown> | null {
  const value = parse(row);
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return Array.isArray((value as { uses?: unknown }).uses) ? (value as Record<string, unknown>) : null;
}

/** An adversary row's effect entries: an array of plain objects with a `uses` array each, or null. */
export function featureEffectsListOf(row: HomebrewBase): Record<string, unknown>[] | null {
  const value = parse(row);
  if (!Array.isArray(value)) return null;
  const ok = value.every((e: unknown) => e !== null && typeof e === "object" && !Array.isArray(e) && Array.isArray((e as { uses?: unknown }).uses));
  return ok ? (value as Record<string, unknown>[]) : null;
}
