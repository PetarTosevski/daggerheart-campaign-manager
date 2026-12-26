"use client";

// The effect part of one feature in the custom adversary editor (plan homebrew HB16): what the feature does in one line
// per use, and buttons to add an effect (empty, or the book's own for a copied feature), open its forms and remove it.
// The forms are a large chunk, asked for with a plain import() on the first "Edit effect", with an error and a working
// "Try again" (SW3: React.lazy keeps a rejected import for good).

import { useId, useState, type ComponentType } from "react";

import { BrandButton } from "@/components/brand/buttons";
import type { FeatureEffectEntry } from "@/lib/adversaries/custom";
import { summarizeUse } from "@/lib/homebrew/editor/summary";

import type { FeatureEffectsPanelProps } from "./feature-effects";

type Forms = { status: "idle" | "loading" | "failed" } | { status: "ready"; Panel: ComponentType<FeatureEffectsPanelProps> };
export type EffectForms = { forms: Forms; load: () => void };

/** The effect forms' chunk, shared by every feature of one open editor. */
export function useEffectForms(): EffectForms {
  const [forms, setForms] = useState<Forms>({ status: "idle" });
  async function run() {
    setForms({ status: "loading" });
    try {
      const { FeatureEffectsPanel } = await import("./feature-effects");
      setForms({ status: "ready", Panel: FeatureEffectsPanel });
    } catch {
      setForms({ status: "failed" });
    }
  }
  return {
    forms,
    load: () => {
      if (forms.status === "idle" || forms.status === "failed") void run();
    },
  };
}

const usesOf = (entry: FeatureEffectEntry): unknown[] => (Array.isArray(entry.uses) ? entry.uses : []);

export function EffectsField({
  feature,
  entry,
  book,
  open,
  onOpen,
  onChange,
  forms: { forms, load },
}: {
  /** The feature's name, for the buttons. */
  feature: string;
  entry: FeatureEffectEntry | undefined;
  /** The original's effect for a feature of this name, when the block is a copy and has one. */
  book: FeatureEffectEntry | undefined;
  open: boolean;
  onOpen: (open: boolean) => void;
  /** The feature's entry, or null to remove it. `book` passes the original's. */
  onChange: (entry: FeatureEffectEntry | null | "new" | "book") => void;
  forms: EffectForms;
}) {
  const bodyId = useId();
  const name = feature.trim() || "this feature";
  function show() {
    load();
    onOpen(true);
  }

  if (entry === undefined) {
    return (
      <div className="adx-fx" role="group" aria-label={`Effect of ${name}`}>
        <p className="adx-hint">No effect: in a fight the GM resolves the text by hand.</p>
        <div className="adx-item-tools">
          <BrandButton
            variant="neutral"
            ink
            onClick={() => {
              onChange("new");
              show();
            }}
          >
            Add an effect
          </BrandButton>
          {book ? (
            <BrandButton variant="neutral" ink onClick={() => onChange("book")}>
              Use the book’s effect
            </BrandButton>
          ) : null}
        </div>
      </div>
    );
  }
  const uses = usesOf(entry);
  return (
    <div className="adx-fx" role="group" aria-label={`Effect of ${name}`}>
      {uses.length === 0 ? (
        <p className="adx-hint">The effect has no uses yet.</p>
      ) : (
        <ul className="adx-fx-uses" aria-label={`What ${name} does`}>
          {uses.map((use, i) => (
            <li key={i}>{summarizeUse(use)}</li>
          ))}
        </ul>
      )}
      <div className="adx-item-tools">
        <BrandButton variant="neutral" ink aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={() => (open ? onOpen(false) : show())}>
          {open ? "Close effect" : "Edit effect"}
        </BrandButton>
        <BrandButton variant="danger" ink onClick={() => onChange(null)}>
          Remove effect
        </BrandButton>
      </div>
      {open ? (
        <div id={bodyId} className="adx-fx-forms">
          {forms.status === "ready" ? (
            <forms.Panel entry={entry} onChange={onChange} />
          ) : forms.status === "failed" ? (
            <div role="alert" className="adx-error">
              <p className="m-0">The effect editor failed to load.</p>
              <BrandButton variant="neutral" size="sm" className="mt-2" onClick={load}>
                Try again
              </BrandButton>
            </div>
          ) : (
            <p role="status" className="m-0 text-[14px] text-[#c9d2cf]">
              Loading the effect editor…
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
