import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { multiclassSpellcastOption, type MulticlassSpellcastMode } from "../../../../../../../src/lib/domain/characters/spellcast";
import { offersOption, OPTION_ORDER, OPTION_RULES, TIERS, type MulticlassChoice, type Tier } from "../../../../../../../src/lib/domain/level-up";
import { OPTION_NAMES, picksNeeded, picksTicked } from "../../../../../../../src/lib/import/advancements";
import type { AdvancementTick, ImportDraft } from "../../../../../../../src/lib/import/draft";
import { OPTION_TEXT, sourcesFor, traitLabel } from "../../../../../../../src/lib/party/level-up";
import { getSubclass } from "../../../../../../../src/lib/srd";
import { CLASSES } from "../../../../../../../src/lib/srd/classes";
import { DOMAINS } from "../../../../../../../src/lib/srd/domain-cards";
import { SUBCLASSES } from "../../../../../../../src/lib/srd/subclasses";
import { TRAIT_IDS, type TraitId } from "../../../../../../../src/lib/srd/types";
import type { AdvancementOption } from "../../../../../../../src/lib/validation/characters";
import { colors } from "../../../../theme/colors";
import { type } from "../../../../theme/fonts";
import { Button } from "../../../../ui/button";
import { wizardStyles as s } from "../styles";

// The review's advancement grid on the phone (dcm-7njn), as the website's PI2 grid
// (src/components/party/import/advancement-grid.tsx): the paper sheet's level-up page for the tiers the level reaches,
// prefilled from Claude's ticks, the picks per tier enforced, a chooser under every tick that needs targets, and the
// boxes Claude flagged in red.

const TIER_TITLE: Record<Tier, string> = { 2: "Levels 2–4 (Tier 2)", 3: "Levels 5–7 (Tier 3)", 4: "Levels 8–10 (Tier 4)" };
const EMPTY_MC: MulticlassChoice = { classId: "", domainId: "", subclassId: "" };
const AMBER = "#9a6a12";

const keyOf = (t: Pick<AdvancementTick, "tier" | "option" | "slot">) => `${t.tier}:${t.option}:${t.slot}`;

type Props = {
  draft: ImportDraft;
  hopeAndFear: boolean;
  /** The campaign's `multiclassSpellcast` house rule (dcm-jh6d.72; unset = Book). */
  multiclassSpellcast?: MulticlassSpellcastMode;
  /** The ticks as Claude read them: flags (`advancementTicks.<i>`) are by their position here. */
  initialTicks: readonly AdvancementTick[];
  unreadable: readonly string[];
  uncertain: readonly string[];
  onTicks: (ticks: AdvancementTick[]) => void;
  /** The multiclass once class, domain and subclass are chosen; undefined while it is incomplete. */
  onMulticlass: (multiclass: MulticlassChoice | undefined) => void;
};

/**
 * One block per tier the level reaches (or that still has ticks, so they can be unticked); each option has one box
 * per slot (Proficiency and Multiclass: one box that takes both of a level's picks) and a "k of n picks" line. A box
 * past the tier's picks can't be ticked; a ticked one can always be unticked.
 */
