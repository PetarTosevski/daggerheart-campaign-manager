"use client";

// A homebrew feature's effects (plan homebrew HB12, HB12b): HB14's effects panel with the `feature` root (uses and
// upgrades; the id, source, owner and card are the resolver's and stay hidden): starting points, the forms, the test
// run, the validator's messages, Save and Discard. Loaded with next/dynamic by ./index.tsx, so the descriptor and zod
// stay off every route's first load.
//
// Above it, three notes on the saved effect:
// - Built-in features (Q4 a, src/lib/domain/class-features/built-in.ts; HB17): while the copy replaces the original,
//   steps of its own (its uses differ from the book's) switch the built-in part off in this campaign; the note says
//   whether it runs now, and what saving new steps does.
// - Upgrades (`FeatureEffect.upgrades`) come with a copy: each with the use it changes. The validator refuses an upgrade
//   whose use the draft removed, so that shows under the forms before saving.
// - Uses that trigger at the start of a session (HB22): whether each runs by itself or waits for the player.

import { useMemo } from "react";

import { hasOwnSteps } from "@/lib/domain/class-features/built-in-off";
import type { CardUse } from "@/lib/domain/card-effects/types";
import { parseFeatureId } from "@/lib/domain/feature-effects/ids";
import { startUseLines } from "@/lib/domain/session-features/start-uses";
import { newEffect, type FeatureHead } from "@/lib/homebrew/editor/starters";
import { openEffect } from "@/lib/homebrew/editor/state";
import { HOMEBREW_FEATURE_OWNER } from "@/lib/homebrew/ids";

import { EffectsPanel } from "../effect-editor";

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

/** What the panel says about a built-in feature's code for the saved steps (Q4 a). */
export function builtInLine(name: string, replacing: boolean, ownSteps: boolean): string {
  if (!replacing) return `${name} runs on built-in code for the original. This copy has its own id: its steps run for the characters it is given.`;
  if (ownSteps) return `${name}: these steps run instead of its built-in code in this campaign. Set the steps back to the book's, archive this copy or set it beside the original to switch the built-in code on again.`;
  return `${name} runs on built-in code. Changing its name or text keeps that; saving steps of its own switches the built-in code off in this campaign.`;
}

/** What the panel says about the saved effect's session-start uses (HB22); none for an effect that does not read. */
export function sessionStartLines(draft: unknown): ReturnType<typeof startUseLines> {
  const uses = (draft as { uses?: unknown } | null)?.uses;
  try {
    return Array.isArray(uses) ? startUseLines({ uses: uses as CardUse[] }) : [];
  } catch {
    return [];
  }
}

/** What a new effect entry names: the feature's id, source and owner (the resolver sets all three again on read). */
function headOf(featureId: string): FeatureHead {
  const parts = parseFeatureId(featureId);
  return { featureId, source: parts?.source ?? "class", owner: parts?.owner ?? HOMEBREW_FEATURE_OWNER };
}

export function FeatureEffectsPanel({ text, featureId, builtIn, replacing, readOnly, busy, onSave }: FeatureEffectsPanelProps) {
  const saved = useMemo(() => {
    const opened = text === undefined ? null : openEffect(text);
    return opened?.ok ? opened.draft : null;
  }, [text]);
  const upgrades = useMemo(() => upgradeLines(saved), [saved]);
  const atStart = useMemo(() => sessionStartLines(saved), [saved]);

  return (
    <div className="flex flex-col gap-3" data-testid="homebrew-feature-effects">
      {builtIn !== undefined ? (
        <p className="m-0 text-[14px] text-[#e8c987]" data-testid="homebrew-built-in">
          {builtInLine(builtIn, replacing, hasOwnSteps(featureId, text))}
        </p>
      ) : null}
      {atStart.length > 0 ? (
        <div className="flex flex-col gap-1" data-testid="homebrew-session-start">
          <p className="m-0 text-[14px] font-semibold text-parchment">At the start of a session</p>
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[14px] text-[#c9d2cf]" aria-label="At the start of a session">
            {atStart.map((u) => (
              <li key={u.useId}>
                “{u.name}” {u.text}
              </li>
            ))}
          </ul>
          <p className="m-0 text-[14px] text-[#c9d2cf]">With Session-start effects on Manual in House rules, none of them runs: you get a note for each.</p>
        </div>
      ) : null}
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
      <EffectsPanel
        kind="feature"
        text={text}
        cardId={featureId}
        hide={HIDDEN}
        newDraft={(starter) => newEffect(headOf(featureId), starter)}
        readOnly={readOnly}
        busy={busy}
        onSave={onSave}
      />
    </div>
  );
}
