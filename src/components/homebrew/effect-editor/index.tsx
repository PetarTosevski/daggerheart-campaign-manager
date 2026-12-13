"use client";

// The effect editor (plan homebrew, tracer HB11): a domain card's effect as forms built from the descriptor. The GM
// adds, removes, duplicates and reorders uses and steps (nested ones too: choose, save, check, optional) and edits
// dice, amounts, costs, limits, ranges and durations; every part shows its one-line summary and its messages, and Save
// stays off while the validator refuses, with a list that says what to fix and where.
//
// The descriptor and zod are large: the card editor loads this module with next/dynamic when an entry opens, so no
// other route carries them (docs/performance.md). The draft is an override over the saved text (null = not edited),
// never copied from it, so another GM's save shows at once while nothing is being edited (rule 13).

import { useMemo, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { checkDraft, fixMessage } from "@/lib/homebrew/editor/check";
import { rootNode } from "@/lib/homebrew/editor/form";
import { applyEdit, effectText, newCardEffect, openEffect, type Draft, type EditOp } from "@/lib/homebrew/editor/state";

import { EditorProvider, ObjectFields } from "./fields";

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
}

/** A domain card's effects: the forms, the messages, Save and Discard (the card editor says when there are none). */
export function EffectsPanel({ text, cardId, readOnly, busy, onSave }: EffectsPanelProps) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const saved = useMemo(() => (text === undefined ? null : openEffect(text)), [text]);
  const shown = draft ?? (saved?.ok ? saved.draft : null);
  const check = useMemo(() => (shown === null ? null : checkDraft("card", shown)), [shown]);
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
          <BrandButton variant="neutral" size="sm" className="self-start" disabled={busy} onClick={() => setDraft(newCardEffect(cardId))}>
            Add effects
          </BrandButton>
        )
      ) : check === null ? null : (
        <EditorProvider value={{ draft: shown, check, readOnly, edit }}>
          <ObjectFields node={rootNode("card")} path={[]} hide={["cardId"]} />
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