export function AdvancementGrid({ draft, hopeAndFear, multiclassSpellcast = "book", initialTicks, unreadable, uncertain, onTicks, onMulticlass }: Props) {
  const ticks = draft.advancementTicks ?? [];
  const needed = picksNeeded(draft.level);
  // Flags stay with the box Claude read, not its position, so editing other ticks keeps them on the right box.
  const [flags] = useState(() => {
    const out = new Map<string, string>();
    initialTicks.forEach((t, i) => {
      const path = `advancementTicks.${i}`;
      const targets = t.option === "traits" || t.option === "experiences";
      if (unreadable.includes(path)) out.set(keyOf(t), targets ? "Couldn't read which ones: choose them." : "Couldn't read this box: check it against the sheet.");
      else if (uncertain.includes(path)) out.set(keyOf(t), "Not sure this box is ticked: check it against the sheet.");
    });
    return out;
  });
  const gridNote = unreadable.includes("advancementTicks")
    ? "Couldn't read the advancements: tick them as the sheet shows."
    : uncertain.includes("advancementTicks")
      ? "Not sure these are right: check them against the sheet."
      : null;
  const tiers = TIERS.filter((tier) => needed[tier] > 0 || ticks.some((t) => t.tier === tier));
  const multiclassFlag = unreadable.includes("multiclass") || uncertain.includes("multiclass");

  const toggle = (tier: Tier, option: AdvancementOption, slot: number, on: boolean) =>
    onTicks(on ? [...ticks, { tier, option, slot }] : ticks.filter((t) => keyOf(t) !== keyOf({ tier, option, slot })));
  const setTargets = (tick: AdvancementTick, targets: string[]) => onTicks(ticks.map((t) => (keyOf(t) === keyOf(tick) ? { ...t, targets } : t)));

  return (
    <View
      accessibilityLabel="Advancements"
      style={[{ gap: 10 }, gridNote ? { borderColor: colors.danger, borderRadius: 10, borderWidth: 1, padding: 10 } : null]}
      testID="import-advancements"
    >
      <Text accessibilityRole="header" style={s.label}>
        Advancements
      </Text>
      {gridNote ? <Text style={red}>{gridNote}</Text> : null}
      {tiers.length === 0 ? <Text style={s.hint}>A level 1 character has no advancements.</Text> : null}
      {tiers.map((tier) => {
        const ticked = picksTicked(ticks, tier);
        // A multiclass counts only with its tick (Combo Die for a Brawler multiclass).
        const access = { classId: draft.classId, multiclass: ticks.some((t) => t.option === "multiclass") ? draft.multiclass : undefined };
        const options = OPTION_ORDER.filter(
          (o) => (tier >= OPTION_RULES[o].fromTier && offersOption(access, o)) || ticks.some((t) => t.tier === tier && t.option === o),
        );
        const count =
          needed[tier] === 0
            ? `Tier ${tier} opens at level ${tier === 3 ? 5 : 8}: untick these.`
            : `${ticked} of ${needed[tier]} picks (two per level; Proficiency and Multiclass take both)`;
        return (
          <View key={tier} accessibilityLabel={TIER_TITLE[tier]} style={tierBox} testID={`import-tier-${tier}`}>
            <Text style={s.label}>{TIER_TITLE[tier]}</Text>
            <Text accessibilityLiveRegion="polite" style={ticked === needed[tier] ? s.hint : amber}>
              {count}
            </Text>
            {options.map((option) => {
              const rule = OPTION_RULES[option];
              const mine = ticks.filter((t) => t.tier === tier && t.option === option).sort((a, b) => a.slot - b.slot);
              return (
                <View key={option} style={{ gap: 6 }}>
                  <View style={{ alignItems: "flex-start", flexDirection: "row", gap: 8 }}>
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      {Array.from({ length: rule.slots }, (_, slot) => {
                        const on = mine.some((t) => t.slot === slot);
                        const flag = on ? (flags.get(keyOf({ tier, option, slot })) ?? null) : null;
                        const full = !on && ticked + rule.cost > needed[tier];
                        const name = `Tier ${tier}: ${OPTION_NAMES[option]}${rule.cost === 2 ? " (both picks of a level)" : rule.slots > 1 ? ` (box ${slot + 1})` : ""}`;
                        return (
                          <TickBox
                            checked={on}
                            disabled={full}
                            flag={flag}
                            joined={rule.cost === 2}
                            key={slot}
                            name={name}
                            onChange={(next) => toggle(tier, option, slot, next)}
                          />
                        );
                      })}
                    </View>
                    <Text style={[s.hint, { flex: 1 }]}>{OPTION_TEXT[option]}</Text>
                  </View>
                  {mine.map((tick) => {
                    const flagged = flags.has(keyOf(tick));
                    if (option === "traits") return <TraitTargets flagged={flagged} key={tick.slot} onTargets={setTargets} tick={tick} ticks={ticks} />;
                    if (option === "experiences")
                      return <ExperienceTargets experiences={draft.experiences} flagged={flagged} key={tick.slot} onTargets={setTargets} tick={tick} />;
                    if (option === "multiclass")
                      return <MulticlassPicker draft={draft} flagged={multiclassFlag} hopeAndFear={hopeAndFear} key={tick.slot} mode={multiclassSpellcast} onMulticlass={onMulticlass} />;
                    return null;
                  })}
                </View>
              );
            })}
          </View>
        );
      })}
    </View>
  );
}

