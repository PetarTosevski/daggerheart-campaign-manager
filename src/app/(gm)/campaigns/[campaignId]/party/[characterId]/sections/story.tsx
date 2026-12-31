"use client";

import "./story.css";

import { useQuery } from "convex/react";
import { useState, type ReactNode } from "react";

import { BackstoryLink } from "@/components/backstory/link";
import { useHomebrewOverlay } from "@/components/homebrew/provider";
import { LootDetail, LootPicker } from "@/components/party/inventory";
import { Label, PaperInput, PaperTextarea, Pill, SheetBox, Small, paperField } from "@/components/party/sheet-ui";
import { MAX_BAGS, MAX_COINS, MAX_HANDFULS } from "@/lib/domain/characters";
import { resolveLoot } from "@/lib/homebrew/resolve/loot";
import type { ClassDef } from "@/lib/srd";
import { cn } from "@/lib/utils";
import { useIntent } from "@/lib/use-intent";

import { api } from "../../../../../../../../convex/_generated/api";
import { Stepper } from "../fields";
import { useMotherboard, useSheet } from "../sheet-context";

// Story & Advancement boxes (board page 2): Wealth, Inventory, Character Description, Background Questions,
// Connections, and Notes (below the Level Up region).

/** Pips per coin kind: "10 handfuls to 1 bag, and 10 bags to 1 chest" (CB 104), so 9 marks; the 10th rolls over. */
const WEALTH_PIPS = MAX_HANDFULS;
/** The Ikonis module's quantum cap (`motherboardStateSchema`). */
const MAX_QUANTUM = 1_000_000;

/** One row of handful or bag pips. Tapping a pip sets the count to it; tapping the last marked one clears it. */
function CoinPips({ kind, name, value, onSet }: { kind: "gold-hand" | "gold-bag"; name: string; value: number; onSet?: (next: number) => void }) {
  return (
    <div className="st-pips" aria-hidden={onSet ? undefined : true}>
      {Array.from({ length: WEALTH_PIPS }, (_, k) => {
        const on = k < value;
        if (!onSet) return <span key={k} className={cn(kind, on && "on")} />;
        return (
          <button
            key={k}
            type="button"
            className={cn(kind, on && "on")}
            aria-label={`${name} ${k + 1} of ${WEALTH_PIPS}`}
            aria-pressed={on}
            onClick={() => onSet(k + 1 === value ? k : k + 1)}
          />
        );
      })}
    </div>
  );
}

/**
 * Motherboard's Wealth box: "gold is not used as a currency … PCs can gather scrap to trade for a currency known as
 * quantum" (CB 302). The count lives in the Ikonis module; the stepper corrects it one at a time.
 */
function QuantumWealth({ quantum }: { quantum: number }) {
  const { character, canEdit } = useSheet();
  const correct = useIntent(api.characterExtras.correctWallet);
  return (
    <SheetBox title="Wealth">
      <div className="st-wealth-head">
        <Label>Quantum</Label>
        <Stepper
          label="Quantum"
          value={quantum}
          min={0}
          max={MAX_QUANTUM}
          readOnly={!canEdit}
          onChange={(next) => void correct.fire({ characterId: character._id, correction: { quantum: next } })}
        />
      </div>
      <Small className="italic">Gold is not used in this frame. 10 quantum = 1 handful of gold; trade scrap in the Ikonis module.</Small>
      {correct.error ? (
        <Small as="p" className="st-err">
          {correct.error}
        </Small>
      ) : null}
    </SheetBox>
  );
}

export function WealthBox() {
  const { motherboard, state } = useMotherboard();
  if (motherboard) return state ? <QuantumWealth quantum={state.quantum} /> : null;
  return <GoldWealth />;
}

