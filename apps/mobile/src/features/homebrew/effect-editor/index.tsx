import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";

import type { FeatureEffectEntry } from "../../../../../../src/lib/adversaries/custom";
import { hasOwnSteps } from "../../../../../../src/lib/domain/class-features/built-in-off";
import { parseFeatureId } from "../../../../../../src/lib/domain/feature-effects/ids";
import { checkDraft } from "../../../../../../src/lib/homebrew/editor/check";
import { rootNode } from "../../../../../../src/lib/homebrew/editor/form";
import { newEffect, STARTERS, type FeatureHead, type StarterId } from "../../../../../../src/lib/homebrew/editor/starters";
import { applyEdit, effectText, getAt, type Draft, type EditOp } from "../../../../../../src/lib/homebrew/editor/state";
import { summarizeUse } from "../../../../../../src/lib/homebrew/editor/summary";
import type { Path } from "../../../../../../src/lib/homebrew/effect-schema/issues";
import type { EffectKind } from "../../../../../../src/lib/homebrew/effect-schema/types";
import { HOMEBREW_FEATURE_OWNER, HOMEBREW_ID_PREFIX } from "../../../../../../src/lib/homebrew/ids";
import { useWritesEnabled } from "../../../shell/offline";
import { Button } from "../../../ui/button";
import { ChoiceRow } from "../../settings/controls";
import { useUnsaved } from "../leave";
import { WriteNotice } from "../notices";
import { styles } from "../styles";

import { useEffectDraft } from "./draft";
import { EffectForms, type Editing } from "./forms";
import { Issues } from "./issues";
import { itemTitle } from "./parts";

/**
 * What an entry's editor hands the effect editor. An item's effects are one `feature` entry, as on the website. An
 * adversary's features use `AdversaryEffect` instead: their effects are saved with the block.
 */
export type EffectsPanelProps = {
  kind: "card" | "feature";
  /** The saved effect JSON text, or undefined for an entry without effects. */
  text: string | undefined;
  /** The id a new effect names: the original's, or the entry's own. */
  effectId: string;
  /** The feature's name when it copies one of the 13 that run on built-in code (HB17). */
  builtIn?: string;
  /** The copy takes its original's place now (not beside, not archived). */
  replacing: boolean;
  readOnly: boolean;
  /** Another write of the entry is running. */
  busy: boolean;
  /** Writes the effects on the entry's live version; false when it was refused (the editor shows why, the draft stays). */
  onSave: (text: string) => Promise<boolean>;
};

/** Set by the resolver when an effect is read, so never shown. */
const HIDDEN: Record<EffectKind, readonly string[]> = {
  adversary: ["adversaryId", "feature"],
  card: ["cardId"],
  feature: ["featureId", "source", "owner", "card"],
};

const NO_STARTER = "none";
const STARTS: readonly { value: StarterId | typeof NO_STARTER; label: string }[] = [
  { value: NO_STARTER, label: "Nothing yet" },
  ...STARTERS.map(({ id, label }) => ({ value: id, label })),
];

const REFUSED = "The effects were not saved. The reason is above, under the printed fields.";

/** What a new effect names. The resolver sets it again on read; an item's effect is its one feature. */
function headOf(kind: "card" | "feature", id: string): { cardId: string } | FeatureHead {
  if (kind === "card") return { cardId: id };
  if (id.startsWith(HOMEBREW_ID_PREFIX)) return { featureId: `item:${id}:feature`, source: "class", owner: id };
  const parts = parseFeatureId(id);
  return { featureId: id, source: parts?.source ?? "class", owner: parts?.owner ?? HOMEBREW_FEATURE_OWNER };
}

const usesOf = (entry: unknown): readonly unknown[] => {
  const uses = getAt(entry, ["uses"]);
  return Array.isArray(uses) ? uses : [];
};

/** The draft with its check, which follows the typing instead of holding it up; `checked` once it is this draft's. */
function useEditing(kind: EffectKind, draft: Draft | null, base: Path): { editing: Editing; checked: boolean } | null {
  const latest = useDeferredValue(draft);
  const check = useMemo(() => (latest === null ? null : checkDraft(kind, latest)), [kind, latest]);
  if (draft === null) return null;
  // The first draft of an entry that had none: nothing older to show, so it is checked at once.
  const known = check ?? checkDraft(kind, draft);
  return { editing: { kind, root: rootNode(kind), base, hide: HIDDEN[kind], draft, check: known }, checked: latest === draft };
}

/** Each use in words, or that there are none. */
function UseList({ entry }: { entry: unknown }) {
  const uses = usesOf(entry);
  if (uses.length === 0) return <Text style={styles.body}>The effect has no uses yet.</Text>;
  return uses.map((use, i) => (
    <View accessible key={i}>
      <Text style={styles.rowName}>{itemTitle("uses", use, i)}</Text>
      <Text style={styles.body}>{summarizeUse(use)}</Text>
    </View>
  ));
}

