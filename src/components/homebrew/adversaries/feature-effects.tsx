"use client";

// One adversary feature's effect as forms (plan homebrew HB16): HB11's and HB14's effect editor on an
// `AdversaryFeatureEffect`, with the adversary vocabulary (its triggers, Fear costs, Horde / Minion / Relentless modifiers,
// summon, countdown and spotlight steps), the validator's messages and the test run. The adversary editor holds the entry
// and saves it with the block, so there is no Save here. It loads this module with a plain import() when a feature's
// effect is first opened (./effects-field.tsx): the descriptor and zod stay off every route and off the editor's own chunk.

import { useMemo } from "react";

import type { FeatureEffectEntry } from "@/lib/adversaries/custom";
import { checkDraft, fixMessage } from "@/lib/homebrew/editor/check";
import { rootNode, resolveNode } from "@/lib/homebrew/editor/form";
import { applyEdit, type EditOp } from "@/lib/homebrew/editor/state";
import type { DescriptorNode } from "@/lib/homebrew/effect-schema/types";

import { EditorProvider, ObjectFields } from "../effect-editor/fields";
import { TestRunPanel } from "../effect-editor/test-run";

const ISSUES_SHOWN = 5;

/** Set by the editor (the feature's name) and the resolver (the block's id), never typed here. */
const HIDDEN = ["adversaryId", "feature"] as const;

/** The node of one entry: the root is the block's list of them. */
function entryNode(): DescriptorNode {
  const root = resolveNode(rootNode("adversary"));
  if (root.t !== "array") throw new Error("An adversary's effects are a list.");
  return root.of;
}

export interface FeatureEffectsPanelProps {
  entry: FeatureEffectEntry;
  onChange: (entry: FeatureEffectEntry) => void;
}

export function FeatureEffectsPanel({ entry, onChange }: FeatureEffectsPanelProps) {
  // The vocabulary's root is a list; the forms edit its one item.
  const draft = useMemo(() => [entry], [entry]);
  const check = useMemo(() => checkDraft("adversary", draft), [draft]);
  const edit = (op: EditOp) => onChange((applyEdit(draft, op) as FeatureEffectEntry[])[0]!);

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="adversary-feature-effects">
      <EditorProvider value={{ draft, check, readOnly: false, edit }}>
        <ObjectFields node={entryNode()} path={[0]} hide={HIDDEN} />
        <TestRunPanel kind="adversary" draft={draft} valid={check.ok} />
        {check.ok ? null : (
          <div className="flex flex-col gap-1" data-testid="adversary-feature-effect-issues">
            <p className="m-0 text-[14px] font-semibold text-[#f0a8a0]">Fix before saving:</p>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[14px] text-[#f0a8a0]">
              {check.issues.slice(0, ISSUES_SHOWN).map((issue, i) => (
                <li key={i}>{fixMessage(entry, { ...issue, path: issue.path.replace(/^\[0\]\.?/, "") })}</li>
              ))}
              {check.issues.length > ISSUES_SHOWN ? <li>and {check.issues.length - ISSUES_SHOWN} more.</li> : null}
            </ul>
          </div>
        )}
      </EditorProvider>
    </div>
  );
}
