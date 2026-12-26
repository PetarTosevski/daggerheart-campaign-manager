import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";

import { tierForLevel } from "../../../../../../../src/lib/domain/characters";
import type { MulticlassSpellcastMode } from "../../../../../../../src/lib/domain/characters/spellcast";
import { unlockLevel } from "../../../../../../../src/lib/domain/level-up";
import { NO_HOMEBREW, type HomebrewOverlay } from "../../../../../../../src/lib/homebrew/overlay";
import { resolveCard } from "../../../../../../../src/lib/homebrew/resolve/card";
import { experiencesNeeded, importCardsAllowed } from "../../../../../../../src/lib/import/advancements";
import type { ImportDraft, Unmatched } from "../../../../../../../src/lib/import/draft";
import { importArmor, importCards, importLabel, importWeapons, sameNameNote } from "../../../../../../../src/lib/import/homebrew";
import { importProblem } from "../../../../../../../src/lib/import/sheet";
import { CLASSES } from "../../../../../../../src/lib/srd/classes";
import { ARMOR, WEAPONS } from "../../../../../../../src/lib/srd/equipment";
import { TIERED_ARMOR, TIERED_WEAPONS } from "../../../../../../../src/lib/srd/equipment-tiers";
import { ANCESTRIES, COMMUNITIES } from "../../../../../../../src/lib/srd/heritage";
import { SUBCLASSES } from "../../../../../../../src/lib/srd/subclasses";
import { TRAIT_IDS, type Source } from "../../../../../../../src/lib/srd/types";
import { pronounsFieldLabel } from "../../../../../../../src/lib/validation/characters";
import type { Id } from "../../../../convex";
import { colors } from "../../../../theme/colors";
import { type } from "../../../../theme/fonts";
import { Button } from "../../../../ui/button";
import { wizardStyles as s } from "../styles";
import { AdvancementGrid } from "./advancement-grid";

export type Owner = { userId: Id<"users">; name: string };

const ALL_WEAPONS = [...WEAPONS, ...TIERED_WEAPONS];
const ALL_ARMOR = [...ARMOR, ...TIERED_ARMOR];
const MAX_EXPERIENCES = 12;

/** Whole numbers from a text field; anything else becomes NaN, which the draft check refuses. */
const toInt = (value: string) => (/^-?\d+$/.test(value.trim()) ? Number.parseInt(value, 10) : Number.NaN);

/** The draft with an optional item set, or removed when `id` is empty ("None"), as the website's review. */
function withOptional(draft: ImportDraft, key: "secondaryWeaponId" | "armorId", id: string): ImportDraft {
  const next = { ...draft };
  if (id) next[key] = id;
  else delete next[key];
  return next;
}

/**
 * The ancestry after a switch of its type (answer L1): Single -> Mixed keeps the single ancestry as the first pick,
 * Mixed -> Single keeps the first pick. The same type returns the ancestry unchanged.
 */
function switchAncestryKind(ancestry: ImportDraft["ancestry"], kind: "single" | "mixed"): ImportDraft["ancestry"] {
  if (ancestry.kind === kind) return ancestry;
  if (kind === "mixed") return { kind: "mixed", first: ancestry.kind === "single" ? ancestry.id : "", second: "", name: "" };
  return { kind: "single", id: ancestry.kind === "mixed" ? ancestry.first : "" };
}

/** The numbers read off the sheet, with their labels (as the website's review). */
const NUMBERS = [
  ["evasion", "Base Evasion"],
  ["proficiency", "Proficiency"],
  ["hpMax", "Hit Points (max)"],
  ["hp", "Hit Points marked"],
  ["stressMax", "Stress (max)"],
  ["stress", "Stress marked"],
  ["hope", "Hope"],
  ["armorMarked", "Armor slots marked"],
] as const;

