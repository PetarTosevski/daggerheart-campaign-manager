"use client";

import { useId, useState, type ReactNode } from "react";

import { multiclassSpellcastOption, type MulticlassSpellcastMode } from "@/lib/domain/characters/spellcast";
import { offersOption, OPTION_ORDER, OPTION_RULES, TIERS, type MulticlassChoice, type Tier } from "@/lib/domain/level-up";
import { OPTION_NAMES, picksNeeded, picksTicked } from "@/lib/import/advancements";
import type { AdvancementTick, ImportDraft } from "@/lib/import/draft";
import { OPTION_TEXT, sourcesFor, traitLabel } from "@/lib/party/level-up";
import { getSubclass } from "@/lib/srd";
import { CLASSES } from "@/lib/srd/classes";
import { DOMAINS } from "@/lib/srd/domain-cards";
import { SUBCLASSES } from "@/lib/srd/subclasses";
import { TRAIT_IDS, type TraitId } from "@/lib/srd/types";
import { cn } from "@/lib/utils";
import type { AdvancementOption } from "@/lib/validation/characters";

// The review's advancement grid (PI2, bug dcm-d5tz): the paper sheet's level-up page for the tiers the level reaches,
// prefilled from the ticks Claude read (PI1), with the slots per tier enforced and a chooser under every tick that
// needs targets. Flagged ticks are red as in PS2.

const TIER_TITLE: Record<Tier, string> = { 2: "Levels 2–4 (Tier 2)", 3: "Levels 5–7 (Tier 3)", 4: "Levels 8–10 (Tier 4)" };

const control = "min-h-10 w-full rounded-lg border border-line-2 bg-[#0f0d15] px-3 text-[15px] text-parchment";
const chip =
  "min-h-9 rounded-lg border border-line-2 bg-[#0f0d15] px-3 text-[14px] text-parchment aria-pressed:border-brand aria-pressed:bg-[#1f3a34] disabled:cursor-not-allowed disabled:opacity-50";

