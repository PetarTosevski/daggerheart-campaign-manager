import { useMemo, useState } from "react";

import { applyEdit, effectText, openEffect, type Draft, type EditOp } from "../../../../../../src/lib/homebrew/editor/state";

import { isObject } from "./parts";

/** The unsaved effect, and the saved text its editing began on (undefined: there was none). */
type Held = { value: Draft; from: string | undefined };

/** The saved effect (`draft`), the text an unchanged draft gives (`same`), or why the text can't be edited. */
type Saved = { draft: Draft | null; same: string | undefined; unreadable: string | null };

function readSaved(text: string | undefined): Saved {
  if (text === undefined) return { draft: null, same: undefined, unreadable: null };
  const opened = openEffect(text);
  if (!opened.ok) return { draft: null, same: text, unreadable: opened.reason };
  if (!isObject(opened.draft)) return { draft: null, same: text, unreadable: "The stored text is not an effect." };
  return { draft: opened.draft, same: effectText(opened.draft), unreadable: null };
}

/**
 * An entry's effect being edited, as an override over the live saved text (rule 13; ../draft.ts does the same for the
 * printed fields): another GM's save shows at once while nothing is edited, and while something is, the draft stays and
 * the GM chooses which of the two to keep. A stored text that is no effect is left alone (`unreadable`).
 */
export function useEffectDraft(text: string | undefined) {
  const [held, setHeld] = useState<Held | null>(null);
  const saved = useMemo(() => readSaved(text), [text]);

  // Edited back to what is saved is not edited.
  const differs = (h: Held | null): h is Held => h !== null && effectText(h.value) !== saved.same;
  const edited = differs(held);
  const value: Draft | null = edited ? held.value : saved.draft;

  return {
    value,
    edited,
    /** The saved effect changed after the editing began. */
    conflict: edited && held.from !== text,
    savedDraft: saved.draft,
    unreadable: saved.unreadable,
    begin: (draft: Draft) => setHeld({ value: draft, from: text }),
    edit: (op: EditOp) => setHeld((h) => (differs(h) ? { ...h, value: applyEdit(h.value, op) } : { value: applyEdit(value, op), from: text })),
    /** Keeps the draft over the effect saved now. */
    keep: () => setHeld((h) => h && { ...h, from: text }),
    drop: () => setHeld(null),
    /** `sent` was saved: what was edited meanwhile is still unsaved, now over `sent`. */
    wasSaved: (sent: string) => setHeld((h) => (h === null || effectText(h.value) === sent ? null : { ...h, from: sent })),
  };
}