type Props = {
  initial: ImportDraft;
  unreadable: string[];
  uncertain?: string[];
  unmatched: Unmatched[];
  /** PI1: cards recognised on card photos (already in the draft's cards); an `uncertain` one is red. */
  photoCards?: { id: string; uncertain: boolean }[];
  /** Nothing usable came back: every field is flagged and the form says so at the top. */
  blank?: boolean;
  hopeAndFear: boolean;
  /** The campaign's `multiclassSpellcast` house rule (dcm-jh6d.72; unset = Book), as the server checks the draft. */
  multiclassSpellcast?: MulticlassSpellcastMode;
  /** The campaign's homebrew (plan homebrew HB20): its cards, weapons and armor are offered, marked Homebrew. */
  overlay?: HomebrewOverlay;
  owners: Owner[];
  defaultOwner?: Id<"users">;
  saving: boolean;
  error: string | null;
  onSave: (draft: ImportDraft, ownerId: Id<"users">) => void;
};

/**
 * Editable review of a photo-read draft before `photoImport.create`, as the website's (PI2, dcm-7njn): fields Claude
 * couldn't read open empty and red, unsure ones keep the guess in red, the advancement grid and the exact domain card
 * count come from src/lib/import/advancements, and Save waits until the draft passes the server's own check.
 */
