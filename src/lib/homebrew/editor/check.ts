// The effect editor's validation (plan homebrew, tracer HB11): the draft goes through the same validator the server
// runs on save (HB2's `validateEffect`: shape, limits, references, size), and each refusal is kept by its path so the
// form shows it next to its field, and in words that say where to look ("Use 1 “Vicious Entangle”, step 2 (Deal 1d8
// damage to the targets), Die: Must be one of: 4, 6, 8, 10, 12, 20."). Save stays off while anything is refused.
// Shared with the phone (PH2). Pure: no React, no DOM.

import { formatPath, type EffectIssue, type Path } from "../effect-schema/issues";
import type { EffectKind } from "../effect-schema/types";
import { validateEffect } from "../effect-schema/validate";
import { effectText, getAt, type Draft } from "./state";
import { stepSummary } from "./summary";
import { fieldLabel, humanize } from "./words";

export interface DraftCheck {
  ok: boolean;
  issues: readonly EffectIssue[];
  /** Messages by path (`uses[0].steps[1].amount.value`). */
  byPath: ReadonlyMap<string, readonly string[]>;
}

/** Checks a draft as the server will on save. */
export function checkDraft(kind: EffectKind, draft: Draft): DraftCheck {
  const result = validateEffect(kind, effectText(draft));
  if (result.ok) return { ok: true, issues: [], byPath: new Map() };
  const byPath = new Map<string, string[]>();
  for (const issue of result.issues) byPath.set(issue.path, [...(byPath.get(issue.path) ?? []), issue.message]);
  return { ok: false, issues: result.issues, byPath };
}

/** The messages for exactly this path. */
export const messagesAt = (check: DraftCheck, path: Path): readonly string[] => check.byPath.get(formatPath(path)) ?? [];

/** `uses[0].steps[2].kind` -> `["uses", 0, "steps", 2, "kind"]`. */
export function parsePath(path: string): (string | number)[] {
  const out: (string | number)[] = [];
  for (const m of path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) out.push(m[2] !== undefined ? Number(m[2]) : m[1]);
  return out;
}

const STEP_LISTS: Readonly<Record<string, string>> = {
  steps: "step",
  onFail: "failed-save step",
  onSuccess: "successful-save step",
  then: "pass step",
  otherwise: "fail step",
  extraSteps: "extra step",
  ifUnable: "if-unable step",
  attackerSteps: "attacker step",
  onEnter: "on-enter step",
  onCross: "on-cross step",
  onActInside: "act-inside step",
};

/**
 * Where a path points, in words: uses, steps and options by number and summary, other parts by their field names.
 * `uses[0].steps[1].amount.value` -> "Use 1 “Vicious Entangle”, step 2 (Mark 1 Stress), Amount, Value".
 */
export function describePath(draft: Draft, path: string): string {
  const parts = parsePath(path);
  if (parts.length === 0) return "The effect";
  const words: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const next = parts[i + 1];
    if (typeof part === "string" && typeof next === "number") {
      const item = getAt(draft, parts.slice(0, i + 2));
      if (part === "uses") {
        const name = (item as { name?: unknown } | undefined)?.name;
        words.push(`Use ${next + 1}${typeof name === "string" && name ? ` “${name}”` : ""}`);
      } else if (STEP_LISTS[part]) {
        words.push(`${STEP_LISTS[part]} ${next + 1} (${stepSummary(item)})`);
      } else if (part === "options") {
        const label = (item as { label?: unknown } | undefined)?.label;
        words.push(`option ${next + 1}${typeof label === "string" && label ? ` “${label}”` : ""}`);
      } else {
        words.push(`${humanize(part)} ${next + 1}`);
      }
      i++;
    } else if (typeof part === "string") {
      words.push(fieldLabel(part));
    } else {
      words.push(`item ${part + 1}`);
    }
  }
  const text = words.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One refusal as a sentence that says what to fix and where. */
export const fixMessage = (draft: Draft, issue: EffectIssue): string => `${describePath(draft, issue.path)}: ${issue.message}`;
