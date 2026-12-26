import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";

import {
  bookEffect,
  changedFields,
  RANGES,
  readAttackModifier,
  readCountdown,
  swapFeatures,
  unlinkFeature,
  validateCustom,
  withImprovisedStats,
  type CustomAdversaryInput,
  type CustomFeature,
  type CustomTier,
  type FeatureEffectEntry,
} from "../../../../../src/lib/adversaries/custom";
import { errorMessage } from "../../../../../src/lib/convex-errors";
import { RuleError } from "../../../../../src/lib/errors/app-error";
import type { HomebrewMode } from "../../../../../src/lib/homebrew/types";
import { ADVERSARY_TYPES, type AdversaryFeatureKind } from "../../../../../src/lib/srd/types";
import { api, type Id } from "../../convex";
import { useWritesEnabled } from "../../shell/offline";
import { Button } from "../../ui/button";
import { useWriter } from "../homebrew/draft";
import { AdversaryEffect } from "../homebrew/effect-editor";
import { useUnsaved } from "../homebrew/leave";
import { WriteNotice } from "../homebrew/notices";
import { ChoiceRow } from "../settings/controls";

import { effectsOf, inputFrom, useBlockDraft, type BlockDraft } from "./block-draft";
import { Chip, ErrorLine } from "./controls";
import { LockedContext, NumberField, NumberOrTextField, TextField, useLocked } from "./editor-fields";
import { effectsProblem, OrphanEffects, withEffect } from "./feature-effects";
import { originalName } from "./homebrew-controls";
import { newKey } from "./intent";
import { SavedMeanwhile } from "./saved-meanwhile";
import { advStyles } from "./styles";
import { inputOf, type CustomAdversary, type NewBlock } from "./types";

type CustomPatch = FunctionArgs<typeof api.customAdversaries.update>["patch"];

const FEATURE_KINDS: readonly AdversaryFeatureKind[] = ["passive", "action", "reaction"];
const TIERS: readonly CustomTier[] = [1, 2, 3, 4];

/** The block as the server checks it, so that only real changes are sent; as it is when an older row no longer passes. */
function tidied(source: CustomAdversaryInput): CustomAdversaryInput {
  try {
    return validateCustom(source);
  } catch {
    return source;
  }
}

/**
 * Edits a stat block (D8 A5): `custom`, one of the campaign's, or `block`, a copy or a blank one that exists once it is
 * saved. Save sends only the edited fields, on the version shown now; what another GM saves meanwhile shows in the fields
 * that are not being edited, and nothing typed is lost to a refusal (`useBlockDraft`, `SavedMeanwhile`).
 *
 * Plan homebrew PH3, as on the website: each feature's effect is edited under it and saved with the block. It is linked by
 * position, so a rename or a move keeps it and a removed feature takes it along. A new copy says whether it replaces its
 * original. Unsaved changes are reported to the `LeaveGuard` around the editor.
 */