const ROOT: Path = [];

/** An entry's effects: what they do in words, the forms on screens of their own, and one Save for the whole effect. */
export function EffectsPanel({ kind, text, effectId, builtIn, replacing, readOnly, busy, onSave }: EffectsPanelProps) {
  const writes = useWritesEnabled();
  const draft = useEffectDraft(text);
  const { value, edited, conflict } = draft;
  const [start, setStart] = useState<StarterId | typeof NO_STARTER>(NO_STARTER);
  const [openAt, setOpenAt] = useState<Path | null>(null);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState(false);
  const current = useEditing(kind, value, ROOT);
  useUnsaved("effects", edited);

  async function save() {
    if (value === null) return;
    const sent = effectText(value);
    setSending(true);
    setRefused(false);
    const saved = await onSave(sent);
    setSending(false);
    setRefused(!saved);
    if (saved) draft.wasSaved(sent);
  }

  function discard() {
    draft.drop();
    setRefused(false);
  }

  let body: ReactNode;
  if (draft.unreadable !== null && !edited) {
    body = <Text style={styles.error}>{draft.unreadable} It is kept as it is and runs nothing. Restore an earlier version of this entry to edit its effects.</Text>;
  } else if (current === null) {
    body = (
      <>
        <Text style={styles.body}>{kind === "card" ? "No effects: the card shows its text and is used out of combat." : "No effects: it shows its text and runs nothing."}</Text>
        {readOnly ? null : (
          <>
            <ChoiceRow choices={STARTS} hint={STARTERS.find(({ id }) => id === start)?.help ?? "An effect without uses."} label="Start from" onChange={setStart} value={start} />
            <Button
              onPress={() => {
                draft.begin(newEffect(headOf(kind, effectId), start === NO_STARTER ? undefined : start));
                setOpenAt(ROOT);
              }}
              variant="outline"
            >
              Add effects
            </Button>
          </>
        )}
      </>
    );
  } else {
    const { editing, checked } = current;
    body = (
      <>
        <UseList entry={value} />
        <Upgrades entry={value} />
        <Button onPress={() => setOpenAt(ROOT)} variant="outline">
          {readOnly ? "Look at the effects" : "Edit effects"}
        </Button>
        <Issues base={ROOT} check={editing.check} draft={editing.draft} onOpen={setOpenAt} />
        {conflict ? (
          <View accessibilityLiveRegion="polite" style={styles.notice}>
            <Text style={styles.noticeText}>The effects changed while you were editing them. Saved now:</Text>
            {draft.savedDraft === null ? <Text style={styles.body}>{draft.unreadable ?? "No effects."}</Text> : <UseList entry={draft.savedDraft} />}
            <Text style={styles.noticeText}>Choose which ones to keep, then save.</Text>
            <Button onPress={draft.keep} variant="outline">
              Keep my effects
            </Button>
            <Button onPress={discard} variant="outline">
              Use the saved effects
            </Button>
          </View>
        ) : null}
        {edited && !sending && !refused ? <Text style={styles.noticeText}>Changed, not saved yet.</Text> : null}
        <WriteNotice typed={edited} writer={{ error: refused && edited ? REFUSED : null, pending: sending }} />
        {readOnly ? null : (
          <View style={styles.wrap}>
            <Button disabled={!edited || conflict || busy || !writes || !checked || !editing.check.ok} onPress={() => void save()}>
              {sending ? "Saving…" : "Save effects"}
            </Button>
            {edited ? (
              <Button accessibilityLabel="Discard changes to the effects" disabled={busy} onPress={discard} variant="outline">
                Discard changes
              </Button>
            ) : null}
          </View>
        )}
      </>
    );
  }

  return (
    <View style={styles.card} testID="homebrew-effects">
      <Text accessibilityRole="header" style={styles.h2}>
        Effects
      </Text>
      {builtIn === undefined ? null : <BuiltIn edited={edited} featureId={effectId} name={builtIn} replacing={replacing} text={text} value={value} />}
      {body}
      {openAt === null || current === null ? null : (
        <EffectForms
          at={openAt}
          editing={current.editing}
          onClose={() => setOpenAt(null)}
          onEdit={draft.edit}
          readOnly={readOnly}
          title="Effects"
          unsaved={edited ? "Not saved yet. Press Done, then Save effects." : null}
        />
      )}
    </View>
  );
}

