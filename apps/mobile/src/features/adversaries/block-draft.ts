import { useMemo, useState } from "react";

import {
  CUSTOM_FIELDS,
  effectsTextOf,
  linkEffects,
  type CustomAdversaryInput,
  type CustomFeature,
  type CustomField,
  type LinkedEffect,
} from "../../../../../src/lib/adversaries/custom";

/** The features with their effects, which are linked by position; `links` is null when the stored effects do not read. */
export type FeatureList = { list: readonly CustomFeature[]; links: readonly LinkedEffect[] | null };

/** A block's editable fields. Features and effects are one field: a rename, a move or a removal changes both. */
export type BlockValues = Omit<CustomAdversaryInput, "features" | "resistance" | "effects"> & { features: FeatureList };

/** One edited field: what it is now, and the saved value it was edited over (as text). */
type Edit<K extends CustomField> = { value: BlockValues[K]; from: string };
type Edits = { readonly [K in CustomField]?: Edit<K> };

function valuesOf(source: CustomAdversaryInput): BlockValues {
  const { features, effects, resistance: _resistance, ...rest } = source;
  return { ...rest, features: { list: features, links: linkEffects(features, effects) } };
}

/** The effects text the features have now; undefined for none, null when the stored text does not read. */
export function effectsOf({ list, links }: FeatureList): string | undefined | null {
  return links === null ? null : effectsTextOf(links, list);
}

// NaN stands for text that is no number: it differs from every number and from "None".
const asText = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) => (typeof v === "number" && Number.isNaN(v) ? "NaN" : v)) ?? "";

function textOf(key: CustomField, values: BlockValues): string {
  return key === "features" ? asText([values.features.list, effectsOf(values.features) ?? null]) : asText(values[key]);
}

/** The fields as `validateCustom` takes them (without effects and resistance). */
export function inputFrom(values: BlockValues): CustomAdversaryInput {
  return { ...values, features: [...values.features.list] };
}

/**
 * A stat block being edited, as overrides over the live one (rule 13; ../homebrew/draft.ts does the same for the other
 * entries): what another GM saves shows at once in every field that is not being edited, so a save after
 * HOMEBREW_CHANGED goes out on the new version. A field both changed is a conflict: what was typed stays, and the GM
 * chooses which of the two to keep. `source` must keep its identity while the block does not change.
 */
export function useBlockDraft(source: CustomAdversaryInput) {
  const saved = useMemo(() => valuesOf(source), [source]);
  const [opened] = useState(saved);
  const [edits, setEdits] = useState<Edits>({});

  const values: BlockValues = { ...saved };
  for (const key of CUSTOM_FIELDS) put(values, edits, key);
  const savedText = (key: CustomField) => textOf(key, saved);
  const changed = CUSTOM_FIELDS.filter((key) => edits[key] !== undefined && textOf(key, values) !== savedText(key));

  function drop(key: CustomField) {
    setEdits((current) => ({ ...current, [key]: undefined }));
  }

  return {
    saved,
    values,
    /** A new object with every edit. */
    edits,
    changed,
    conflicts: changed.filter((key) => edits[key]?.from !== savedText(key)),
    /** The fields someone saved differently since the editor opened. */
    moved: CUSTOM_FIELDS.filter((key) => textOf(key, opened) !== savedText(key)),
    edit<K extends CustomField>(key: K, change: (value: BlockValues[K]) => BlockValues[K]) {
      setEdits((current) => {
        const now: BlockValues = { ...saved };
        put(now, current, key);
        // Edited back to what is saved is not edited: the next change starts from the saved value.
        const held = textOf(key, now) === savedText(key) ? undefined : current[key];
        return { ...current, [key]: { value: change(now[key]), from: held?.from ?? savedText(key) } };
      });
    },
    /** Goes back to the saved value. */
    drop,
    /** Keeps the edited value over the one saved now. */
    keep(key: CustomField) {
      setEdits((current) => ({ ...current, [key]: current[key] && { ...current[key], from: savedText(key) } }));
    },
  };
}

export type BlockDraft = ReturnType<typeof useBlockDraft>;

function put<K extends CustomField>(values: BlockValues, edits: Edits, key: K) {
  const edit: Edit<K> | undefined = edits[key];
  if (edit !== undefined) values[key] = edit.value;
}