export function CustomEditor({
  campaignId,
  homebrewEnabled,
  readOnly = false,
  onDone,
  ...target
}: {
  campaignId: Id<"campaigns">;
  /** Whether homebrew is on, from a screen that already knows it (the Homebrew library, the Adversaries page); else the editor asks. */
  homebrewEnabled?: boolean;
  readOnly?: boolean;
  /** Closes the editor; `saved` is the block's id after a save. */
  onDone: (saved?: Id<"customAdversaries">) => void;
} & ({ custom: CustomAdversary; block?: undefined } | { custom?: undefined; block: NewBlock })) {
  const { custom, block } = target;
  const writes = useWritesEnabled();
  const writer = useWriter();
  const create = useMutation(api.customAdversaries.create);
  const update = useMutation(api.customAdversaries.update);
  const source = useMemo<CustomAdversaryInput>(() => (custom === undefined ? block.initial : { ...inputOf(custom), effects: custom.effects }), [custom, block]);
  const draft = useBlockDraft(source);
  const { values } = draft;
  const { list: features, links } = values.features;

  // A block made before homebrew holds no effects. The server refuses `effects` and a mode while the campaign's homebrew
  // is switched off, so Save waits for the answer.
  const homebrew = custom === undefined || custom.mode !== undefined;
  const library = useQuery(api.homebrew.library, homebrew && homebrewEnabled === undefined ? { campaignId } : "skip");
  const homebrewOn = homebrewEnabled ?? library?.enabled;
  const holdsEffects = homebrew && homebrewOn === true;
  const basedOn = custom === undefined ? block.basedOn : custom.basedOn;

  const [mode, setMode] = useState<HomebrewMode>("beside");
  const [problem, setProblem] = useState<string | null>(null);
  // The edits Cancel was first tapped on: anything typed since asks again.
  const [cancelled, setCancelled] = useState<object | null>(null);
  const typed = draft.changed.length > 0 || mode !== "beside";
  const dropping = typed && cancelled === draft.edits;
  const locked = readOnly || writer.pending;
  useUnsaved("adversary", typed);

  /** The effects text to send: undefined for none, or when it is not this block's to change. */
  function effectsToSend(checked: CustomAdversaryInput): { changed: boolean; text: string | undefined } {
    const text = effectsOf({ list: checked.features, links });
    if (text === null) return { changed: false, text: undefined };
    return { changed: holdsEffects && text !== effectsOf(draft.saved.features), text };
  }

  async function save() {
    setProblem(null);
    let checked: CustomAdversaryInput;
    try {
      checked = validateCustom(inputFrom(values));
    } catch (caught) {
      setProblem(caught instanceof RuleError ? caught.message : errorMessage(caught));
      return;
    }
    const effects = effectsToSend(checked);
    const wrong = effects.changed && effects.text !== undefined ? effectsProblem(effects.text) : null;
    if (wrong !== null) {
      setProblem(wrong);
      return;
    }

    if (custom === undefined) {
      const { resistance } = block.initial;
      const adversary = { ...checked, ...(resistance === undefined ? {} : { resistance }), ...(effects.text === undefined ? {} : { effects: effects.text }) };
      const original = basedOn === undefined ? {} : { basedOn, ...(homebrewOn === true ? { mode } : {}) };
      const made = await writer.run(() => create({ campaignId, adversary, ...original, idempotencyKey: newKey() }));
      if (made !== undefined) onDone(made.customId);
      return;
    }

    // CL3: only the fields this edit changed; null clears `hordePerHp`.
    const patch: CustomPatch = {};
    for (const field of changedFields(tidied(inputFrom(draft.saved)), checked)) if (draft.changed.includes(field)) Object.assign(patch, { [field]: checked[field] ?? null });
    if (effects.changed) patch.effects = effects.text ?? null;
    if (Object.keys(patch).length === 0) {
      onDone();
      return;
    }
    const version = custom.mode === undefined ? {} : { version: custom.version ?? 1 };
    const done = await writer.run(() => update({ campaignId, customId: custom._id, patch, ...version }));
    if (done !== undefined) onDone(custom._id);
  }

  function cancel() {
    if (typed && !dropping) setCancelled(draft.edits);
    else onDone();
  }

  const title = custom !== undefined ? `Edit ${custom.name}` : basedOn === undefined ? "New custom adversary" : `Copy of ${originalName(basedOn)}`;
  return (
    <LockedContext.Provider value={locked}>
      <View accessibilityLabel={title} style={advStyles.card}>
        <Text accessibilityRole="header" style={advStyles.h2}>
          {title}
        </Text>
        {custom === undefined && basedOn !== undefined && homebrewOn === true ? (
          <ChoiceRow
            choices={[
              { value: "beside", label: `Sits beside ${originalName(basedOn)}` },
              { value: "replace", label: `Replaces ${originalName(basedOn)}` },
            ]}
            disabled={locked}
            hint="A replacing copy is what the catalogue, encounters and summons use. Archive it to get the book’s version back."
            label="In this campaign"
            onChange={setMode}
            value={mode}
          />
        ) : null}
        <PrintedFields draft={draft} />

        <Text style={advStyles.label}>Features</Text>
        {holdsEffects && links === null ? (
          <Text style={advStyles.error}>The stored effects cannot be read, so none of them runs. Saving here leaves them as they are.</Text>
        ) : null}
        {features.map((feature, i) => (
          <FeatureFields draft={draft} feature={feature} index={i} key={i}>
            {holdsEffects && links !== null ? (
              <AdversaryEffect
                // Every entry of a block names the same adversary; the engine reads the block's own id instead.
                adversaryId={String(links[0]?.entry.adversaryId ?? basedOn ?? "homebrew")}
                book={basedOn === undefined ? undefined : bookEffect(basedOn, feature.name)}
                entry={links.find((link) => link.feature === i)?.entry}
                feature={feature.name}
                onChange={(entry: FeatureEffectEntry | null) =>
                  draft.edit("features", (current) => ({ ...current, links: current.links && withEffect(current.links, i, entry) }))
                }
                readOnly={locked}
              />
            ) : null}
          </FeatureFields>
        ))}
        <Button
          disabled={locked}
          onPress={() => draft.edit("features", (current) => ({ ...current, list: [...current.list, { name: "New feature", kind: "action", text: "" }] }))}
          variant="outline"
        >
          + Add feature
        </Button>
        {holdsEffects && links !== null ? (
          <OrphanEffects features={features} links={links} onChange={(next) => draft.edit("features", (current) => ({ ...current, links: next }))} />
        ) : null}

        {custom === undefined ? null : <SavedMeanwhile block={custom} draft={draft} />}
        <ErrorLine message={problem} />
        <WriteNotice typed={typed} writer={writer} />
        <View style={advStyles.row}>
          <Button disabled={writer.pending} onPress={cancel} variant={dropping ? "danger" : "outline"}>
            {dropping ? "Tap again to drop your changes" : readOnly ? "Close" : "Cancel"}
          </Button>
          {readOnly ? null : (
            <Button disabled={!writes || writer.pending || draft.conflicts.length > 0 || (homebrew && homebrewOn === undefined)} onPress={() => void save()} variant="solid">
              {writer.pending ? "Saving…" : "Save"}
            </Button>
          )}
        </View>
      </View>
    </LockedContext.Provider>
  );
}