function GoldWealth() {
  const { sheet, canEdit, update, adjustGold, slot } = useSheet();
  // Gold coins (CB p.104, rule-switches OSC): the Coins row shows only while the campaign's rule is on; 10 roll into a handful.
  const coinsOn = useQuery(api.ruleSettings.get, { campaignId: slot.campaignId })?.modes?.goldCoins === true;
  const coins = Math.min(sheet.gold.coins ?? 0, MAX_COINS);
  // Counts stored above 9 before the CB 104 cap show as 9 until the next change clamps them.
  const g = { ...sheet.gold, handfuls: Math.min(sheet.gold.handfuls, MAX_HANDFULS), bags: Math.min(sheet.gold.bags, MAX_BAGS) };
  const set = (patch: Partial<typeof g>) => void update({ gold: { ...g, ...patch } });
  // + past 9 rolls over (a bag, or the chest); it stops only when that would need a second chest.
  const bagsFull = g.bags >= MAX_BAGS && g.chest;
  return (
    <SheetBox title="Wealth">
      {coinsOn ? (
        <div className="st-wealth-head" data-testid="gold-coins">
          <Label>Coins</Label>
          <Stepper
            label="Coins"
            value={coins}
            min={0}
            max={bagsFull && g.handfuls >= MAX_HANDFULS ? MAX_COINS : MAX_COINS + 1}
            readOnly={!canEdit}
            onChange={(next) => void adjustGold("coins", next - coins)}
          />
        </div>
      ) : null}
      <div className="st-wealth-head">
        <Label>Handfuls of coins</Label>
        <Stepper
          label="Handfuls of gold"
          value={g.handfuls}
          min={0}
          max={bagsFull ? MAX_HANDFULS : MAX_HANDFULS + 1}
          readOnly={!canEdit}
          onChange={(next) => void adjustGold("handfuls", next - g.handfuls)}
        />
      </div>
      <CoinPips kind="gold-hand" name="Handfuls" value={g.handfuls} onSet={canEdit ? (handfuls) => set({ handfuls }) : undefined} />
      <div className="st-wealth-head">
        <Label>Bags of coins</Label>
        <Stepper
          label="Bags of gold"
          value={g.bags}
          min={0}
          max={g.chest ? MAX_BAGS : MAX_BAGS + 1}
          readOnly={!canEdit}
          onChange={(next) => void adjustGold("bags", next - g.bags)}
        />
      </div>
      <CoinPips kind="gold-bag" name="Bags" value={g.bags} onSet={canEdit ? (bags) => set({ bags }) : undefined} />
      {canEdit ? (
        <button type="button" className={cn("gold-chest", g.chest && "on")} aria-pressed={g.chest} onClick={() => set({ chest: !g.chest })}>
          <span className="gc-img" aria-hidden="true" />
          <span>Chest of coins</span>
        </button>
      ) : (
        <div className={cn("gold-chest", g.chest && "on")} role="img" aria-label={g.chest ? "Has a chest of coins" : "No chest of coins"}>
          <span className="gc-img" aria-hidden="true" />
          <span aria-hidden="true">{g.chest ? "Chest of coins" : "No chest"}</span>
        </div>
      )}
    </SheetBox>
  );
}

/** The board's starting inventory line, with the class's "take either ... OR ..." items; Motherboard trades the gold for a tether (CB 301-302). */
function startingInventory(cls: ClassDef, motherboard: boolean) {
  const base = motherboard
    ? "Take a torch, 50ft of rope, basic supplies, and a Network tether (no gold: you start with 5 quantum). Then choose between a minor health potion OR a minor stamina potion."
    : "Take a torch, 50ft of rope, basic supplies, and a handful of gold. Then choose between a minor health potion OR a minor stamina potion.";
  return cls.classItems ? `${base} And either ${cls.classItems}` : base;
}

export function InventoryBox({ cls, className }: { cls: ClassDef | undefined; className?: string }) {
  const { character, sheet, canEdit, update, slot } = useSheet();
  const { motherboard } = useMotherboard();
  const overlay = useHomebrewOverlay();
  const [item, setItem] = useState("");
  const [picking, setPicking] = useState(false);
  return (
    <SheetBox title="Inventory" className={className}>
      {cls ? (
        <Small as="div" className="st-start">
          <strong>Starting inventory:</strong> {startingInventory(cls, motherboard)}
        </Small>
      ) : null}
      <ul className="st-inv" aria-label="Inventory">
        {sheet.inventory.map((x, i) => (
          <li key={x.id} className="st-inv-row">
            {x.ref === undefined ? (
              <span className={paperField.locked}>{x.name}</span>
            ) : (
              // Plan homebrew LT2: a line of the loot list shows the campaign's name, the count, its text and Use.
              <div className={paperField.locked}>
                <span>{resolveLoot(overlay, x.ref)?.name ?? x.name}</span>
                {(x.count ?? 1) > 1 ? <span> ×{x.count}</span> : null}
                <LootDetail characterId={character._id} itemId={x.id} lootRef={x.ref} canEdit={canEdit} />
              </div>
            )}
            {canEdit ? (
              <button type="button" className="st-inv-x" aria-label={`Remove ${x.name}`} onClick={() => void update({ inventory: sheet.inventory.filter((_, j) => j !== i) })}>
                ×
              </button>
            ) : null}
          </li>
        ))}
        {sheet.inventory.length === 0 ? (
          <li>
            <Small className="italic">Nothing carried.</Small>
          </li>
        ) : null}
      </ul>
      {canEdit && sheet.inventory.length < 60 ? (
        <form
          className="st-add"
          onSubmit={(e) => {
            e.preventDefault();
            const name = item.trim();
            if (!name) return;
            void update({ inventory: [...sheet.inventory, name] });
            setItem("");
          }}
        >
          <label>
            <span className="sr-only">New item</span>
            <PaperInput placeholder="Add an item" maxLength={200} value={item} onChange={(e) => setItem(e.target.value)} />
          </label>
          <Pill type="submit" variant="solid">
            Add
          </Pill>
        </form>
      ) : null}
      {canEdit ? (
        <Pill onClick={() => setPicking(true)}>{slot.isGm ? "Give from the loot list" : "Add from the loot list"}</Pill>
      ) : null}
      {picking ? <LootPicker characterId={character._id} campaignId={slot.campaignId} isGm={slot.isGm} onClose={() => setPicking(false)} /> : null}
    </SheetBox>
  );
}