/** How many later cards and levels change this effect; each is edited in the forms. */
function Upgrades({ entry }: { entry: unknown }) {
  const upgrades = getAt(entry, ["upgrades"]);
  if (!Array.isArray(upgrades) || upgrades.length === 0) return null;
  return (
    <Text style={styles.muted}>
      {upgrades.length === 1 ? "1 upgrade from a later card or level changes it." : `${upgrades.length} upgrades from later cards and levels change it.`}
    </Text>
  );
}

/** Whether a built-in feature's own code runs for this copy (Q4 a), now and once the changes are saved. */
function BuiltIn({ name, featureId, replacing, text, value, edited }: { name: string; featureId: string; replacing: boolean; text: string | undefined; value: Draft | null; edited: boolean }) {
  if (!replacing) return <Text style={styles.noticeText}>{name} runs on built-in code for the original. For this copy, only its own steps run.</Text>;
  const off = hasOwnSteps(featureId, text);
  const willBeOff = edited ? hasOwnSteps(featureId, value as Record<string, unknown> | null) : off;
  return (
    <Text style={styles.noticeText}>
      {off ? `These steps run instead of ${name}’s built-in code in this campaign.` : `${name} runs on built-in code. A new name or text keeps that; steps of its own switch it off in this campaign.`}
      {off === willBeOff ? "" : willBeOff ? " Saving these effects switches it off." : " Saving these effects switches it on again."}
    </Text>
  );
}

const ENTRY: Path = [0];

/**
 * The effect of one feature of an adversary (tracer PH3 mounts it under each feature): what it does in words, the forms
 * with the adversary vocabulary, adding one (empty or the book's) and removing it. The block's editor holds the entry and
 * saves it with the block (`linkEffects` / `effectsTextOf`), so there is no Save here, and the entry it passes is given
 * back as it was until something is edited. Its `LeaveGuard` asks before unsaved changes are left.
 */
export function AdversaryEffect({
  feature,
  adversaryId,
  entry,
  book,
  readOnly = false,
  onChange,
}: {
  /** The feature's name as typed now. */
  feature: string;
  /** What a new entry names: the id the block's other entries name, else its original's, else "homebrew". */
  adversaryId: string;
  /** The feature's effect, or undefined when it has none. */
  entry: FeatureEffectEntry | undefined;
  /** The original's effect for a feature of this name (`bookEffect`), when the block is a copy and has one. */
  book?: FeatureEffectEntry;
  readOnly?: boolean;
  /** The feature's new effect, or null when it is removed. */
  onChange: (entry: FeatureEffectEntry | null) => void;
}) {
  const [openAt, setOpenAt] = useState<Path | null>(null);
  // The vocabulary's root is the block's list of effects; the forms edit its one item.
  const draft = useMemo<Draft | null>(() => (entry === undefined ? null : [entry]), [entry]);
  const current = useEditing("adversary", draft, ENTRY);
  const name = feature.trim() || "this feature";

  function edit(op: EditOp) {
    const next = getAt(applyEdit(draft, op), ENTRY);
    onChange(next as FeatureEffectEntry);
  }

  if (current === null) {
    return (
      <View style={styles.section}>
        <Text style={styles.muted}>No effect: in a fight the GM resolves the text by hand.</Text>
        {readOnly ? null : (
          <View style={styles.wrap}>
            <Button
              accessibilityLabel={`Add an effect to ${name}`}
              onPress={() => {
                onChange({ adversaryId, feature, uses: [] });
                setOpenAt(ENTRY);
              }}
              variant="outline"
            >
              Add an effect
            </Button>
            {book === undefined ? null : (
              <Button accessibilityLabel={`Use the book’s effect for ${name}`} onPress={() => onChange({ ...book, adversaryId })} variant="outline">
                Use the book’s effect
              </Button>
            )}
          </View>
        )}
      </View>
    );
  }
  return (
    <View style={styles.section}>
      <UseList entry={entry} />
      <Issues base={ENTRY} check={current.editing.check} draft={current.editing.draft} onOpen={setOpenAt} />
      <View style={styles.wrap}>
        <Button accessibilityLabel={`${readOnly ? "Look at" : "Edit"} the effect of ${name}`} onPress={() => setOpenAt(ENTRY)} variant="outline">
          {readOnly ? "Look at the effect" : "Edit effect"}
        </Button>
        {readOnly ? null : (
          <Button
            accessibilityLabel={`Remove the effect of ${name}`}
            onPress={() => {
              setOpenAt(null);
              onChange(null);
            }}
            variant="danger"
          >
            Remove effect
          </Button>
        )}
      </View>
      {openAt === null ? null : (
        <EffectForms at={openAt} editing={current.editing} onClose={() => setOpenAt(null)} onEdit={edit} readOnly={readOnly} title={`Effect of ${name}`} unsaved={null} />
      )}
    </View>
  );
}