export function ReviewForm({
  initial,
  unreadable,
  uncertain = [],
  unmatched,
  photoCards = [],
  blank = false,
  hopeAndFear,
  multiclassSpellcast = "book",
  overlay = NO_HOMEBREW,
  owners,
  defaultOwner,
  saving,
  error,
  onSave,
}: Props) {
  const [draft, setDraft] = useState<ImportDraft>(() => {
    // Every number Claude couldn't read opens empty (NaN), so the GM fills it in rather than keeps a default (PS2); a
    // level 2+ character gets an empty row for each missing achievement Experience (PI2).
    const has = (path: string) => unreadable.includes(path);
    const next: ImportDraft = { ...initial, traits: { ...initial.traits }, gold: { ...initial.gold } };
    if (has("level")) next.level = Number.NaN;
    for (const [key] of NUMBERS) if (has(key)) next[key] = Number.NaN;
    for (const t of TRAIT_IDS) if (has(`traits.${t}`)) next.traits[t] = Number.NaN;
    if (has("gold.handfuls")) next.gold.handfuls = Number.NaN;
    if (has("gold.bags")) next.gold.bags = Number.NaN;
    next.experiences = initial.experiences.map((e, i) => (has(`experiences.${i}.value`) ? { ...e, value: Number.NaN } : e));
    const level = Number.isInteger(initial.level) ? initial.level : 1;
    while (next.experiences.length < Math.min(MAX_EXPERIENCES, experiencesNeeded(level))) next.experiences.push({ name: "", value: 2 });
    return next;
  });
  const [inventoryText, setInventoryText] = useState(initial.inventory.join("\n"));
  const [ownerId, setOwnerId] = useState<Id<"users"> | "">(defaultOwner ?? "");
  const sources: Source[] = hopeAndFear ? ["core", "hope-and-fear"] : ["core"];
  const usable = <T extends { source: Source }>(list: readonly T[]) => list.filter((item) => sources.includes(item.source));
  const set = <K extends keyof ImportDraft>(key: K, value: ImportDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const note = (path: string): string | null => {
    const miss = unmatched.find((u) => u.field === path);
    if (miss) return `Read as “${miss.text}”, which matched nothing: choose it.`;
    if (unreadable.includes(path)) return "Couldn't read this: fill it in.";
    if (uncertain.includes(path)) return offeredNote(path) ?? "Not sure this is right: check it against the sheet.";
    return null;
  };
  const flagged = unreadable.length > 0 || uncertain.length > 0 || unmatched.length > 0;

  const ancestries = usable(ANCESTRIES).map((a) => ({ id: a.id, name: a.name }));
  const tier = tierForLevel(Number.isInteger(draft.level) ? Math.min(10, Math.max(1, draft.level)) : 1);
  const cls = CLASSES.find((c) => c.id === draft.classId);
  const weapons = usable(importWeapons(ALL_WEAPONS, overlay)).filter((w) => w.tier <= tier && (!w.classId || w.classId === draft.classId));
  const ticks = draft.advancementTicks ?? [];
  // A multiclass counts only with its tick; its domain's cards come within reach at half the level (Book, CB 110).
  const multiclass = ticks.some((t) => t.option === "multiclass") ? draft.multiclass : undefined;
  const reach = { classId: draft.classId, multiclass };
  const cards = usable(importCards(overlay))
    .filter((c) => (cls?.domains.includes(c.domain) || c.domain === multiclass?.domainId) && (unlockLevel(reach, c) ?? Infinity) <= draft.level)
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  // Chosen cards the class or level no longer reaches stay listed, ticked, so they can be unticked.
  const primaries = weapons.filter((w) => w.slot === "primary");
  const secondaries = weapons.filter((w) => w.slot === "secondary");
  const armors = usable(importArmor(ALL_ARMOR, overlay)).filter((a) => a.tier <= tier);
  // HB20: an uncertain name that a book entry and a homebrew one share: the note says to choose between them.
  const offeredNote = (path: string): string | null => {
    if (path === "primaryWeaponId") return sameNameNote([draft.primaryWeaponId], primaries);
    if (path === "secondaryWeaponId") return sameNameNote([draft.secondaryWeaponId ?? ""], secondaries);
    if (path === "armorId") return sameNameNote([draft.armorId ?? ""], armors);
    return path === "domainCards" ? sameNameNote(draft.domainCards, cards) : null;
  };
  const outOfReach = draft.domainCards.filter((id) => !cards.some((c) => c.id === id));
  const cardsAllowed = importCardsAllowed(draft.level, ticks);
  const cardsChosen = draft.domainCards.length;
  const missedCards = unmatched.filter((u) => u.field.startsWith("domainCards.") || u.field === "photoCards");
  const cardsNote = note("domainCards");
  const cardsFlagged = cardsNote !== null || missedCards.length > 0;
  const needExperiences = Number.isInteger(draft.level) && draft.level >= 2 ? experiencesNeeded(draft.level) : null;
  const problem = importProblem(draft, hopeAndFear, multiclassSpellcast, overlay) ?? (ownerId === "" ? "Choose who owns the character." : null);

  /** Removing an Experience drops it from the "experiences" ticks' targets (positions) and moves later ones up. */
  function removeExperience(index: number) {
    setDraft((d) => {
      const next: ImportDraft = { ...d, experiences: d.experiences.filter((_, j) => j !== index) };
      if (d.advancementTicks) {
        next.advancementTicks = d.advancementTicks.map((t) => {
          if (t.option !== "experiences" || !t.targets) return t;
          const targets = t.targets.flatMap((x) => {
            const at = Number(x);
            if (at === index) return [];
            return [at > index ? String(at - 1) : x];
          });
          return { ...t, targets };
        });
      }
      return next;
    });
  }

  const numberField = (label: string, value: number, path: string, onChange: (value: number) => void) => (
    <Field key={path} label={label} note={note(path)}>
      {(red) => (
        <TextInput
          accessibilityLabel={label}
          keyboardType="number-pad"
          onChangeText={(text) => onChange(toInt(text))}
          style={[s.input, red, { minWidth: 100 }]}
          value={Number.isNaN(value) ? "" : String(value)}
        />
      )}
    </Field>
  );

  return (
    <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
      {blank ? (
        <Text accessibilityRole="alert" style={alert}>
          Claude couldn’t read anything from these photos. Fill in the sheet by hand.
        </Text>
      ) : null}
      <Text style={s.hint}>
        {flagged ? "Check every field against the paper sheet. Fields in red need your input." : "Check every field against the paper sheet."}
      </Text>
      <Field label="Name" note={note("name")}>
        {(red) => <TextInput accessibilityLabel="Name" onChangeText={(name) => set("name", name)} style={[s.input, red]} value={draft.name} />}
      </Field>
      {/* The default label (dcm-bxp.35), as the website; the sheet's switch relabels it once the character is saved. */}
      <Field label={pronounsFieldLabel(undefined)} note={note("pronouns")}>
        {(red) => (
          <TextInput
            accessibilityLabel={pronounsFieldLabel(undefined)}
            onChangeText={(pronouns) => set("pronouns", pronouns)}
            style={[s.input, red]}
            value={draft.pronouns}
          />
        )}
      </Field>
      {numberField("Level", draft.level, "level", (level) => set("level", level))}
      <PickRow
        label="Class"
        note={note("classId")}
        onPick={(classId) => setDraft((d) => ({ ...d, classId, subclassId: "" }))}
        options={usable(CLASSES).map((c) => ({ id: c.id, name: c.name }))}
        value={draft.classId}
      />
      <PickRow
        label="Subclass"
        note={note("subclassId")}
        onPick={(subclassId) => set("subclassId", subclassId)}
        options={usable(SUBCLASSES)
          .filter((sub) => sub.classId === draft.classId)
          .map((sub) => ({ id: sub.id, name: sub.name }))}
        value={draft.subclassId}
      />
      <PickRow
        label="Ancestry type"
        note={null}
        onPick={(kind) =>
          // Switching the type keeps the ancestry already picked (answer L1, dcm-q7gs): Single -> Mixed makes it the
          // first pick, Mixed -> Single keeps the first pick. Picking the current type changes nothing.
          setDraft((d) => ({ ...d, ancestry: switchAncestryKind(d.ancestry, kind === "mixed" ? "mixed" : "single") }))
        }
        options={[
          { id: "single", name: "Single ancestry" },
          { id: "mixed", name: "Mixed ancestry" },
        ]}
        value={draft.ancestry.kind === "mixed" ? "mixed" : "single"}
      />
      {draft.ancestry.kind === "mixed" ? (
        <>
          <PickRow
            label="First ancestry"
            note={note("ancestry.first")}
            onPick={(first) => setDraft((d) => (d.ancestry.kind === "mixed" ? { ...d, ancestry: { ...d.ancestry, first } } : d))}
            options={ancestries}
            value={draft.ancestry.first}
          />
          <PickRow
            label="Second ancestry"
            note={note("ancestry.second")}
            onPick={(second) => setDraft((d) => (d.ancestry.kind === "mixed" ? { ...d, ancestry: { ...d.ancestry, second } } : d))}
            options={ancestries}
            value={draft.ancestry.second}
          />
        </>
      ) : draft.ancestry.kind === "single" ? (
        <PickRow label="Ancestry" note={note("ancestry.id")} onPick={(id) => set("ancestry", { kind: "single", id })} options={ancestries} value={draft.ancestry.id} />
      ) : null}
      <PickRow
        label="Community"
        note={note("communityId")}
        onPick={(communityId) => set("communityId", communityId)}
        options={usable(COMMUNITIES).map((c) => ({ id: c.id, name: c.name }))}
        value={draft.communityId}
      />
      <Text style={s.label}>Traits</Text>
      <View style={wrap}>
        {TRAIT_IDS.map((trait) =>
          numberField(trait.charAt(0).toUpperCase() + trait.slice(1), draft.traits[trait] ?? Number.NaN, `traits.${trait}`, (value) =>
            setDraft((d) => ({ ...d, traits: { ...d.traits, [trait]: value } })),
          ),
        )}
      </View>
      <Text style={s.label}>Defense and resources</Text>
      <View style={wrap}>{NUMBERS.map(([key, label]) => numberField(label, draft[key], key, (value) => set(key, value)))}</View>
      <PickRow
        label="Primary weapon"
        note={note("primaryWeaponId")}
        onPick={(primaryWeaponId) => set("primaryWeaponId", primaryWeaponId)}
        options={primaries.map((w) => ({ id: w.id, name: importLabel(w) }))}
        value={draft.primaryWeaponId}
      />
      <PickRow
        label="Secondary weapon"
        none="None"
        note={note("secondaryWeaponId")}
        onPick={(id) => setDraft((d) => withOptional(d, "secondaryWeaponId", id))}
        options={secondaries.map((w) => ({ id: w.id, name: importLabel(w) }))}
        value={draft.secondaryWeaponId ?? ""}
      />
      <PickRow
        label="Armor"
        none="None"
        note={note("armorId")}
        onPick={(id) => setDraft((d) => withOptional(d, "armorId", id))}
        options={armors.map((a) => ({ id: a.id, name: importLabel(a) }))}
        value={draft.armorId ?? ""}
      />
      <Text style={s.label}>Gold</Text>
      <View style={wrap}>
        {numberField("Handfuls of gold", draft.gold.handfuls, "gold.handfuls", (handfuls) => setDraft((d) => ({ ...d, gold: { ...d.gold, handfuls } })))}
        {numberField("Bags of gold", draft.gold.bags, "gold.bags", (bags) => setDraft((d) => ({ ...d, gold: { ...d.gold, bags } })))}
      </View>
      <CheckRow
        checked={draft.gold.chest}
        label="Chest of gold"
        note={note("gold.chest")}
        onChange={(chest) => setDraft((d) => ({ ...d, gold: { ...d.gold, chest } }))}
      />

      <View style={{ gap: 8 }} testID="import-experiences">
        <Text accessibilityRole="header" style={s.label}>
          Experiences
        </Text>
        {note("experiences") ? <Text style={redText}>{note("experiences")}</Text> : null}
        {needExperiences !== null ? (
          <Text style={draft.experiences.length < needExperiences ? amberText : s.hint}>
            A level {draft.level} character has {needExperiences} Experiences: two to start, one more at levels 2, 5 and 8 ({draft.experiences.length} listed).
          </Text>
        ) : null}
        {draft.experiences.map((exp, i) => {
          // Rows get ids only when saved; the position is the row's identity while editing.
          const nameNote = note(`experiences.${i}.name`);
          const valueNote = note(`experiences.${i}.value`);
          return (
            <View key={i} style={{ gap: 4 }}>
              <View style={{ alignItems: "center", flexDirection: "row", gap: 8 }}>
                <TextInput
                  accessibilityLabel={`Experience ${i + 1}`}
                  onChangeText={(name) => setDraft((d) => ({ ...d, experiences: d.experiences.map((x, j) => (j === i ? { ...x, name } : x)) }))}
                  placeholder={`Experience ${i + 1}`}
                  style={[s.input, nameNote ? flaggedInput : null, { flex: 1 }]}
                  value={exp.name}
                />
                <TextInput
                  accessibilityLabel={`Experience ${i + 1} modifier`}
                  keyboardType="number-pad"
                  onChangeText={(text) =>
                    setDraft((d) => ({ ...d, experiences: d.experiences.map((x, j) => (j === i ? { ...x, value: toInt(text) } : x)) }))
                  }
                  style={[s.input, valueNote ? flaggedInput : null, { width: 64 }]}
                  value={Number.isNaN(exp.value) ? "" : String(exp.value)}
                />
                <Button accessibilityLabel={`Remove Experience ${i + 1}`} onPress={() => removeExperience(i)} variant="danger">
                  Remove
                </Button>
              </View>
              {nameNote ?? valueNote ? <Text style={redText}>{nameNote ?? valueNote}</Text> : null}
            </View>
          );
        })}
        <Button
          disabled={draft.experiences.length >= MAX_EXPERIENCES}
          onPress={() => set("experiences", [...draft.experiences, { name: "", value: 2 }])}
          variant="outline"
        >
          Add Experience
        </Button>
      </View>

      <AdvancementGrid
        draft={draft}
        hopeAndFear={hopeAndFear}
        multiclassSpellcast={multiclassSpellcast}
        initialTicks={initial.advancementTicks ?? []}
        onMulticlass={(mc) =>
          setDraft((d) => {
            const next = { ...d };
            if (mc) next.multiclass = mc;
            else delete next.multiclass;
            return next;
          })
        }
        onTicks={(next) => set("advancementTicks", next)}
        uncertain={uncertain}
        unreadable={unreadable}
      />

      <View
        accessibilityLabel="Domain cards"
        style={[{ gap: 8 }, cardsFlagged ? { borderColor: colors.danger, borderRadius: 10, borderWidth: 1, padding: 10 } : null]}
        testID="import-cards"
      >
        <Text accessibilityRole="header" style={s.label}>
          Domain cards
        </Text>
        <Text accessibilityLiveRegion="polite" style={cardsChosen === cardsAllowed ? s.hint : amberText}>
          {cardsChosen} of {cardsAllowed} chosen
          {ticks.some((t) => t.option === "domainCard") ? " (with the additional domain card advancement)" : ""}
        </Text>
        {cardsNote ? <Text style={redText}>{cardsNote}</Text> : null}
        {missedCards.map((m, i) => (
          <Text key={`${m.field}-${i}`} style={redText}>
            {m.field === "photoCards" ? "A card photo reads" : "Read as"} “{m.text}”, which matched nothing: choose it.
          </Text>
        ))}
        {cards.length === 0 ? <Text style={s.hint}>Choose a class to list its domain cards.</Text> : null}
        {[...outOfReach.map((id) => ({ id, name: resolveCard(overlay, id)?.name ?? id, level: null as number | null })), ...cards].map((c) => {
          const on = draft.domainCards.includes(c.id);
          return (
            <CardCheck
              checked={on}
              detail={c.level === null ? "out of reach: untick it" : `level ${c.level}`}
              full={cardsChosen >= cardsAllowed}
              key={c.id}
              name={importLabel(c)}
              onChange={(next) => setDraft((d) => ({ ...d, domainCards: next ? [...d.domainCards, c.id] : d.domainCards.filter((id) => id !== c.id) }))}
              photo={photoCards.find((p) => p.id === c.id)}
            />
          );
        })}
      </View>

      <Field label="Inventory (one item per line)" note={note("inventory")}>
        {(red) => (
          <TextInput
            accessibilityLabel="Inventory (one item per line)"
            multiline
            onChangeText={(text) => {
              setInventoryText(text);
              set(
                "inventory",
                text
                  .split("\n")
                  .map((line) => line.trim())
                  .filter((line) => line !== ""),
              );
            }}
            style={[s.input, s.textArea, red]}
            value={inventoryText}
          />
        )}
      </Field>
      <Field label="Description" note={note("description")}>
        {(red) => (
          <TextInput
            accessibilityLabel="Description"
            multiline
            onChangeText={(description) => set("description", description)}
            style={[s.input, s.textArea, red]}
            value={draft.description}
          />
        )}
      </Field>

      <Text style={s.label}>Character for</Text>
      <View style={wrap}>
        {owners.map((o) => (
          <Button key={o.userId} onPress={() => setOwnerId(o.userId)} variant={ownerId === o.userId ? "solid" : "outline"}>
            {o.name}
          </Button>
        ))}
      </View>
      {problem ? (
        <Text accessibilityRole="alert" style={alert}>
          {problem}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={alert}>
          {error}
        </Text>
      ) : null}
      <Button disabled={Boolean(problem) || saving || ownerId === ""} onPress={() => onSave(draft, ownerId as Id<"users">)} variant="primary">
        {saving ? "Saving…" : "Save character"}
      </Button>
    </ScrollView>
  );
}

/**
 * One domain card's checkbox. An unticked card can't be ticked once the count is full ("k of n chosen"); a card read
 * off a card photo says so, and is red with its note when Claude wasn't sure of the name (PS2).
 */
function CardCheck({
  name,
  detail,
  checked,
  full,
  photo,
  onChange,
}: {
  name: string;
  detail: string;
  checked: boolean;
  full: boolean;
  photo: { uncertain: boolean } | undefined;
  onChange: (checked: boolean) => void;
}) {
  const unsure = photo?.uncertain === true;
  const disabled = full && !checked;
  const photoNote = photo ? (unsure ? "From a card photo, not sure of the name: check it." : "From a card photo") : null;
  return (
    <Pressable
      accessibilityHint={photoNote ?? undefined}
      accessibilityLabel={`${name} (${detail})`}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      style={{ alignItems: "center", flexDirection: "row", gap: 10, minHeight: 44, opacity: disabled ? 0.5 : 1 }}
    >
      <View
        style={{
          backgroundColor: checked ? colors.brandInk : "#fffef8",
          borderColor: unsure ? colors.danger : "#8a7350",
          borderRadius: 4,
          borderWidth: unsure ? 3 : 2,
          height: 24,
          width: 24,
        }}
      />
      <View style={{ flex: 1 }}>
        <Text style={[s.lead, unsure ? { color: colors.danger } : null]}>
          {name} <Text style={s.hint}>({detail})</Text>
        </Text>
        {photoNote ? <Text style={unsure ? redText : s.hint}>{photoNote}</Text> : null}
      </View>
    </Pressable>
  );
}

/** A labelled control; a flagged field gets a red border and its note (PS2). */
function Field({ label, note, children }: { label: string; note: string | null; children: (flaggedStyle: object | null) => ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      {children(note ? flaggedInput : null)}
      {note ? <Text style={redText}>{note}</Text> : null}
    </View>
  );
}

/** A boxed yes/no field (the chest of gold); a flagged one is red with its note (PS2). */
function CheckRow({ label, note, checked, onChange }: { label: string; note: string | null; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        accessibilityHint={note ?? undefined}
        accessibilityLabel={label}
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        onPress={() => onChange(!checked)}
        style={{ alignItems: "center", flexDirection: "row", gap: 10, minHeight: 44 }}
      >
        <View
          style={{
            backgroundColor: checked ? colors.brandInk : "#fffef8",
            borderColor: note ? colors.danger : "#8a7350",
            borderRadius: 4,
            borderWidth: note ? 3 : 2,
            height: 24,
            width: 24,
          }}
        />
        <Text style={[s.lead, note ? { color: colors.danger } : null]}>{label}</Text>
      </Pressable>
      {note ? <Text style={redText}>{note}</Text> : null}
    </View>
  );
}

/** A row of choice buttons; `none` adds a first button that clears the value (the website's "None" option). */
function PickRow({
  label,
  note,
  value,
  options,
  onPick,
  none,
}: {
  label: string;
  note: string | null;
  value: string;
  options: { id: string; name: string }[];
  onPick: (id: string) => void;
  none?: string;
}) {
  return (
    <Field label={label} note={note}>
      {() => (
        <View accessibilityLabel={label} style={wrap}>
          {(none === undefined ? options : [{ id: "", name: none }, ...options]).map((o) => (
            <Button key={o.id} onPress={() => onPick(o.id)} variant={value === o.id ? "solid" : "outline"}>
              {o.name}
            </Button>
          ))}
        </View>
      )}
    </Field>
  );
}

const wrap = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const;
const redText = { color: colors.danger, fontFamily: type.sans.fontFamily, fontSize: 14 } as const;
const amberText = { color: "#9a6a12", fontFamily: type.sans.fontFamily, fontSize: 14 } as const;
const alert = { color: colors.danger, fontFamily: type.sans.fontFamily, fontSize: 15 } as const;
const flaggedInput = { borderColor: colors.danger, borderWidth: 2 } as const;
