"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { useState, type FormEvent, type ReactNode } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { Modal } from "@/components/brand/modal";
import {
  blank,
  bookEffect,
  changedFields,
  effectsTextOf,
  IMPROVISED,
  linkEffects,
  RANGES,
  swapFeatures,
  unlinkFeature,
  validateCustom,
  withImprovisedStats,
  type CustomAdversaryInput,
  type CustomFeature,
  type CustomTier,
  type FeatureEffectEntry,
  type LinkedEffect,
} from "@/lib/adversaries/custom";
import { errorMessage } from "@/lib/convex-errors";
import { RuleError } from "@/lib/errors/app-error";
import type { HomebrewMode } from "@/lib/homebrew/types";
import { ADVERSARY_INDEX } from "@/lib/srd/adversary-index";
import { ADVERSARY_TYPES, type AdversaryFeatureKind, type AdversaryType } from "@/lib/srd/types";
import { useIntent } from "@/lib/use-intent";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { EffectsField, useEffectForms } from "../../homebrew/adversaries/effects-field";
import { StatBlock } from "../catalogue/stat-block";

/**
 * What the editor opens on: a new block (a duplicate or a blank one) or an existing custom adversary. `version` is set
 * for a homebrew block (plan homebrew): the save names it, and only such a block holds effects.
 */
export type EditorTarget =
  | { mode: "new"; initial: CustomAdversaryInput; basedOn?: string; blank?: boolean }
  | { mode: "edit"; customId: Id<"customAdversaries">; initial: CustomAdversaryInput; basedOn?: string; version?: number };

const TIERS: readonly CustomTier[] = [1, 2, 3, 4];
const KINDS: readonly { id: AdversaryFeatureKind; label: string }[] = [
  { id: "passive", label: "Passive" },
  { id: "action", label: "Action" },
  { id: "reaction", label: "Reaction" },
  { id: "evolution", label: "Evolution" },
];

/** The improvised numbers a blank block of `tier` and `type` starts with (to tell whether the GM changed them). */
function prefillOf(draft: Pick<CustomAdversaryInput, "tier" | "type">) {
  const b = blank(draft.tier as CustomTier, draft.type);
  return JSON.stringify([b.difficulty, b.thresholds, b.hp, b.stress, b.attack, b.hordePerHp]);
}
const numbersOf = (d: CustomAdversaryInput) => JSON.stringify([d.difficulty, d.thresholds, d.hp, d.stress, d.attack, d.hordePerHp]);

/** A whole-number input; blank means `null` where `nullable` (thresholds "None", no Fear cost, no countdown). */
function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  nullable,
}: {
  label: string;
  value: number | null | undefined;
  onChange: (value: number | null) => void;
  min: number;
  max: number;
  nullable?: boolean;
}) {
  return (
    <label className="adx-field">
      <span className="adx-lbl">{label}</span>
      <input
        className="adx-in"
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={1}
        value={value === null || value === undefined || Number.isNaN(value) ? "" : value}
        onChange={(e) => onChange(e.target.value === "" ? (nullable ? null : Number.NaN) : Number(e.target.value))}
      />
    </label>
  );
}