/** Everything a stat block prints above its features. */
function PrintedFields({ draft }: { draft: BlockDraft }) {
  const locked = useLocked();
  const { values, edit } = draft;

  function improvise() {
    const tier = TIERS.find((t) => t === values.tier) ?? 1;
    const next = withImprovisedStats(inputFrom(values), tier);
    edit("tier", () => next.tier);
    edit("difficulty", () => next.difficulty);
    edit("thresholds", () => next.thresholds);
    edit("attack", () => next.attack);
  }

  return (
    <>
      <TextField label="Name" onChange={(name) => edit("name", () => name)} value={values.name} />
      <Text style={advStyles.label}>Tier</Text>
      <View style={advStyles.row}>
        {TIERS.map((tier) => (
          <Chip disabled={locked} key={tier} label={`Tier ${tier}`} on={values.tier === tier} onPress={() => edit("tier", () => tier)} />
        ))}
      </View>
      <Button accessibilityLabel="Use improvised stats for this tier" disabled={locked} onPress={improvise} variant="outline">
        Use improvised stats
      </Button>
      <Text style={advStyles.label}>Type</Text>
      <View style={advStyles.row}>
        {ADVERSARY_TYPES.map((type) => (
          <Chip disabled={locked} key={type} label={type} on={values.type === type} onPress={() => edit("type", () => type)} />
        ))}
      </View>
      {values.type === "Horde" ? (
        <NumberField label="Creatures per HP" onChange={(n) => edit("hordePerHp", () => n ?? undefined)} optional value={values.hordePerHp ?? null} />
      ) : null}
      <View style={advStyles.row}>
        <NumberField label="Difficulty" onChange={(n) => edit("difficulty", () => n ?? Number.NaN)} value={values.difficulty} />
        <NumberField label="HP" onChange={(n) => edit("hp", () => n ?? Number.NaN)} value={values.hp} />
        <NumberField label="Stress" onChange={(n) => edit("stress", () => n ?? Number.NaN)} value={values.stress} />
      </View>
      <View style={advStyles.row}>
        <NumberField label="Major threshold" onChange={(major) => edit("thresholds", (current) => ({ ...current, major }))} optional value={values.thresholds.major} />
        <NumberField label="Severe threshold" onChange={(severe) => edit("thresholds", (current) => ({ ...current, severe }))} optional value={values.thresholds.severe} />
      </View>
      <TextField label="Attack name" onChange={(name) => edit("attack", (current) => ({ ...current, name }))} value={values.attack.name} />
      <View style={advStyles.row}>
        <NumberOrTextField
          empty={0}
          label="Attack modifier"
          onChange={(modifier) => edit("attack", (current) => ({ ...current, modifier }))}
          parse={readAttackModifier}
          value={values.attack.modifier}
        />
        <View style={advStyles.grow}>
          <TextField label="Damage" onChange={(damage) => edit("attack", (current) => ({ ...current, damage }))} value={values.attack.damage} />
        </View>
      </View>
      <Text style={advStyles.label}>Range</Text>
      <View style={advStyles.row}>
        {RANGES.map((range) => (
          <Chip disabled={locked} key={range} label={range} on={values.attack.range === range} onPress={() => edit("attack", (current) => ({ ...current, range }))} />
        ))}
      </View>
      <TextField label="Description" multiline onChange={(description) => edit("description", () => description)} value={values.description} />
      <TextField label="Motives & Tactics" multiline onChange={(motives) => edit("motives", () => motives)} value={values.motives} />
    </>
  );
}

