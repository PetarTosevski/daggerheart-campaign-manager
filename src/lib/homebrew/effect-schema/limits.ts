// Size limits for user-authored effects (plan homebrew, tracer HB2; risk "User-authored effects": valid shape is not
// enough, loops, 500 dice). A homebrew row's effect text is refused when it passes any of these. The largest SRD entries,
// measured 2026-12-13, are in the comments; tests/unit/homebrew/effect-schema-srd.test.ts checks every SRD entry fits.
// Pure: imports only the issue shape.

import { formatPath, type EffectIssue, type Path } from "./issues";

export const EFFECT_LIMITS = {
  /** UTF-8 bytes of one row's effect text (plan: 24 KB per row; largest SRD: Archmage, 19,681 bytes). */
  bytes: 24 * 1024,
  /** JSON nesting depth (SRD: 26, an adversary's list). Checked before the shape, so a deep text cannot exhaust the stack. */
  depth: 32,
  /** Uses of one card, feature or adversary feature (SRD: 13). */
  uses: 20,
  /** Features of one adversary (SRD: 9). */
  features: 20,
  /** Steps in one row, nested steps included (SRD: 95, Archmage). */
  steps: 200,
  /** The fixed dice count of one dice expression (SRD: 12). */
  diceCount: 20,
  /** Every number is a whole number within ±this (SRD: -5 to 38). */
  number: 100,
  /** Characters of one text (labels, notes, manual steps; SRD: 222). */
  text: 500,
} as const;

/** The JSON depth of a value, counting stops just past `cap` (an array or object is one level deeper than its parent). */
export function jsonDepth(value: unknown, cap: number = EFFECT_LIMITS.depth): number {
  let deepest = 0;
  const walk = (v: unknown, depth: number) => {
    if (depth > deepest) deepest = depth;
    if (deepest > cap || v === null || typeof v !== "object") return;
    for (const child of Array.isArray(v) ? v : Object.values(v)) walk(child, depth + 1);
  };
  walk(value, 1);
  return deepest;
}

/** The byte length of a text in UTF-8. */
export const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length;

/**
 * The limits on a value whose shape is valid: numbers, texts, dice counts, uses, features and steps. `stepKeys` are the
 * fields that hold step lists (from the descriptor, `stepListFields`).
 */
export function checkLimits(value: unknown, stepKeys: ReadonlySet<string>): EffectIssue[] {
  const issues: EffectIssue[] = [];
  const at = (path: Path, message: string) => issues.push({ path: formatPath(path), message });
  let steps = 0;
  const walk = (v: unknown, path: Path) => {
    if (typeof v === "number") {
      if (!Number.isInteger(v) || Math.abs(v) > EFFECT_LIMITS.number) at(path, `Must be a whole number from -${EFFECT_LIMITS.number} to ${EFFECT_LIMITS.number}.`);
      return;
    }
    if (typeof v === "string") {
      if (v.length > EFFECT_LIMITS.text) at(path, `Too long: at most ${EFFECT_LIMITS.text} characters.`);
      return;
    }
    if (v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      v.forEach((child, i) => walk(child, [...path, i]));
      return;
    }
    const o = v as Record<string, unknown>;
    if (typeof o.sides === "number" && isFixed(o.count) && o.count.value > EFFECT_LIMITS.diceCount) {
      at([...path, "count", "value"], `Too many dice: at most ${EFFECT_LIMITS.diceCount}.`);
    }
    if (Array.isArray(o.uses) && o.uses.length > EFFECT_LIMITS.uses) at([...path, "uses"], `Too many uses: at most ${EFFECT_LIMITS.uses}.`);
    for (const [key, child] of Object.entries(o)) {
      if (stepKeys.has(key) && Array.isArray(child)) steps += child.length;
      walk(child, [...path, key]);
    }
  };
  if (Array.isArray(value) && value.length > EFFECT_LIMITS.features) at([], `Too many features: at most ${EFFECT_LIMITS.features}.`);
  walk(value, []);
  if (steps > EFFECT_LIMITS.steps) at([], `Too many steps: ${steps}, at most ${EFFECT_LIMITS.steps}.`);
  return issues;
}

const isFixed = (v: unknown): v is { kind: "fixed"; value: number } =>
  typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "fixed" && typeof (v as { value?: unknown }).value === "number";