/**
 * A lined paper textarea saved on blur. It shows the saved value while unfocused (CL7); after a save it keeps
 * the typed text until the live value catches up, and drops it if the save fails. Read-only viewers get text.
 */
function PaperText({
  label,
  labelClassName = "sh-lbl",
  hideLabel = false,
  value,
  maxLength,
  className,
  readOnly,
  onSave,
}: {
  label: string;
  labelClassName?: string;
  hideLabel?: boolean;
  value: string;
  maxLength: number;
  className?: string;
  readOnly: boolean;
  onSave: (next: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<{ text: string; base: string; editing: boolean } | null>(null);
  const labelEl = <span className={hideLabel ? "sr-only" : labelClassName}>{label}</span>;
  if (readOnly) {
    return (
      <div className="st-field">
        {labelEl}
        <p className={cn(paperField.textarea, "st-ro", className)}>{value || <span className="st-empty">—</span>}</p>
      </div>
    );
  }
  const shown = draft && (draft.editing || draft.base === value) ? draft.text : value;
  return (
    <label className="st-field">
      {labelEl}
      <PaperTextarea
        className={className}
        value={shown}
        maxLength={maxLength}
        onFocus={() => setDraft((d) => (d && !d.editing && d.base === value ? { ...d, editing: true } : { text: value, base: value, editing: true }))}
        onChange={(e) => {
          const text = e.target.value;
          setDraft((d) => ({ text, base: d?.base ?? value, editing: true }));
        }}
        onBlur={(e) => {
          const text = e.currentTarget.value;
          if (text === value) {
            setDraft(null);
            return;
          }
          setDraft({ text, base: draft?.base ?? value, editing: false });
          void onSave(text).then((ok) => {
            if (!ok) setDraft(null);
          });
        }}
      />
    </label>
  );
}

export function DescriptionBox({ cls }: { cls: ClassDef | undefined }) {
  const { sheet, canEdit, update } = useSheet();
  const prompts = [
    { label: "Clothes that are", text: cls?.clothes },
    { label: "Attitude like", text: cls?.attitude },
  ].filter((p) => p.text);
  return (
    <SheetBox title="Character Description">
      <Small className="italic">Choose one (or more) from each line, or make your own.</Small>
      {prompts.length > 0 ? (
        <ul className="st-prompts">
          {prompts.map((p) => (
            <li key={p.label}>
              <Label>{p.label}</Label>
              <Small className="italic">{p.text}</Small>
            </li>
          ))}
        </ul>
      ) : null}
      <PaperText label="Description" hideLabel value={sheet.description} maxLength={2000} readOnly={!canEdit} onSave={(description) => update({ description })} />
    </SheetBox>
  );
}

function QuestionList({
  title,
  intro,
  outro,
  questions,
  answers,
  field,
  children,
}: {
  title: string;
  intro: string;
  outro?: string;
  questions: readonly string[];
  answers: readonly string[];
  field: "background" | "connections";
  children?: ReactNode;
}) {
  const { canEdit, update } = useSheet();
  const count = Math.max(questions.length, answers.length);
  const save = (i: number, text: string) => {
    const next = Array.from({ length: Math.max(count, i + 1) }, (_, j) => (j === i ? text : (answers[j] ?? "")));
    return update({ [field]: next });
  };
  return (
    <SheetBox title={title}>
      <Small className="italic">{intro}</Small>
      {count === 0 ? <Small as="p">No questions for this class.</Small> : null}
      {Array.from({ length: count }, (_, i) => (
        <PaperText
          key={i}
          label={questions[i] ?? `Your own question ${i + 1}`}
          labelClassName="st-q"
          className="st-q-ta"
          value={answers[i] ?? ""}
          maxLength={2000}
          readOnly={!canEdit}
          onSave={(text) => save(i, text)}
        />
      ))}
      {outro ? <Small className="italic">{outro}</Small> : null}
      {children}
    </SheetBox>
  );
}

export function BackgroundBox({ cls }: { cls: ClassDef | undefined }) {
  const { character, sheet } = useSheet();
  return (
    <QuestionList
      title="Background Questions"
      intro="Answer the following background questions or make your own."
      outro="Then work with the GM to generate two starting Experiences for your character."
      questions={cls?.backgroundQuestions ?? []}
      answers={sheet.background}
      field="background"
    >
      {character.mine ? <BackstoryLink about={character._id} /> : null}
    </QuestionList>
  );
}

export function ConnectionsBox({ cls }: { cls: ClassDef | undefined }) {
  const { sheet } = useSheet();
  return (
    <QuestionList
      title="Connections"
      intro="After sharing your characters, ask any of these questions to the others in your party or make your own."
      questions={cls?.connectionQuestions ?? []}
      answers={sheet.connections}
      field="connections"
    />
  );
}

export function NotesBox() {
  const { sheet, canEdit, update } = useSheet();
  return (
    <SheetBox title="Notes">
      <PaperText label="Notes" hideLabel className="st-notes" value={sheet.notes} maxLength={10000} readOnly={!canEdit} onSave={(notes) => update({ notes })} />
    </SheetBox>
  );
}