/** One feature: its printed fields, its effect (`children`), and its place in the list. */
function FeatureFields({ draft, feature, index, children }: { draft: BlockDraft; feature: CustomFeature; index: number; children: ReactNode }) {
  const locked = useLocked();
  const n = index + 1;

  function set(next: Partial<CustomFeature>) {
    draft.edit("features", (current) => ({ ...current, list: current.list.map((f, i) => (i === index ? { ...f, ...next } : f)) }));
  }

  function move(by: -1 | 1) {
    draft.edit("features", ({ list, links }) => {
      const moved = [...list];
      moved.splice(index + by, 0, ...moved.splice(index, 1));
      return { list: moved, links: links && swapFeatures(links, index, index + by) };
    });
  }

  function remove() {
    draft.edit("features", ({ list, links }) => ({ list: list.filter((_, i) => i !== index), links: links && unlinkFeature(links, index) }));
  }

  return (
    <View style={advStyles.paper}>
      <TextField label={`Feature ${n} name`} onChange={(name) => set({ name })} value={feature.name} />
      <View style={advStyles.row}>
        {FEATURE_KINDS.map((kind) => (
          <Chip accessibilityLabel={`Feature ${n}: ${kind}`} disabled={locked} key={kind} label={kind} on={feature.kind === kind} onPress={() => set({ kind })} />
        ))}
      </View>
      <TextField label={`Feature ${n} text`} multiline onChange={(text) => set({ text })} value={feature.text} />
      <NumberOrTextField
        empty={null}
        label={`Feature ${n} countdown`}
        onChange={(countdown) => set({ countdown: countdown ?? undefined })}
        parse={readCountdown}
        value={feature.countdown ?? null}
      />
      {children}
      <View style={advStyles.row}>
        <Button accessibilityLabel={`Move feature ${n} up`} disabled={locked || index === 0} onPress={() => move(-1)} variant="outline">
          ↑
        </Button>
        <Button accessibilityLabel={`Move feature ${n} down`} disabled={locked || index === draft.values.features.list.length - 1} onPress={() => move(1)} variant="outline">
          ↓
        </Button>
        <Button accessibilityLabel={`Remove feature ${n}`} disabled={locked} onPress={remove} variant="danger">
          Remove feature
        </Button>
      </View>
    </View>
  );
}