function TextField({ label, value, onChange, maxLength }: { label: string; value: string; onChange: (value: string) => void; maxLength: number }) {
  return (
    <label className="adx-field">
      <span className="adx-lbl">{label}</span>
      <input className="adx-in" type="text" value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/**
 * A number or the book's own text (HB16: a dice attack bonus, a countdown label). Digits are the number at once; other
 * text stays as typed and `validateCustom` checks it on Save.
 */
function NumberOrTextField({ label, value, onChange, maxLength, placeholder }: { label: string; value: number | string | undefined; onChange: (value: number | string) => void; maxLength: number; placeholder?: string }) {
  return (
    <label className="adx-field">
      <span className="adx-lbl">{label}</span>
      <input
        className="adx-in"
        type="text"
        value={value ?? ""}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => onChange(/^-?\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value)}
      />
    </label>
  );
}

function Fieldset({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="adx-fs">
      <legend className="adx-legend">{legend}</legend>
      {children}
    </fieldset>
  );
}

/** An effect whose feature is gone (renamed or removed where effects are not shown): give it to one without an effect, or remove it. */
function Orphan({ name, features, onGive, onRemove }: { name: string; features: { index: number; name: string }[]; onGive: (index: number) => void; onRemove: () => void }) {
  return (
    <div className="adx-row" role="group" aria-label={`Effect of ${name}, no feature`}>
      <label className="adx-field">
        <span className="adx-lbl">Give “{name}” to</span>
        <select className="adx-in" value="" onChange={(e) => onGive(Number(e.target.value))}>
          <option value="" disabled>
            Pick a feature
          </option>
          {features.map((f) => (
            <option key={f.index} value={f.index}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      <BrandButton variant="danger" ink className="self-end" onClick={onRemove}>
        Remove effect
      </BrandButton>
    </div>
  );
}

/** The first thing wrong with a block's effects, in words that name the feature; null when they are fine (or the check cannot load: the server checks too). */
async function effectsProblem(text: string): Promise<string | null> {
  let editor: typeof import("@/lib/homebrew/editor/check");
  try {
    editor = await import("@/lib/homebrew/editor/check");
  } catch {
    return null;
  }
  const entries = JSON.parse(text) as FeatureEffectEntry[];
  const issue = editor.checkDraft("adversary", entries).issues[0];
  if (issue === undefined) return null;
  const at = /^\[(\d+)\]\.?/.exec(issue.path);
  const entry = at ? entries[Number(at[1])] : undefined;
  if (!at || !entry) return `The effects: ${issue.message}`;
  return `The effect of ${String(entry.feature)}: ${editor.fixMessage(entry, { ...issue, path: issue.path.slice(at[0].length) })}`;
}

/**
 * The parchment editor: the stat block's sections as inputs, with a live preview. Saves only on "Save". Plan homebrew
 * HB16: with homebrew on, each feature's effect is edited with it and saved in the same write, and a new copy says whether
 * it replaces its original.
 */
export function CustomEditor({
  campaignId,
  target,
  onClose,
  onSaved,
}: {
  campaignId: Id<"campaigns">;
  target: EditorTarget | null;
  onClose: () => void;
  onSaved?: (customId: Id<"customAdversaries">) => void;
}) {
  const title = target === null ? "Custom adversary" : target.mode === "edit" ? `Edit ${target.initial.name}` : "New custom adversary";
  return (
    <Modal open={target !== null} onClose={onClose} title={title} className="max-w-[1180px] p-4 sm:p-7">
      {target ? <EditorForm campaignId={campaignId} target={target} onClose={onClose} onSaved={onSaved} /> : null}
    </Modal>
  );
}

function EditorForm({
  campaignId,
  target,
  onClose,
  onSaved,
}: {
  campaignId: Id<"campaigns">;
  target: EditorTarget;
  onClose: () => void;
  onSaved?: (customId: Id<"customAdversaries">) => void;
}) {
  const [draft, setDraft] = useState<CustomAdversaryInput>(target.initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const create = useIntent(api.customAdversaries.create);
  const update = useMutation(api.customAdversaries.update);
  // Plan homebrew HB16: effects, and the choice to replace the original, while homebrew is on for this campaign's GM.
  const homebrewOn = useQuery(api.homebrew.library, { campaignId })?.enabled === true;
  const [mode, setMode] = useState<HomebrewMode>("beside");
  // Effects linked to their features by position, so a rename or a move keeps them; null = the stored text does not read.
  const [links, setLinks] = useState<LinkedEffect[] | null>(() => linkEffects(target.initial.features, target.initial.effects));
  const [openEffect, setOpenEffect] = useState<number | null>(null);
  const forms = useEffectForms();
  const { basedOn } = target;
  const holdsEffects = homebrewOn && (target.mode === "new" || target.version !== undefined);
  const original = basedOn === undefined ? undefined : ADVERSARY_INDEX.find((a) => a.id === basedOn)?.name;
  const orphans = (links ?? []).filter((l) => l.feature === null);

  /** Sets, adds ("new", or the book's own) or removes the effect of feature `i`. */
  function setEffect(i: number, value: FeatureEffectEntry | null | "new" | "book") {
    const feature = draft.features[i]!.name;
    if (value === null) setOpenEffect(null);
    setLinks((current) => {
      const all = current ?? [];
      if (value === null) return all.filter((l) => l.feature !== i);
      // Every entry of a block names the same adversary; the engine reads the block's own id instead.
      const adversaryId = all[0]?.entry.adversaryId ?? basedOn ?? "homebrew";
      if (value === "new") return [...all, { feature: i, entry: { adversaryId, feature, uses: [] } }];
      if (value === "book") {
        const entry = basedOn === undefined ? undefined : bookEffect(basedOn, feature);
        return entry ? [...all, { feature: i, entry: { ...entry, adversaryId } }] : all;
      }
      return all.map((l) => (l.feature === i ? { ...l, entry: value } : l));
    });
  }

  const set = <K extends keyof CustomAdversaryInput>(key: K, value: CustomAdversaryInput[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setAttack = (patch: Partial<CustomAdversaryInput["attack"]>) => setDraft((d) => ({ ...d, attack: { ...d.attack, ...patch } }));
  const setFeature = (i: number, patch: Partial<CustomFeature>) =>
    setDraft((d) => ({ ...d, features: d.features.map((f, j) => (j === i ? { ...f, ...patch } : f)) }));
  function moveFeature(i: number, by: -1 | 1) {
    setLinks((l) => l && swapFeatures(l, i, i + by));
    setOpenEffect((open) => (open === i ? i + by : open === i + by ? i : open));
    setDraft((d) => {
      const features = [...d.features];
      const [f] = features.splice(i, 1);
      features.splice(i + by, 0, f!);
      return { ...d, features };
    });
  }
  function removeFeature(i: number) {
    setLinks((l) => l && unlinkFeature(l, i));
    setOpenEffect((open) => (open === null || open === i ? null : open > i ? open - 1 : open));
    set("features", draft.features.filter((_, j) => j !== i));
  }

  /** Tier and type: a blank block still on its improvised numbers takes the new tier's (and type's) numbers. */
  function retier(patch: { tier?: CustomTier; type?: AdversaryType }) {
    setDraft((d) => {
      const next = { ...d, ...patch };
      if (next.type !== "Horde") delete next.hordePerHp;
      else if (next.hordePerHp === undefined) next.hordePerHp = 2;
      if (target.mode !== "new" || !target.blank || numbersOf(d) !== prefillOf(d)) return next;
      const b = blank(next.tier as CustomTier, next.type);
      return { ...next, difficulty: b.difficulty, thresholds: b.thresholds, hp: b.hp, stress: b.stress, attack: b.attack, hordePerHp: b.hordePerHp };
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    let checked: CustomAdversaryInput;
    try {
      checked = validateCustom(draft);
    } catch (e) {
      if (e instanceof RuleError) return setError(e.message);
      throw e;
    }
    // Unreadable effects are left as they are.
    const effects = links === null ? target.initial.effects : effectsTextOf(links, checked.features);
    const effectsChanged = holdsEffects && effects !== target.initial.effects;
    setError(null);
    if (effectsChanged && effects !== undefined) {
      setSaving(true);
      const problem = await effectsProblem(effects);
      setSaving(false);
      if (problem !== null) return setError(problem);
    }
    if (target.mode === "new") {
      const adversary: CustomAdversaryInput = { ...checked, effects };
      if (effects === undefined) delete adversary.effects;
      const done = await create.fire({ campaignId, adversary, ...(basedOn ? { basedOn } : {}), ...(homebrewOn && basedOn ? { mode } : {}) });
      if (!done) return;
      onSaved?.(done.customId);
      onClose();
      return;
    }
    // CL3: only the fields this edit changed; hordePerHp null clears it.
    const before = validateCustom(target.initial);
    const fields = changedFields(before, checked);
    if (fields.length === 0 && !effectsChanged) return onClose();
    const patch: FunctionArgs<typeof api.customAdversaries.update>["patch"] = {};
    for (const field of fields) (patch as Record<string, unknown>)[field] = checked[field] ?? null;
    if (effectsChanged) patch.effects = effects ?? null;
    setSaving(true);
    try {
      await update({ campaignId, customId: target.customId, patch, ...(target.version !== undefined ? { version: target.version } : {}) });
      onSaved?.(target.customId);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const improvised = IMPROVISED[(TIERS.includes(draft.tier as CustomTier) ? draft.tier : 1) as CustomTier];
  const shownError = error ?? create.error;

  return (
    <form className="adx-editor" noValidate onSubmit={(e) => void save(e)} aria-label="Custom adversary editor">
      <div className="adx-form">
        <Fieldset legend="Name and type">
          <TextField label="Name" value={draft.name} maxLength={80} onChange={(v) => set("name", v)} />
          <div className="adx-row">
            <label className="adx-field">
              <span className="adx-lbl">Tier</span>
              <select className="adx-in" value={draft.tier} onChange={(e) => retier({ tier: Number(e.target.value) as CustomTier })}>
                {TIERS.map((t) => (
                  <option key={t} value={t}>
                    Tier {t}
                  </option>
                ))}
              </select>
            </label>
            <label className="adx-field">
              <span className="adx-lbl">Type</span>
              <select className="adx-in" value={draft.type} onChange={(e) => retier({ type: e.target.value as AdversaryType })}>
                {ADVERSARY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            {draft.type === "Horde" ? (
              <NumberField label="Creatures per HP" value={draft.hordePerHp} min={1} max={30} onChange={(v) => set("hordePerHp", v ?? undefined)} />
            ) : null}
          </div>
          <label className="adx-field">
            <span className="adx-lbl">Description</span>
            <textarea className="adx-ta" rows={2} maxLength={2000} value={draft.description} onChange={(e) => set("description", e.target.value)} />
          </label>
          <label className="adx-field">
            <span className="adx-lbl">Motives &amp; Tactics</span>
            <input className="adx-in" type="text" maxLength={2000} value={draft.motives} onChange={(e) => set("motives", e.target.value)} />
          </label>
        </Fieldset>

        {target.mode === "new" && homebrewOn && basedOn ? (
          <Fieldset legend="In this campaign">
            <div className="adx-choice" role="group" aria-label={`This copy and ${original ?? "the original"}`}>
              <BrandButton variant="neutral" ink aria-pressed={mode === "beside"} onClick={() => setMode("beside")}>
                Sits beside {original ?? "the original"}
              </BrandButton>
              <BrandButton variant="neutral" ink aria-pressed={mode === "replace"} onClick={() => setMode("replace")}>
                Replaces {original ?? "the original"}
              </BrandButton>
            </div>
            <p className="adx-hint">A replacing copy is what the catalogue, encounters and summons use. Archive it to get the book’s version back.</p>
          </Fieldset>
        ) : null}

        <Fieldset legend="Statistics">
          <div className="adx-row">
            <NumberField label="Difficulty" value={draft.difficulty} min={1} max={40} onChange={(v) => set("difficulty", v ?? Number.NaN)} />
            <NumberField
              label="Major threshold"
              nullable
              value={draft.thresholds.major}
              min={1}
              max={200}
              onChange={(v) => set("thresholds", { ...draft.thresholds, major: v })}
            />
            <NumberField
              label="Severe threshold"
              nullable
              value={draft.thresholds.severe}
              min={1}
              max={200}
              onChange={(v) => set("thresholds", { ...draft.thresholds, severe: v })}
            />
            <NumberField label="HP" value={draft.hp} min={1} max={30} onChange={(v) => set("hp", v ?? Number.NaN)} />
            <NumberField label="Stress" value={draft.stress} min={0} max={20} onChange={(v) => set("stress", v ?? Number.NaN)} />
          </div>
          <p className="adx-hint">Leave a threshold blank for None. Improvised statistics for Tier {draft.tier} (Core Rulebook p. 208): attack +{improvised.modifier}, damage {improvised.damageRange}, Difficulty {improvised.difficulty}, thresholds {improvised.major}/{improvised.severe}.</p>
          <div>
            <BrandButton variant="neutral" ink onClick={() => setDraft((d) => withImprovisedStats(d, (TIERS.includes(d.tier as CustomTier) ? d.tier : 1) as CustomTier))}>
              Use Tier {draft.tier} improvised statistics
            </BrandButton>
          </div>
        </Fieldset>

        <Fieldset legend="Attack">
          <div className="adx-row">
            <NumberOrTextField label="Attack modifier" value={draft.attack.modifier} maxLength={8} placeholder="2 or +2d4" onChange={(v) => setAttack({ modifier: v })} />
            <TextField label="Attack name" value={draft.attack.name} maxLength={80} onChange={(v) => setAttack({ name: v })} />
            <label className="adx-field">
              <span className="adx-lbl">Range</span>
              <select className="adx-in" value={draft.attack.range} onChange={(e) => setAttack({ range: e.target.value })}>
                {RANGES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <TextField label="Damage" value={draft.attack.damage} maxLength={40} onChange={(v) => setAttack({ damage: v })} />
          </div>
        </Fieldset>

        <Fieldset legend="Experiences">
          {draft.experiences.map((exp, i) => (
            <div key={i} className="adx-exp">
              <TextField
                label={`Experience ${i + 1}`}
                value={exp.name}
                maxLength={60}
                onChange={(v) => set("experiences", draft.experiences.map((e, j) => (j === i ? { ...e, name: v } : e)))}
              />
              <NumberField
                label="Bonus"
                value={exp.value}
                min={-10}
                max={20}
                onChange={(v) => set("experiences", draft.experiences.map((e, j) => (j === i ? { ...e, value: v ?? Number.NaN } : e)))}
              />
              <BrandButton variant="danger" ink onClick={() => set("experiences", draft.experiences.filter((_, j) => j !== i))}>
                Remove
              </BrandButton>
            </div>
          ))}
          {draft.experiences.length < 6 ? (
            <div>
              <BrandButton variant="neutral" ink onClick={() => set("experiences", [...draft.experiences, { name: "", value: 2 }])}>
                + Add Experience
              </BrandButton>
            </div>
          ) : null}
        </Fieldset>

        <Fieldset legend="Features">
          {draft.features.map((feature, i) => (
            <div key={i} className="adx-item" role="group" aria-label={`Feature ${i + 1}`}>
              <div className="adx-row">
                <TextField label="Feature name" value={feature.name} maxLength={80} onChange={(v) => setFeature(i, { name: v })} />
                <label className="adx-field">
                  <span className="adx-lbl">Kind</span>
                  <select className="adx-in" value={feature.kind} onChange={(e) => setFeature(i, { kind: e.target.value as AdversaryFeatureKind })}>
                    {KINDS.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                </label>
                <NumberField label="Fear cost" nullable value={feature.fearCost} min={1} max={12} onChange={(v) => setFeature(i, { fearCost: v ?? undefined })} />
                <NumberOrTextField
                  label="Countdown"
                  value={feature.countdown}
                  maxLength={60}
                  placeholder="6 or a label"
                  onChange={(v) => setFeature(i, { countdown: v === "" ? undefined : v })}
                />
              </div>
              <label className="adx-field">
                <span className="adx-lbl">Feature text</span>
                <textarea className="adx-ta" rows={3} maxLength={2000} value={feature.text} onChange={(e) => setFeature(i, { text: e.target.value })} />
              </label>
              <div className="adx-item-tools">
                <BrandButton variant="neutral" ink icon disabled={i === 0} onClick={() => moveFeature(i, -1)} aria-label={`Move ${feature.name || "feature"} up`}>
                  ↑
                </BrandButton>
                <BrandButton
                  variant="neutral"
                  ink
                  icon
                  disabled={i === draft.features.length - 1}
                  onClick={() => moveFeature(i, 1)}
                  aria-label={`Move ${feature.name || "feature"} down`}
                >
                  ↓
                </BrandButton>
                <BrandButton variant="danger" ink onClick={() => removeFeature(i)}>
                  Remove feature
                </BrandButton>
              </div>
              {holdsEffects && links !== null ? (
                <EffectsField
                  feature={feature.name}
                  entry={links.find((l) => l.feature === i)?.entry}
                  book={basedOn === undefined ? undefined : bookEffect(basedOn, feature.name)}
                  open={openEffect === i}
                  onOpen={(open) => setOpenEffect(open ? i : null)}
                  onChange={(value) => setEffect(i, value)}
                  forms={forms}
                />
              ) : null}
            </div>
          ))}
          {draft.features.length < 20 ? (
            <div>
              <BrandButton variant="neutral" ink onClick={() => set("features", [...draft.features, { name: "", kind: "passive", text: "" }])}>
                + Add feature
              </BrandButton>
            </div>
          ) : null}
        </Fieldset>

        {holdsEffects && links === null ? <p className="adx-hint">The stored effects cannot be read, so none of them runs. Saving here leaves them as they are.</p> : null}
        {holdsEffects && orphans.length > 0 ? (
          <Fieldset legend="Effects without a feature">
            <p className="adx-hint">These name a feature this adversary no longer has, so they never run. Give one to the feature it belongs to, or remove it.</p>
            {orphans.map((orphan) => (
              <Orphan
                key={String(orphan.entry.feature)}
                name={String(orphan.entry.feature)}
                features={draft.features.flatMap((f, i) => (links?.some((l) => l.feature === i) ? [] : [{ index: i, name: f.name || `Feature ${i + 1}` }]))}
                onGive={(i) => setLinks((l) => l && l.map((x) => (x === orphan ? { ...x, feature: i } : x)))}
                onRemove={() => setLinks((l) => l && l.filter((x) => x !== orphan))}
              />
            ))}
          </Fieldset>
        ) : null}

        {shownError ? (
          <p role="alert" className="adx-error">
            {shownError}
          </p>
        ) : null}
        <div className="adx-actions">
          <BrandButton variant="cancel" ink onClick={onClose}>
            Cancel
          </BrandButton>
          <BrandButton type="submit" variant="confirm" ink disabled={create.pending || saving}>
            Save adversary
          </BrandButton>
        </div>
      </div>
      <div className="adx-preview">
        <p className="adx-preview-lbl">Preview</p>
        <StatBlock adversary={{ ...draft, tier: draft.tier as CustomTier, homebrew: homebrewOn && (target.mode === "new" || target.version !== undefined), name: draft.name.trim() || "Unnamed adversary" }} />
      </div>
    </form>
  );
}
