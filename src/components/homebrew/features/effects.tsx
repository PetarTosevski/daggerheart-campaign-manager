"use client";

// A homebrew feature's effects (plan homebrew HB12): HB11's descriptor forms with the `feature` root (uses and upgrades;
// the id, source, owner and card are the resolver's and stay hidden), the validator's messages, Save and Discard. Loaded
// with next/dynamic by ./index.tsx, so the descriptor and zod stay off every route's first load.
//
// - Built-in features (Q4 a, src/lib/domain/class-features/built-in.ts; HB17): the steps are editable. While the copy
//   replaces the original, steps of its own (its uses differ from the book's) switch the built-in part off in this
//   campaign; the panel says whether the shown steps would, before they are saved.
// - Upgrades (`FeatureEffect.upgrades`) come with a copy: the panel lists each with the use it changes, and says when that
//   use is gone (the validator refuses such an upgrade; the GM removes it or brings the use back).
//
// The draft is an override over the saved text (null = not edited), never copied from it (rule 13).

import { useMemo, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { hasOwnSteps } from "@/lib/domain/class-features/built-in-off";
import { checkDraft, fixMessage } from "@/lib/homebrew/editor/check";
import { rootNode } from "@/lib/homebrew/editor/form";
import { applyEdit, effectText, openEffect, type Draft, type EditOp } from "@/lib/homebrew/editor/state";

import { EditorProvider, ObjectFields } from "../effect-editor/fields";

const ISSUES_SHOWN = 5;

/** The fields of a feature entry the resolver sets on read (never edited here). */
const HIDDEN = ["featureId", "source", "owner", "card"] as const;

export interface FeatureEffectsPanelProps {
  /** The saved effect text, or undefined for a feature without effects. */
  text: string | undefined;
  /** The feature id a new effect names (the original's, or the row's own). */
  featureId: string;
  /** The built-in feature's name when this copies one of the 13, else undefined. */
  builtIn: string | undefined;
  /** The copy replaces its original live (not beside, not archived): its own steps switch the built-in part off. */
  replacing: boolean;
  readOnly: boolean;
  busy: boolean;
  onSave: (text: string) => Promise<boolean>;
}

type UpgradeLine = { note: string; useName: string | null; missing: boolean };

/** Each upgrade of a draft with the use it changes; `missing` when it names a use the draft no longer has. */
export function upgradeLines(draft: unknown): UpgradeLine[] {
  const entry = (draft ?? {}) as { uses?: { id?: unknown; name?: unknown }[]; upgrades?: { note?: unknown; useId?: unknown }[] };
  const uses = Array.isArray(entry.uses) ? entry.uses : [];
  return (Array.isArray(entry.upgrades) ? entry.upgrades : []).map((u, i) => {
    const note = typeof u.note === "string" && u.note !== "" ? u.note : `Upgrade ${i + 1}`;
    if (typeof u.useId !== "string") return { note, useName: null, missing: false };
    const use = uses.find((x) => x.id === u.useId);
    return { note, useName: use ? String(use.name ?? use.id) : u.useId, missing: use === undefined };
  });
}

/** What the panel says about a built-in feature's code for the shown steps (Q4 a). */
export function builtInLine(name: string, replacing: boolean, ownSteps: boolean): string {
  if (!replacing) return `${name} runs on built-in code for the original. This copy has its own id: its steps run for the characters it is given.`;
  if (ownSteps) return `${name}: these steps run instead of its built-in code in this campaign. Set the steps back to the book's, archive this copy or set it beside the original to switch the built-in code on again.`;
  return `${name} runs on built-in code. Changing its name or text keeps that; saving steps of its own switches the built-in code off in this campaign.`;
}

export function FeatureEffectsPanel({ text, featureId, builtIn, replacing, readOnly, busy, onSave }: FeatureEffectsPanelProps) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const saved = useMemo(() => (text === undefined ? null : openEffect(text)), [text]);
  const shown = draft ?? (saved?.ok ? saved.draft : null);
  const check = useMemo(() => (shown === null ? null : checkDraft("feature", shown)), [shown]);
  const edited = draft !== null && (text === undefined || effectText(draft) !== text);
  const locked = readOnly;
  const upgrades = useMemo(() => upgradeLines(shown), [shown]);

  const edit = (op: EditOp) => setDraft((d: Draft | null) => applyEdit(d ?? shown, op));

  async function save() {
    if (draft === null) return;
    if (await onSave(effectText(draft))) setDraft(null);
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="hb-ffx-title" data-testid="homebrew-feature-effects">
      <h3 id="hb-ffx-title" className="m-0 text-[16px] font-semibold text-parchment">
        Effects
      </h3>
      {builtIn !== undefined ? (
        <p className="m-0 text-[14px] text-[#e8c987]" data-testid="homebrew-built-in">
          {builtInLine(builtIn, replacing, hasOwnSteps(featureId, shown as Record<string, unknown> | null))}
        </p>
      ) : null}
      {saved !== null && !saved.ok ? <p className="m-0 text-[14px] text-[#f0a8a0]">{saved.reason}</p> : null}
      {upgrades.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="m-0 text-[14px] font-semibold text-parchment">Upgrades from later cards and levels</p>
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[14px] text-[#c9d2cf]" aria-label="Upgrades">
            {upgrades.map((u, i) => (
              <li key={i} className={u.missing ? "text-[#f0a8a0]" : undefined}>
                {u.note}:{" "}
                {u.useName === null
                  ? "changes every use"
                  : u.missing
                    ? `changes the use “${u.useName}”, which this feature no longer has. Remove the upgrade or bring the use back.`
                    : `changes the use “${u.useName}”`}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {shown === null ? (
        locked ? null : (
          <BrandButton variant="neutral" size="sm" className="self-start" disabled={busy} onClick={() => setDraft({ featureId, uses: [] })}>
            Add effects
          </BrandButton>
        )
      ) : check === null ? null : (
        <EditorProvider value={{ draft: shown, check, readOnly: locked, edit }}>
          <ObjectFields node={rootNode("feature")} path={[]} hide={HIDDEN} />
          {check.ok ? null : (
            <div className="flex flex-col gap-1" data-testid="homebrew-feature-effect-issues">
              <p className="m-0 text-[14px] font-semibold text-[#f0a8a0]">Fix before saving:</p>
              <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[14px] text-[#f0a8a0]">
                {check.issues.slice(0, ISSUES_SHOWN).map((issue, i) => (
                  <li key={i}>{fixMessage(shown, issue)}</li>
                ))}
                {check.issues.length > ISSUES_SHOWN ? <li>and {check.issues.length - ISSUES_SHOWN} more.</li> : null}
              </ul>
            </div>
          )}
          {locked ? null : (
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
