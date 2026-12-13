// The homebrew effect validator (plan homebrew, tracer HB2). A homebrew row stores its effects as JSON text with the
// row's `schemaVersion` (Convex allows 16 levels of nesting; SRD entries reach 26). This module accepts or refuses such a
// text, each refusal with a path and a plain message, in this order:
//   1. schemaVersion: only EFFECT_SCHEMA_VERSION is written;
//   2. size (EFFECT_LIMITS.bytes), JSON syntax, nesting depth (before the shape, so a deep text cannot exhaust the stack);
//   3. shape: the zod schema generated from the vocabulary's types (./schema.ts), strict objects;
//   4. limits (numbers, texts, dice, uses, features, steps) and references (ids unique, names that exist; ./refs.ts).
// `readEffect` is the reader: a row that does not parse (or has an unknown schemaVersion) reads as text only, runs nothing
// and is never a throw. The dry run (running the parsed entry through the pure runner) is ./dry-run.ts.
//
// ```ts
// const result = validateEffect("card", text, 1);
// if (!result.ok) throw appError("VALIDATION", result.issues[0].message);   // issues[i].path: "uses[0].steps[2].kind"
// const read = readEffect("feature", row.effects, row.schemaVersion);
// if (read.mode === "text") showTextOnly(read.reason);
// ```

import type { CardEffect } from "../../domain/card-effects/types";
import type { AdversaryFeatureEffect } from "../../domain/adversary-effects/types";
import type { FeatureEffect } from "../../domain/feature-effects/types";
import type { EffectIssue } from "./issues";
import { checkLimits, EFFECT_LIMITS, jsonDepth, utf8Bytes } from "./limits";
import { checkReferences } from "./refs";
import { effectSchema, plainIssues, stepListFields } from "./schema";
import type { EffectKind } from "./types";

/** The effect texts' schema version this code writes and reads. A new shape is widen -> migrate -> narrow (rule 7). */
export const EFFECT_SCHEMA_VERSION = 1;

/** What each kind's text holds once it is valid. */
export interface EffectValue {
  card: CardEffect;
  feature: FeatureEffect;
  adversary: readonly AdversaryFeatureEffect[];
}

export type EffectCheck<K extends EffectKind> = { ok: true; value: EffectValue[K] } | { ok: false; issues: EffectIssue[] };

const refused = (message: string, path = ""): { ok: false; issues: EffectIssue[] } => ({ ok: false, issues: [{ path, message }] });

/** Checks an already parsed value: shape, then limits and references. */
export function validateEffectValue<K extends EffectKind>(kind: K, value: unknown): EffectCheck<K> {
  const depth = jsonDepth(value);
  if (depth > EFFECT_LIMITS.depth) return refused(`Nested too deep: at most ${EFFECT_LIMITS.depth} levels.`);
  const parsed = effectSchema(kind).safeParse(value);
  if (!parsed.success) return { ok: false, issues: plainIssues(parsed.error.issues) };
  const issues = [...checkLimits(value, stepListFields()), ...checkReferences(kind, value)];
  if (issues.length) return { ok: false, issues };
  return { ok: true, value: value as EffectValue[K] };
}

/** Checks an effect text for writing. Refuses an unknown `schemaVersion`. Never throws. */
export function validateEffect<K extends EffectKind>(kind: K, text: string, schemaVersion: number = EFFECT_SCHEMA_VERSION): EffectCheck<K> {
  if (schemaVersion !== EFFECT_SCHEMA_VERSION) return refused(`Unknown schema version ${schemaVersion}: this version writes ${EFFECT_SCHEMA_VERSION}.`);
  const bytes = utf8Bytes(text);
  if (bytes > EFFECT_LIMITS.bytes) return refused(`Too large: ${bytes} bytes, at most ${EFFECT_LIMITS.bytes}.`);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return refused("Not valid JSON.");
  }
  try {
    return validateEffectValue(kind, value);
  } catch (error) {
    return refused(`Could not be checked: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export type EffectRead<K extends EffectKind> = { mode: "effect"; value: EffectValue[K] } | { mode: "text"; reason: string; issues: EffectIssue[] };

/**
 * Reads a stored effect text. An unknown `schemaVersion` or a text that no longer validates reads as text only (the
 * entry shows its printed text, runs nothing, and the GM is warned with `reason`). Never throws.
 */
export function readEffect<K extends EffectKind>(kind: K, text: string, schemaVersion: number): EffectRead<K> {
  if (schemaVersion !== EFFECT_SCHEMA_VERSION) {
    return { mode: "text", reason: `Unknown schema version ${schemaVersion}.`, issues: [] };
  }
  const result = validateEffect(kind, text, schemaVersion);
  if (result.ok) return { mode: "effect", value: result.value };
  const first = result.issues[0];
  return { mode: "text", reason: first ? (first.path ? `${first.path}: ${first.message}` : first.message) : "Not valid.", issues: result.issues };
}
