"use client";

// The effect editor (plan homebrew, tracer HB11): a domain card's effect as forms built from the descriptor. The GM
// adds, removes, duplicates and reorders uses and steps (nested ones too: choose, save, check, optional) and edits
// dice, amounts, costs, limits, ranges and durations; every part shows its one-line summary and its messages, and Save
// stays off while the validator refuses, with a list that says what to fix and where.
//
// The descriptor and zod are large: the card editor loads this module with next/dynamic when an entry opens, so no
// other route carries them (docs/performance.md). The draft is an override over the saved text (null = not edited),
// never copied from it, so another GM's save shows at once while nothing is being edited (rule 13).
//
// HB14: a new effect (or a new use) can start from a starting point (attack, heal, buff, reaction, passive); a test run
// shows what the engine would do with sample dice before saving. `kind`, `hide` and `newDraft` let a feature or an
// adversary editor use the same panel; a card editor passes none of them.

import { useId, useMemo, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { checkDraft, fixMessage } from "@/lib/homebrew/editor/check";
import { rootNode } from "@/lib/homebrew/editor/form";
import { applyEdit, effectText, getAt, openEffect, type Draft, type EditOp } from "@/lib/homebrew/editor/state";
import { newEffect, STARTERS, starterUse, type StarterId } from "@/lib/homebrew/editor/starters";
import type { EffectKind } from "@/lib/homebrew/effect-schema/types";

import { EditorProvider, input, ObjectFields } from "./fields";
import { TestRunPanel } from "./test-run";

/** How many refusals the list above Save names (the rest are counted). */
const ISSUES_SHOWN = 5;

export interface EffectsPanelProps {
  /** The saved effect text, or undefined for a card without effects. */
  text: string | undefined;
  /** The id a new effect names (the card's id). */
  cardId: string;
  readOnly: boolean;
  busy: boolean;
  /** Saves a text; true when it was saved (the draft is then dropped). */
  onSave: (text: string) => Promise<boolean>;
  /** HB14: the entry's kind (default `card`). */
  kind?: EffectKind;
  /** HB14: root fields not shown (default `["cardId"]` for a card, none otherwise). */
  hide?: readonly string[];
  /** HB14: the new entry "Add effects" starts (default a card's `{cardId, uses}`), with the starting use picked, if any. */
  newDraft?: (starter?: StarterId) => Draft;
}

/** A domain card's effects: the forms, the messages, Save and Discard (the card editor says when there are none). */
export function EffectsPanel({ text, cardId, readOnly, busy, onSave, kind = "card", hide, newDraft }: EffectsPanelProps) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [starter, setStarter] = useState<StarterId | "">("");
  const starterId = useId();
  // Starting points are card uses; an adversary's uses are another shape.
  const starters = kind !== "adversary";
  const start = (picked?: StarterId) => (newDraft ? newDraft(picked) : newEffect({ cardId }, picked));
  const saved = useMemo(() => (text === undefined ? null : openEffect(text)), [text]);
  const shown = draft ?? (saved?.ok ? saved.draft : null);
  const check = useMemo(() => (shown === null ? null : checkDraft(kind, shown)), [kind, shown]);
  const edited = draft !== null && (text === undefined || effectText(draft) !== text);

  const edit = (op: EditOp) => setDraft((d: Draft | null) => applyEdit(d ?? shown, op));

  async function save() {
    if (draft === null) return;
    if (await onSave(effectText(draft))) setDraft(null);
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="hb-fx-title" data-testid="homebrew-effect-editor">
      <h3 id="hb-fx-title" className="m-0 text-[16px] font-semibold text-parchment">
        Effects
      </h3>
      {saved !== null && !saved.ok ? <p className="m-0 text-[14px] text-[#f0a8a0]">{saved.reason}</p> : null}
      {shown === null ? (
        readOnly ? null : (
          <div className="flex flex-wrap items-end gap-2">
            {starters ? <StarterSelect id={starterId} value={starter} onChange={setStarter} empty="Nothing yet (no uses)" /> : null}
            <BrandButton variant="neutral" size="sm" disabled={busy} onClick={() => setDraft(start(starter || undefined))}>
              Add effects
            </BrandButton>
          </div>
        )
      ) : check === null ? null : (
        <EditorProvider value={{ draft: shown, check, readOnly, edit }}>
          <ObjectFields node={rootNode(kind)} path={[]} hide={hide ?? (kind === "card" ? ["cardId"] : [])} />
          {readOnly || !starters || !Array.isArray(getAt(shown, ["uses"])) ? null : (
            <div className="flex flex-wrap items-end gap-2">
              <StarterSelect id={starterId} value={starter || "attack"} onChange={setStarter} />
              <BrandButton
                variant="neutral"
                size="sm"
                disabled={busy}
                onClick={() => edit({ op: "insert", path: ["uses"], index: (getAt(shown, ["uses"]) as unknown[]).length, item: starterUse(starter || "attack", shown) })}
              >
                Add starting use
              </BrandButton>
            </div>
          )}
          {readOnly ? null : <TestRunPanel kind={kind} draft={shown} valid={check.ok} />}
          {check.ok ? null : (
            <div className="flex flex-col gap-1" data-testid="homebrew-effect-issues">
              <p className="m-0 text-[14px] font-semibold text-[#f0a8a0]">Fix before saving:</p>
              <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[14px] text-[#f0a8a0]">
                {check.issues.slice(0, ISSUES_SHOWN).map((issue, i) => (
                  <li key={i}>{fixMessage(shown, issue)}</li>
                ))}
                {check.issues.length > ISSUES_SHOWN ? <li>and {check.issues.length - ISSUES_SHOWN} more.</li> : null}
              </ul>
            </div>
          )}
          {readOnly ? null : (
            <div className="flex flex-wrap gap-2">
              <BrandButton variant="confirm" size="sm" disabled={busy || !edited || !check.ok} onClick={() => void save()}>
                Save effects
              </BrandButton>
              <BrandButton variant="cancel" size="sm" disabled={busy || draft === null} onClick={() => setDraft(null)}>
                Discard changes
              </BrandButton>
            </div>
          )}
        </EditorProvider>
      )}
    </section>
  );
}

/** The starting points as a select, with each one's help under it. */
function StarterSelect({ id, value, onChange, empty }: { id: string; value: StarterId | ""; onChange: (value: StarterId | "") => void; empty?: string }) {
  const help = STARTERS.find((s) => s.id === value)?.help;
  return (
    <div className="flex min-w-[12rem] flex-col gap-1">
      <label className="flex flex-col gap-1 text-[13px] text-[#9fb0ab]" htmlFor={id}>
        Start from
        <select id={id} className={input} value={value} onChange={(e) => onChange(e.target.value as StarterId | "")}>
          {empty !== undefined ? <option value="">{empty}</option> : null}
          {STARTERS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      {help ? <p className="m-0 max-w-[28rem] text-[12px] text-[#9fb0ab]">{help}</p> : null}
    </div>
  );
}