/** One tick box: a checkbox with the option's name; flagged it is red and its note reads out with it. */
function TickBox({
  name,
  joined,
  checked,
  disabled,
  flag,
  onChange,
}: {
  name: string;
  joined: boolean;
  checked: boolean;
  disabled: boolean;
  flag: string | null;
  onChange: (checked: boolean) => void;
}) {
  return (
    <View style={{ alignItems: "center" }}>
      <Pressable
        accessibilityHint={flag ?? (disabled ? "Every pick of this tier is ticked: untick one first." : undefined)}
        accessibilityLabel={name}
        accessibilityRole="checkbox"
        accessibilityState={{ checked, disabled }}
        disabled={disabled}
        hitSlop={8}
        onPress={() => onChange(!checked)}
        style={{
          backgroundColor: checked ? colors.brandInk : "#fffef8",
          borderColor: flag ? colors.danger : "#8a7350",
          borderRadius: 4,
          borderWidth: flag ? 3 : 2,
          height: 28,
          opacity: disabled ? 0.4 : 1,
          width: joined ? 56 : 28,
        }}
      />
      {flag ? <Text style={[red, { fontSize: 12, maxWidth: 140 }]}>{flag}</Text> : null}
    </View>
  );
}

/** A chooser under a tick; red with its note when the tick is flagged. */
function Panel({ label, flagged, note, children }: { label: string; flagged: boolean; note: string; children: ReactNode }) {
  return (
    <View
      accessibilityLabel={label}
      style={{ borderColor: flagged ? colors.danger : "#cdb88f", borderRadius: 8, borderWidth: flagged ? 2 : 1, gap: 6, marginLeft: 12, padding: 8 }}
    >
      <Text style={flagged ? red : s.hint}>{note}</Text>
      {children}
    </View>
  );
}

/** Two traits for a "traits" tick: not one another traits tick of the same tier took (both are marked this tier). */
function TraitTargets({
  tick,
  ticks,
  flagged,
  onTargets,
}: {
  tick: AdvancementTick;
  ticks: readonly AdvancementTick[];
  flagged: boolean;
  onTargets: (tick: AdvancementTick, targets: string[]) => void;
}) {
  const chosen = tick.targets ?? [];
  const elsewhere = ticks.filter((t) => t !== tick && t.tier === tick.tier && t.option === "traits").flatMap((t) => t.targets ?? []);
  const unsure = flagged && chosen.length < 2;
  return (
    <Panel
      flagged={unsure}
      label={`Traits for tier ${tick.tier}, box ${tick.slot + 1}`}
      note={unsure ? `Couldn't read which ones: choose two traits (${chosen.length}/2).` : `Choose the two traits this box raised (${chosen.length}/2).`}
    >
      <View style={row}>
        {TRAIT_IDS.map((t) => {
          const on = chosen.includes(t);
          const taken = elsewhere.includes(t);
          return (
            <Button
              disabled={!on && (taken || chosen.length >= 2)}
              key={t}
              onPress={() => onTargets(tick, on ? chosen.filter((x) => x !== t) : [...chosen, t])}
              variant={on ? "solid" : "outline"}
            >
              {taken ? `${traitLabel(t)} (other box)` : traitLabel(t)}
            </Button>
          );
        })}
      </View>
    </Panel>
  );
}

/** Two Experiences for an "experiences" tick, by their position in the review's list. */
function ExperienceTargets({
  tick,
  experiences,
  flagged,
  onTargets,
}: {
  tick: AdvancementTick;
  experiences: ImportDraft["experiences"];
  flagged: boolean;
  onTargets: (tick: AdvancementTick, targets: string[]) => void;
}) {
  const chosen = tick.targets ?? [];
  const unsure = flagged && chosen.length < 2;
  return (
    <Panel
      flagged={unsure}
      label={`Experiences for tier ${tick.tier}`}
      note={
        unsure
          ? `The sheet doesn't say which: choose the two Experiences that got +1 (${chosen.length}/2).`
          : `Choose the two Experiences that got +1 (${chosen.length}/2).`
      }
    >
      {experiences.length === 0 ? <Text style={s.hint}>Add the Experiences first.</Text> : null}
      <View style={row}>
        {experiences.map((exp, i) => {
          const id = String(i);
          const on = chosen.includes(id);
          return (
            <Button
              disabled={!on && chosen.length >= 2}
              key={i}
              onPress={() => onTargets(tick, on ? chosen.filter((x) => x !== id) : [...chosen, id])}
              variant={on ? "solid" : "outline"}
            >
              {exp.name.trim() || `Experience ${i + 1}`}
            </Button>
          );
        })}
      </View>
    </Panel>
  );
}

