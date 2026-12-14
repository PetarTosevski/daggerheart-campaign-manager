"use client";

// An item's effects (plan homebrew HB13): HB11's effect editor (forms built from the descriptor, messages by path) on
// one feature entry, the item's feature `item:<item id>:feature` (HB4). The item editor loads this module with
// next/dynamic, so the descriptor and zod stay off the page's first load and off every other route. The draft is an
// override over the saved text (null = not edited), never copied from it (rule 13).

import { useMemo, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { checkDraft, fixMessage } from "@/lib/homebrew/editor/check";
import { rootNode } from "@/lib/homebrew/editor/form";
import { applyEdit, effectText, openEffect, type Draft, type EditOp } from "@/lib/homebrew/editor/state";

import { EditorProvider, ObjectFields } from "../effect-editor/fields";

const ISSUES_SHOWN = 5;

/**
 * A new item effect: one feature entry with no uses. `featureId` / `owner` name the item's feature; the engine sets
 * them (and the source `item`) on read (`featureEffectIn`), so `source` only has to be a valid feature source here.
 */
export const newItemEffect = (itemId: string): Draft => ({ featureId: `item:${itemId}:feature`, source: "class", owner: itemId, uses: [] });

export interface ItemEffectsPanelProps {
  text: string | undefined;
  /** The item's id (`hb-<key>`, or its original's): a new effect names it. */
  itemId: string;
  readOnly: boolean;
  busy: boolean;
  onSave: (text: string) => Promise<boolean>;
}

export function ItemEffectsPanel({ text, itemId, readOnly, busy, onSave }: ItemEffectsPanelProps) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const saved = useMemo(() => (text === undefined ? null : openEffect(text)), [text]);
  const shown = draft ?? (saved?.ok ? saved.draft : null);
  const check = useMemo(() => (shown === null ? null : checkDraft("feature", shown)), [shown]);
  const edited = draft !== null && (text === undefined || effectText(draft) !== text);

  const edit = (op: EditOp) => setDraft((d: Draft | null) => applyEdit(d ?? shown, op));

  async function save() {
    if (draft === null) return;
    if (await onSave(effectText(draft))) setDraft(null);
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="hb-item-fx-title" data-testid="homebrew-effect-editor">
      <h3 id="hb-item-fx-title" className="m-0 text-[16px] font-semibold text-parchment">
        Effects
      </h3>
      {saved !== null && !saved.ok ? <p className="m-0 text-[14px] text-[#f0a8a0]">{saved.reason}</p> : null}
      {shown === null ? (
        readOnly ? null : (
          <BrandButton variant="neutral" size="sm" className="self-start" disabled={busy} onClick={() => setDraft(newItemEffect(itemId))}>
            Add effects
          </BrandButton>
        )
      ) : check === null ? null : (
        <EditorProvider value={{ draft: shown, check, readOnly, edit }}>
          <ObjectFields node={rootNode("feature")} path={[]} hide={["featureId", "source", "owner", "card"]} />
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
