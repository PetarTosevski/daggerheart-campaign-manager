// Whether a built-in feature's built-in part is off in a campaign (plan homebrew, Q4 a; HB17). Pure: bundled into
// Convex, shared with the sheet, the dice box and the phone. The rule and the list: ./built-in.ts.
//
// ```ts
// builtInOff(scope.overlay, "class:guardian:unstoppable");  // true: the Unstoppable damage option is not offered
// builtInKeyOff(overlay, "rally");                          // the D5 action `rally` refuses in classFeatures.use
// hasOwnSteps("class:bard:rally", effectsText);             // the editor: would saving this switch the built-in part off
// ```

import { entryEffectsOf } from "../../homebrew/resolve/effects";
import { NO_HOMEBREW, type HomebrewOverlay } from "../../homebrew/overlay";
import { resolveFeatureEffect } from "../../homebrew/resolve/feature-effect";
import type { HomebrewFeatureRow } from "../../homebrew/types";
import { BUILT_IN_FEATURES, BUILT_IN_KEYS } from "./built-in";

/** JSON with object keys sorted, so two entries compare by content, not by key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((k) => record[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(record[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The book's steps of a built-in feature, canonical (SRD only: never a campaign row). */
const bookUses = new Map<string, string>();

function bookUsesOf(featureId: string): string {
  let uses = bookUses.get(featureId);
  if (uses === undefined) {
    uses = canonical(resolveFeatureEffect(NO_HOMEBREW, featureId)?.uses ?? []);
    bookUses.set(featureId, uses);
  }
  return uses;
}

/**
 * Whether effects (a parsed entry, or JSON text) of a copy of built-in `featureId` give it steps of its own: its `uses`
 * differ from the book's. No entry, or text that does not read, is not new steps (the copy runs nothing new).
 */
export function hasOwnSteps(featureId: string, effects: Record<string, unknown> | string | null | undefined): boolean {
  if (!BUILT_IN_FEATURES.has(featureId) || effects === null || effects === undefined) return false;
  let entry: unknown = effects;
  if (typeof effects === "string") {
    try {
      entry = JSON.parse(effects);
    } catch {
      return false;
    }
  }
  const uses = (entry as { uses?: unknown } | null)?.uses;
  return Array.isArray(uses) && canonical(uses) !== bookUsesOf(featureId);
}

/** Per row object (dies with its overlay, never crosses campaigns). */
const ownSteps = new WeakMap<HomebrewFeatureRow, boolean>();

/**
 * Whether the built-in part of `featureId` is off in the campaign of `overlay`: a live copy replaces it and has steps
 * of its own. Absent overlay (no campaign, no homebrew): on.
 */
export function builtInOff(overlay: HomebrewOverlay | undefined, featureId: string): boolean {
  if (overlay === undefined || overlay.features.size === 0) return false;
  const row = overlay.features.get(featureId);
  if (row === undefined || row.mode !== "replace" || row.basedOn !== featureId || row.archivedAt !== undefined) return false;
  let off = ownSteps.get(row);
  if (off === undefined) {
    off = hasOwnSteps(featureId, entryEffectsOf(row));
    ownSteps.set(row, off);
  }
  return off;
}

/** Whether the D5 key (a feature, roll option or prompt) belongs to a built-in feature that is off in this campaign. */
export function builtInKeyOff(overlay: HomebrewOverlay | undefined, key: string): boolean {
  const featureId = BUILT_IN_KEYS[key];
  return featureId !== undefined && builtInOff(overlay, featureId);
}
