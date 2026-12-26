import { ConvexError } from "convex/values";
import { useRef, useState } from "react";

import { errorMessage } from "../../../../../src/lib/convex-errors";
import type { HomebrewErrorCode } from "../../../../../src/lib/errors/homebrew";

/** A form's fields as text (numbers as typed). */
export type Form = Readonly<Record<string, string>>;

/** One edited field: what was typed, and the saved value it was typed over. */
type Edit = { value: string; from: string };

/**
 * Unsaved edits as overrides over the live entry (rule 13: nothing is copied from it), so a save by another GM shows at
 * once in every field not being edited. A field whose saved value moved after the typing began is a conflict: the typed
 * text stays, and the GM chooses which one to keep before saving (never a silent overwrite).
 */
export function useDraft(saved: Form) {
  const [edits, setEdits] = useState<Readonly<Record<string, Edit>>>({});
  const values: Record<string, string> = { ...saved };
  for (const [key, edit] of Object.entries(edits)) values[key] = edit.value;
  const changed = Object.keys(edits).filter((key) => edits[key].value !== saved[key]);
  const conflicts = changed.filter((key) => edits[key].from !== saved[key]);

  function drop(keys: readonly string[]) {
    setEdits((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !keys.includes(key))));
  }

  return {
    values: values as Form,
    changed,
    conflicts,
    set(key: string, value: string) {
      if (value === saved[key]) return drop([key]);
      setEdits((current) => ({ ...current, [key]: { value, from: current[key]?.from ?? saved[key] } }));
    },
    /** Goes back to the saved value of `keys`. */
    drop,
    /** Keeps what was typed over the value saved now. */
    keep(key: string) {
      setEdits((current) => (current[key] ? { ...current, [key]: { value: current[key].value, from: saved[key] } } : current));
    },
  };
}

export type Draft = ReturnType<typeof useDraft>;

const CHANGED: HomebrewErrorCode = "HOMEBREW_CHANGED";

function entryMoved(error: unknown): boolean {
  return error instanceof ConvexError && (error.data as { code?: unknown } | null)?.code === CHANGED;
}

type WriterState = { pending: boolean; error: string | null; changed: boolean };

/**
 * Runs one write at a time and keeps its refusal as text. `changed`: the entry moved since it was read
 * (HOMEBREW_CHANGED). A second tap while one runs is dropped. The result, or undefined when it was refused or dropped.
 */
export function useWriter() {
  const running = useRef(false);
  const [state, setState] = useState<WriterState>({ pending: false, error: null, changed: false });

  async function run<R>(write: () => Promise<R>): Promise<R | undefined> {
    if (running.current) return undefined;
    running.current = true;
    setState({ pending: true, error: null, changed: false });
    try {
      const result = await write();
      setState({ pending: false, error: null, changed: false });
      return result;
    } catch (caught) {
      setState({ pending: false, error: errorMessage(caught), changed: entryMoved(caught) });
      return undefined;
    } finally {
      running.current = false;
    }
  }

  return { ...state, run };
}

export type Writer = ReturnType<typeof useWriter>;

/** One field of the entry to write, and the form keys it covers (thresholds and a feature line take two). */
export type FieldWrite<C> = { keys: readonly string[]; change: C };

/**
 * Sends each changed field on its own (rule 12), each based on the version the one before wrote. A saved field leaves
 * the draft at once, so what a refusal leaves behind is exactly what is still unsaved.
 */
export async function sendFields<C>(
  version: number,
  writes: readonly FieldWrite<C>[],
  send: (version: number, change: C) => Promise<{ version: number }>,
  saved: (keys: readonly string[]) => void,
): Promise<number> {
  let current = version;
  for (const { keys, change } of writes) {
    current = (await send(current, change)).version;
    saved(keys);
  }
  return current;
}