/** Multiclass (CB 110-111): another class, one of its domains the class lacks, its foundation card and, when both have one, the Spellcast trait. */
function MulticlassPicker({
  draft,
  hopeAndFear,
  mode,
  flagged,
  onMulticlass,
}: {
  draft: ImportDraft;
  hopeAndFear: boolean;
  mode: MulticlassSpellcastMode;
  flagged: boolean;
  onMulticlass: (mc: MulticlassChoice | undefined) => void;
}) {
  // The incomplete choice lives here; the draft gets it once class, domain and subclass are set.
  const [mc, setMc] = useState<MulticlassChoice>(() => draft.multiclass ?? EMPTY_MC);
  const sources = sourcesFor(hopeAndFear);
  const own = CLASSES.find((c) => c.id === draft.classId);
  const cls = CLASSES.find((c) => c.id === mc.classId);
  const change = (next: MulticlassChoice) => {
    setMc(next);
    onMulticlass(next.classId && next.domainId && next.subclassId ? next : undefined);
  };
  const spell = mc.subclassId ? multiclassSpellcastOption(draft.subclassId, mc.subclassId, mode) : null;
  const unsure = flagged && !draft.multiclass;
  return (
    <Panel
      flagged={unsure}
      label="Multiclass"
      note={unsure ? "The sheet doesn't say which class: choose the multiclass." : "The class this character multiclassed into."}
    >
      <Text style={s.hint}>Multiclass class</Text>
      <View style={row}>
        {CLASSES.filter((c) => c.id !== draft.classId && sources.includes(c.source)).map((c) => (
          <Button
            key={c.id}
            onPress={() => change({ classId: c.id, domainId: "", subclassId: "" })}
            variant={mc.classId === c.id ? "solid" : "outline"}
          >
            {c.name}
          </Button>
        ))}
      </View>
      {cls ? (
        <>
          <Text style={s.hint}>Multiclass domain</Text>
          <View style={row}>
            {cls.domains
              .filter((d) => !own?.domains.some((x) => x === d))
              .map((d) => (
                <Button key={d} onPress={() => change({ ...mc, domainId: d })} variant={mc.domainId === d ? "solid" : "outline"}>
                  {DOMAINS.find((x) => x.id === d)?.name ?? d}
                </Button>
              ))}
          </View>
          <Text style={s.hint}>Multiclass foundation card</Text>
          <View style={row}>
            {SUBCLASSES.filter((sub) => sub.classId === mc.classId && sources.includes(sub.source)).map((sub) => (
              <Button
                key={sub.id}
                onPress={() => change({ classId: mc.classId, domainId: mc.domainId, subclassId: sub.id })}
                variant={mc.subclassId === sub.id ? "solid" : "outline"}
              >
                {sub.name}
              </Button>
            ))}
          </View>
        </>
      ) : null}
      {spell?.kind === "forced" ? (
        <Text style={s.hint}>
          Without a Spellcast trait before, Spellcast Rolls use {getSubclass(mc.subclassId)?.name ?? "the new subclass"}’s: {traitLabel(spell.trait)}.
        </Text>
      ) : null}
      {spell?.kind === "choose" ? (
        <View accessibilityLabel="Spellcast trait for Spellcast Rolls" style={row}>
          {(
            [
              [spell.original, getSubclass(draft.subclassId)?.name ?? "the subclass"],
              [spell.added, getSubclass(mc.subclassId)?.name ?? "the new subclass"],
            ] as [TraitId, string][]
          ).map(([trait, from]) => (
            <Button key={trait} onPress={() => change({ ...mc, spellcastTrait: trait })} variant={mc.spellcastTrait === trait ? "solid" : "outline"}>
              {`${traitLabel(trait)} (${from})`}
            </Button>
          ))}
        </View>
      ) : null}
      {spell?.kind === "any" ? (
        <>
          <Text style={s.hint}>
            House rule (not in the books): without a Spellcast trait before, any trait may be used
            {spell.halved ? `; one other than ${getSubclass(mc.subclassId)?.name ?? "the new subclass"}’s counts half (rounded down)` : ""}.
          </Text>
          <View accessibilityLabel="Spellcast trait for Spellcast Rolls" style={row}>
            {TRAIT_IDS.map((trait) => (
              <Button key={trait} onPress={() => change({ ...mc, spellcastTrait: trait })} variant={(mc.spellcastTrait ?? spell.added) === trait ? "solid" : "outline"}>
                {trait === spell.added ? `${traitLabel(trait)} (${getSubclass(mc.subclassId)?.name ?? "the new subclass"})` : traitLabel(trait)}
              </Button>
            ))}
          </View>
        </>
      ) : null}
    </Panel>
  );
}

const red = { color: colors.danger, fontFamily: type.sans.fontFamily, fontSize: 14 } as const;
const amber = { color: AMBER, fontFamily: type.sans.fontFamily, fontSize: 14 } as const;
const row = { flexDirection: "row", flexWrap: "wrap", gap: 6 } as const;
const tierBox = { borderColor: "#cdb88f", borderRadius: 10, borderWidth: 1, gap: 8, padding: 10 } as const;
