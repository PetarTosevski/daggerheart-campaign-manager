import { createContext, useContext } from "react";

import { messagesAt, type DraftCheck } from "../../../../../../src/lib/homebrew/editor/check";
import type { Draft, EditOp } from "../../../../../../src/lib/homebrew/editor/state";
import { formatPath, type Path } from "../../../../../../src/lib/homebrew/effect-schema/issues";
import type { DescriptorNode } from "../../../../../../src/lib/homebrew/effect-schema/types";

/**
 * One screen of the effect editor: a part of the draft, or a question about it.
 * - `part`: the part at `path`.
 * - `kind`: which kind the part at `path` is. - `item`: which kind of item to add to the list at `path`.
 * - `field`: which of `keys` to add to the object at `path`. - `start`: which starting use to add. - `test`: the test run.
 */
export type Screen = { view: "part" | "kind" | "item" | "start" | "test"; path: Path } | { view: "field"; path: Path; keys: readonly string[] };

type EditorValue = {
  root: DescriptorNode;
  draft: Draft;
  check: DraftCheck;
  readOnly: boolean;
  edit: (op: EditOp) => void;
  open: (screen: Screen) => void;
  /**
   * After an edit that made or changed the part at `path` (`made` is the draft with it): opens the part if it has a screen
   * of its own. A question it was asked from gives way: Back from the part goes to where the question was opened.
   */
  answered: (path: Path, made: Draft) => void;
};

export const EditorContext = createContext<EditorValue | null>(null);

export function useEditor(): EditorValue {
  const editor = useContext(EditorContext);
  if (editor === null) throw new Error("useEditor must be used inside EffectForms");
  return editor;
}

/** The validator's message for exactly this part, or null. */
export function useProblem(path: Path): string | null {
  const messages = messagesAt(useEditor().check, path);
  return messages.length === 0 ? null : messages.join(" ");
}

/** How many things there are to fix in the part at `path`, itself included. */
export function problemsIn(check: DraftCheck, path: Path): number {
  const prefix = formatPath(path);
  return check.issues.filter(({ path: at }) => at.startsWith(prefix) && (at.length === prefix.length || prefix === "" || at[prefix.length] === "." || at[prefix.length] === "[")).length;
}