const keyOf = (t: Pick<AdvancementTick, "tier" | "option" | "slot">) => `${t.tier}:${t.option}:${t.slot}`;
const EMPTY_MC: MulticlassChoice = { classId: "", domainId: "", subclassId: "" };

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
 * The tier grid: one fieldset per tier the level reaches (or that still has ticks), each option with one box per slot
 * (Proficiency and Multiclass: one joined box that takes both of a level's picks), a running "k of n picks" note, and
 * no box tickable past the tier's picks. Ticks of `traits` and `experiences` get their two targets chosen under the
 * row; a `multiclass` tick opens the multiclass chooser.
 */
export function AdvancementGrid({ draft, hopeAndFear, multiclassSpellcast = "book", initialTicks, unreadable, uncertain, onTicks, onMulticlass }: Props) {
  const ticks = draft.advancementTicks ?? [];
  const needed = picksNeeded(draft.level);
  const gridNoteId = useId();
  // Flags follow the box Claude read, not its position, so editing other ticks keeps them on the right box.
  const [flags] = useState(() => {
    const out = new Map<string, string>();
    initialTicks.forEach((t, i) => {
      const path = `advancementTicks.${i}`;
      if (unreadable.includes(path)) out.set(keyOf(t), t.option === "traits" || t.option === "experiences" ? "Couldn't read which ones: choose them." : "Couldn't read this box: check it against the sheet.");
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

  const toggle = (tier: Tier, option: AdvancementOption, slot: number, on: boolean) =>
    onTicks(on ? [...ticks, { tier, option, slot }] : ticks.filter((t) => keyOf(t) !== keyOf({ tier, option, slot })));
  const setTargets = (tick: AdvancementTick, targets: string[]) => onTicks(ticks.map((t) => (keyOf(t) === keyOf(tick) ? { ...t, targets } : t)));

  return (
    <fieldset className={cn("m-0 flex flex-col gap-3 border-0 p-0", gridNote && "rounded-lg border border-danger p-3")} aria-describedby={gridNote ? gridNoteId : undefined}>
      <legend className="mb-2 font-display text-[18px] font-bold">Advancements</legend>
      {gridNote ? (
        <p id={gridNoteId} className="m-0 text-[14px] text-danger">
          {gridNote}
        </p>
      ) : null}
      {tiers.length === 0 ? (
        <p className="m-0 text-[14px] text-[#9fb2b6]">A level 1 character has no advancements.</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(250px,1fr))] gap-3">
          {tiers.map((tier) => (
            <TierBox
              key={tier}
              tier={tier}
              draft={draft}
              ticks={ticks}
              needed={needed[tier]}
              flags={flags}
              hopeAndFear={hopeAndFear}
              multiclassSpellcast={multiclassSpellcast}
              multiclassFlag={unreadable.includes("multiclass") || uncertain.includes("multiclass")}
              onToggle={toggle}
              onTargets={setTargets}
              onMulticlass={onMulticlass}
            />
          ))}
        </div>
      )}
    </fieldset>
  );
}

function TierBox({
  tier,
  draft,
  ticks,
  needed,
  flags,
  hopeAndFear,
  multiclassSpellcast,
  multiclassFlag,
  onToggle,
  onTargets,
  onMulticlass,
}: {
  tier: Tier;
  draft: ImportDraft;
  ticks: readonly AdvancementTick[];
  needed: number;
  flags: ReadonlyMap<string, string>;
  hopeAndFear: boolean;
  multiclassSpellcast: MulticlassSpellcastMode;
  multiclassFlag: boolean;
  onToggle: (tier: Tier, option: AdvancementOption, slot: number, on: boolean) => void;
  onTargets: (tick: AdvancementTick, targets: string[]) => void;
  onMulticlass: (multiclass: MulticlassChoice | undefined) => void;
}) {
  const countId = useId();
  const ticked = picksTicked(ticks, tier);
  // A multiclass counts only with its tick (Combo Die for a Brawler multiclass).
  const access = { classId: draft.classId, multiclass: ticks.some((t) => t.option === "multiclass") ? draft.multiclass : undefined };
  // Options the tier and class offer, plus any that still carry a tick (a changed class or level), to untick them.
  const options = OPTION_ORDER.filter((o) => (tier >= OPTION_RULES[o].fromTier && offersOption(access, o)) || ticks.some((t) => t.tier === tier && t.option === o));
  const count = needed === 0 ? `Tier ${tier} opens at level ${tier === 3 ? 5 : 8}: untick these.` : `${ticked} of ${needed} picks`;

  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 rounded-xl border border-line-2 bg-[#121019] p-3" aria-describedby={countId}>
      <legend className="px-1 text-[15px] font-semibold">{TIER_TITLE[tier]}</legend>
      <p id={countId} aria-live="polite" className={cn("m-0 text-[13px]", ticked === needed ? "text-[#9fb2b6]" : "text-[#e0b84a]")}>
        {count}
        {needed > 0 ? " (two per level; Proficiency and Multiclass take both)" : ""}
      </p>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {options.map((option) => {
          const rule = OPTION_RULES[option];
          const mine = ticks.filter((t) => t.tier === tier && t.option === option).sort((a, b) => a.slot - b.slot);
          return (
            <li key={option} className="flex flex-col gap-1">
              <div className="flex items-start gap-2">
                <span className="flex flex-none gap-1 pt-0.5">
                  {Array.from({ length: rule.slots }, (_, slot) => {
                    const on = mine.some((t) => t.slot === slot);
                    const flag = on ? (flags.get(keyOf({ tier, option, slot })) ?? null) : null;
                    // A box past the tier's picks can't be ticked; a ticked one can always be unticked.
                    const full = !on && ticked + rule.cost > needed;
                    const name = `Tier ${tier}: ${OPTION_NAMES[option]}${rule.cost === 2 ? " (both picks of a level)" : rule.slots > 1 ? ` (box ${slot + 1})` : ""}`;
                    return (
                      <Box
                        key={slot}
                        name={name}
                        joined={rule.cost === 2}
                        checked={on}
                        disabled={full}
                        flag={flag}
                        countId={countId}
                        onChange={(next) => onToggle(tier, option, slot, next)}
                      />
                    );
                  })}
                </span>
                <span className="text-[13px] leading-snug text-[#c9d2cf]">{OPTION_TEXT[option]}</span>
              </div>
              {mine.map((tick) =>
                option === "traits" ? (
                  <TraitTargets key={tick.slot} tick={tick} ticks={ticks} onTargets={onTargets} flagged={flags.has(keyOf(tick))} />
                ) : option === "experiences" ? (
                  <ExperienceTargets key={tick.slot} tick={tick} experiences={draft.experiences} onTargets={onTargets} flagged={flags.has(keyOf(tick))} />
                ) : option === "multiclass" ? (
                  <MulticlassPicker key={tick.slot} draft={draft} hopeAndFear={hopeAndFear} mode={multiclassSpellcast} flagged={multiclassFlag} onMulticlass={onMulticlass} />
                ) : null,
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

/** One tick box; flagged (PS2) it is red, `aria-invalid`, and its note describes it. */
function Box({
  name,
  joined,
  checked,
  disabled,
  flag,
  countId,
  onChange,
}: {
  name: string;
  joined: boolean;
  checked: boolean;
  disabled: boolean;
  flag: string | null;
  countId: string;
  onChange: (checked: boolean) => void;
}) {
  const noteId = useId();
  return (
    <span className="flex flex-col">
      <input
        type="checkbox"
        aria-label={name}
        title={disabled ? "Every pick of this tier is ticked: untick one first." : name}
        checked={checked}
        disabled={disabled}
        aria-invalid={flag ? true : undefined}
        aria-describedby={flag ? noteId : countId}
        className={cn("size-5 cursor-pointer accent-[#4fb39c] disabled:cursor-not-allowed", joined && "w-9", flag && "rounded outline-2 outline-offset-1 outline-danger")}
        onChange={(e) => onChange(e.target.checked)}
      />
      {flag ? (
        <span id={noteId} className="sr-only">
          {flag}
        </span>
      ) : null}
    </span>
  );
}

/** A chooser panel under a tick; red with its note when the tick is flagged. */
function Panel({ label, flagged, note, children }: { label: string; flagged: boolean; note: string; children: ReactNode }) {
  const noteId = useId();
  return (
    <div
      role="group"
      aria-label={label}
      aria-describedby={noteId}
      className={cn("ml-7 flex flex-col gap-2 rounded-lg border border-line-2 p-2", flagged && "border-danger ring-1 ring-danger")}
    >
      <p id={noteId} className={cn("m-0 text-[12px]", flagged ? "text-danger" : "text-[#9fb2b6]")}>
        {note}
      </p>
      {children}
    </div>
  );
}

/** Two traits for a "traits" tick: not one another traits tick of the same tier took (both are marked this tier). */
function TraitTargets({ tick, ticks, flagged, onTargets }: { tick: AdvancementTick; ticks: readonly AdvancementTick[]; flagged: boolean; onTargets: (tick: AdvancementTick, targets: string[]) => void }) {
  const chosen = tick.targets ?? [];
  const elsewhere = ticks.filter((t) => t !== tick && t.tier === tick.tier && t.option === "traits").flatMap((t) => t.targets ?? []);
  const unsure = flagged && chosen.length < 2;
  return (
    <Panel
      label={`Traits for tier ${tick.tier}, box ${tick.slot + 1}`}
      flagged={unsure}
      note={unsure ? `Couldn't read which ones: choose two traits (${chosen.length}/2).` : `Choose the two traits this box raised (${chosen.length}/2).`}
    >
      <div className="flex flex-wrap gap-1">
        {TRAIT_IDS.map((t) => {
          const on = chosen.includes(t);
          const taken = elsewhere.includes(t);
          return (
            <button
              key={t}
              type="button"
              className={chip}
              aria-pressed={on}
              disabled={!on && (taken || chosen.length >= 2)}
              onClick={() => onTargets(tick, on ? chosen.filter((x) => x !== t) : [...chosen, t])}
            >
              {traitLabel(t)}
              {taken ? <span className="ml-1 text-[12px] text-[#9fb2b6]">(other box)</span> : null}
            </button>
          );
        })}
      </div>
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
      label={`Experiences for tier ${tick.tier}`}
      flagged={unsure}
      note={unsure ? `The sheet doesn't say which: choose the two Experiences that got +1 (${chosen.length}/2).` : `Choose the two Experiences that got +1 (${chosen.length}/2).`}
    >
      {experiences.length === 0 ? <p className="m-0 text-[13px] text-[#9fb2b6]">Add the Experiences first.</p> : null}
      <div className="flex flex-wrap gap-1">
        {experiences.map((exp, i) => {
          const id = String(i);
          const on = chosen.includes(id);
          return (
            <button key={i} type="button" className={chip} aria-pressed={on} disabled={!on && chosen.length >= 2} onClick={() => onTargets(tick, on ? chosen.filter((x) => x !== id) : [...chosen, id])}>
              {exp.name.trim() || `Experience ${i + 1}`}
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

/** Multiclass (CB 110-111), as the level-up's chooser: another class, one of its domains the class lacks, its foundation card and, when both have one, the Spellcast trait. */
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
  const ids = { cls: useId(), domain: useId(), sub: useId() };
  const sources = sourcesFor(hopeAndFear);
  const own = CLASSES.find((c) => c.id === draft.classId);
  const cls = CLASSES.find((c) => c.id === mc.classId);
  const change = (next: MulticlassChoice) => {
    setMc(next);
    onMulticlass(next.classId && next.domainId && next.subclassId ? next : undefined);
  };
  const spell = mc.subclassId ? multiclassSpellcastOption(draft.subclassId, mc.subclassId, mode) : null;
  const red = flagged && !draft.multiclass;
  return (
    <Panel
      label="Multiclass"
      flagged={red}
      note={red ? "The sheet doesn't say which class: choose the multiclass." : "The class this character multiclassed into."}
    >
      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
        <label htmlFor={ids.cls} className="flex flex-col gap-1 text-[13px] text-[#c9d2cf]">
          Multiclass class
          <select id={ids.cls} className={control} value={mc.classId} onChange={(e) => change({ classId: e.target.value, domainId: "", subclassId: "" })}>
            <option value="">Choose…</option>
            {CLASSES.filter((c) => c.id !== draft.classId && sources.includes(c.source)).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={ids.domain} className="flex flex-col gap-1 text-[13px] text-[#c9d2cf]">
          Multiclass domain
          <select id={ids.domain} className={control} value={mc.domainId} disabled={!cls} onChange={(e) => change({ ...mc, domainId: e.target.value })}>
            <option value="">Choose…</option>
            {(cls?.domains ?? [])
              .filter((d) => !own?.domains.some((x) => x === d))
              .map((d) => (
                <option key={d} value={d}>
                  {DOMAINS.find((x) => x.id === d)?.name ?? d}
                </option>
              ))}
          </select>
        </label>
        <label htmlFor={ids.sub} className="flex flex-col gap-1 text-[13px] text-[#c9d2cf]">
          Multiclass foundation card
          <select
            id={ids.sub}
            className={control}
            value={mc.subclassId}
            disabled={!cls}
            onChange={(e) => change({ classId: mc.classId, domainId: mc.domainId, subclassId: e.target.value })}
          >
            <option value="">Choose…</option>
            {SUBCLASSES.filter((s) => s.classId === mc.classId && sources.includes(s.source)).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {spell?.kind === "forced" ? (
        <p className="m-0 text-[12px] text-[#9fb2b6]">
          Without a Spellcast trait before, Spellcast Rolls use {getSubclass(mc.subclassId)?.name ?? "the new subclass"}&apos;s: {traitLabel(spell.trait)}.
        </p>
      ) : null}
      {spell?.kind === "choose" ? (
        <div role="group" aria-label="Spellcast trait for Spellcast Rolls" className="flex flex-wrap gap-1">
          {(
            [
              [spell.original, getSubclass(draft.subclassId)?.name ?? "the subclass"],
              [spell.added, getSubclass(mc.subclassId)?.name ?? "the new subclass"],
            ] as [TraitId, string][]
          ).map(([trait, from]) => (
            <button key={trait} type="button" className={chip} aria-pressed={mc.spellcastTrait === trait} onClick={() => change({ ...mc, spellcastTrait: trait })}>
              {traitLabel(trait)} <span className="text-[12px] text-[#9fb2b6]">({from})</span>
            </button>
          ))}
        </div>
      ) : null}
      {spell?.kind === "any" ? (
        <div role="group" aria-label="Spellcast trait for Spellcast Rolls" className="flex flex-wrap gap-1">
          <p className="m-0 w-full text-[12px] text-[#9fb2b6]">
            House rule (not in the books): without a Spellcast trait before, any trait may be used
            {spell.halved ? `; one other than ${getSubclass(mc.subclassId)?.name ?? "the new subclass"}'s counts half (rounded down)` : ""}.
          </p>
          {TRAIT_IDS.map((trait) => (
            <button key={trait} type="button" className={chip} aria-pressed={(mc.spellcastTrait ?? spell.added) === trait} onClick={() => change({ ...mc, spellcastTrait: trait })}>
              {traitLabel(trait)}
              {trait === spell.added ? <span className="text-[12px] text-[#9fb2b6]"> ({getSubclass(mc.subclassId)?.name ?? "the new subclass"})</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </Panel>
  );
}
