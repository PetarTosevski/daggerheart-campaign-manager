"use client";

// The Homebrew page's items (plan homebrew HB13): weapons, armor, and loot items and consumables. The GM copies a book
// item (weapons and armor from the equipment lists, loot and consumables from the LT1 list), replacing the original
// in the campaign or beside it, or makes one from scratch; changes every printed field and the feature line; gives it
// effects (HB11's effect editor on one feature entry, loaded with next/dynamic); switches the mode; archives and
// restores it; brings back one of the last 10 versions; sees who equips or carries it. Every write names the version
// it was based on (HOMEBREW_CHANGED on a stale screen) and sends one field (rule 12): "Save item details" sends each
// changed field in turn. Edits apply at once: characters keep the item equipped and read the new version.
//
// Unsaved edits are overrides over the live entry (never copied from it), so another GM's save shows at once wherever
// nothing is being typed (rule 13).

import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";
import { weaponDamageProblem } from "@/lib/equipment-rules";
import { homebrewId } from "@/lib/homebrew/ids";
import type { HomebrewItemKind, HomebrewMode } from "@/lib/homebrew/types";
import { TRAIT_IDS } from "@/lib/srd/types";
import { useIntent } from "@/lib/use-intent";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { MODE_LABEL, field, panel } from "../cards";
import { useHomebrewOverlay } from "../provider";
import { bookItems, printedBonusNote } from "./list";

type Entry = FunctionReturnType<typeof api.homebrewItems.list>["items"][number];
type NewItemArg = FunctionArgs<typeof api.homebrewItems.createNew>["item"];
type Change = FunctionArgs<typeof api.homebrewItems.update>["change"];

const labelClass = "flex flex-col gap-1 text-[14px] text-[#c9d2cf]";
const MATCHES_SHOWN = 8;

export const ITEM_KINDS: readonly { id: HomebrewItemKind; label: string; noun: string }[] = [
  { id: "weapon", label: "Weapons", noun: "weapon" },
  { id: "armor", label: "Armor", noun: "armor" },
  { id: "loot", label: "Loot and consumables", noun: "loot item or consumable" },
];

const SLOTS = [
  { id: "primary", label: "Primary" },
  { id: "secondary", label: "Secondary" },
] as const;
const CATEGORIES = [
  { id: "physical", label: "Physical" },
  { id: "magic", label: "Magic" },
] as const;
const TRAITS = [...TRAIT_IDS.map((t) => ({ id: t, label: t[0]!.toUpperCase() + t.slice(1) })), { id: "choice", label: "Trait of your choice" }] as const;
const RANGES = ["Melee", "Very Close", "Close", "Far", "Very Far"].map((r) => ({ id: r, label: r }));
const DAMAGE_TYPES = [
  { id: "physical", label: "Physical" },
  { id: "magic", label: "Magic" },
  { id: "either", label: "Physical or magic" },
] as const;
const BURDENS = [
  { id: "one-handed", label: "One-handed" },
  { id: "two-handed", label: "Two-handed" },
  { id: "barehanded", label: "Barehanded" },
] as const;
const TIERS = ["1", "2", "3", "4"].map((t) => ({ id: t, label: `Tier ${t}` }));
const LOOT_KINDS = [
  { id: "item", label: "Loot item" },
  { id: "consumable", label: "Consumable" },
] as const;

function EffectsLoading() {
  return (
    <p role="status" className="m-0 text-[14px] text-[#c9d2cf]">
      Loading the effect editor…
    </p>
  );
}

// HB11's effect editor carries the descriptor and zod; it loads when an item opens, never with the page.
const ItemEffectsPanel = dynamic(() => import("./effects").then((m) => m.ItemEffectsPanel), { loading: EffectsLoading });

function Alert({ message }: { message: string | null | undefined }) {
  return message ? (
    <p role="alert" className="m-0 text-[14px] text-[#f0a8a0]">
      {message}
    </p>
  ) : null;
}

/** A GM write (not keyed: it names the version it was based on) with its error kept for an alert. */
function useWrite<M extends FunctionReference<"mutation">>(mutation: M) {
  const run = useMutation(mutation);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function fire(args: FunctionArgs<M>): Promise<{ version: number } | null> {
    setError(null);
    setPending(true);
    try {
      return (await (run as unknown as (a: FunctionArgs<M>) => Promise<{ version: number }>)(args)) ?? null;
    } catch (e) {
      setError(errorMessage(e));
      return null;
    } finally {
      setPending(false);
    }
  }
  return { fire, error, pending };
}

function KindPicker({ kind, onChange, label }: { kind: HomebrewItemKind; onChange: (kind: HomebrewItemKind) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {ITEM_KINDS.map((k) => (
        <BrandButton key={k.id} variant="neutral" size="sm" aria-pressed={kind === k.id} onClick={() => onChange(k.id)}>
          {k.label}
        </BrandButton>
      ))}
    </div>
  );
}

/** Find a book item by name and copy it, replacing the original in this campaign or beside it. */
export function CopyItem({ campaignId, onCopied }: { campaignId: Id<"campaigns">; onCopied: (id: Id<"homebrewItems">) => void }) {
  const create = useIntent(api.homebrewItems.create);
  const overlay = useHomebrewOverlay();
  const [kind, setKind] = useState<HomebrewItemKind>("weapon");
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<HomebrewMode>("replace");
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q === "") return [];
    return bookItems(kind, overlay)
      .filter((i) => i.name.toLowerCase().includes(q) || i.replaces?.toLowerCase().includes(q))
      .slice(0, MATCHES_SHOWN);
  }, [search, kind, overlay]);

  async function copy(basedOn: string) {
    const made = await create.fire({ campaignId, kind, basedOn, mode });
    if (made) {
      setSearch("");
      onCopied(made.entryId);
    }
  }

  return (
    <section className={panel} aria-labelledby="hb-copy-item-title">
      <h2 id="hb-copy-item-title" className="m-0 text-[18px] font-semibold text-parchment">
        Copy an item
      </h2>
      <KindPicker kind={kind} onChange={setKind} label="Kind of item to copy" />
      <label className={labelClass}>
        Find an item
        <input type="search" className={field} value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <div role="group" aria-label="The copy" className="flex flex-wrap gap-2">
        {(["replace", "beside"] as const).map((m) => (
          <BrandButton key={m} variant="neutral" size="sm" aria-pressed={mode === m} onClick={() => setMode(m)}>
            {m === "replace" ? "Replaces the original" : "Sits beside it"}
          </BrandButton>
        ))}
      </div>
      {matches.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Matching items">
          {matches.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-2 text-[15px]">
              <span>
                {i.name}{" "}
                <span className="text-[12px] text-[#9fb0ab]">
                  {i.detail}
                  {i.replaces ? ` · Homebrew, replaces ${i.replaces}` : ""}
                </span>
              </span>
              <BrandButton variant="confirm" size="sm" disabled={create.pending} aria-label={`Copy ${i.replaces ?? i.name}`} onClick={() => void copy(i.id)}>
                Copy
              </BrandButton>
            </li>
          ))}
        </ul>
      ) : null}
      <Alert message={create.error} />
    </section>
  );
}

/** The printed fields as the forms edit them: text for every input (numbers as typed). */
type Form = Record<string, string>;

const BLANK: Record<HomebrewItemKind, Form> = {
  weapon: { name: "", slot: "primary", category: "physical", tier: "1", trait: "agility", range: "Melee", damage: "d8 phy", damageType: "physical", burden: "one-handed", featureName: "", featureText: "" },
  armor: { name: "", tier: "1", major: "5", severe: "11", baseScore: "3", featureName: "", featureText: "" },
  loot: { name: "", lootKind: "item", text: "" },
};

function formOf(entry: Entry): Form {
  switch (entry.kind) {
    case "weapon":
      return {
        name: entry.name,
        slot: entry.slot,
        category: entry.category,
        tier: String(entry.tier),
        trait: entry.trait,
        range: entry.range,
        damage: entry.damage,
        damageType: entry.damageType,
        burden: entry.burden,
        featureName: entry.feature?.name ?? "",
        featureText: entry.feature?.text ?? "",
      };
    case "armor":
      return {
        name: entry.name,
        tier: String(entry.tier),
        major: String(entry.baseThresholds.major),
        severe: String(entry.baseThresholds.severe),
        baseScore: String(entry.baseScore),
        featureName: entry.feature?.name ?? "",
        featureText: entry.feature?.text ?? "",
      };
    case "loot":
      return { name: entry.name, lootKind: entry.lootKind, text: entry.text };
  }
}

/** A whole number from typed text, or NaN (the server names the allowed range). */
const wholeNumber = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
const tierOf = (text: string) => Number(text) as 1 | 2 | 3 | 4;
const featureOf = (form: Form) => (form.featureName!.trim() === "" && form.featureText!.trim() === "" ? null : { name: form.featureName!, text: form.featureText! });

/** The item `createNew` takes, from a filled form. */
function itemOf(kind: HomebrewItemKind, form: Form): NewItemArg {
  switch (kind) {
    case "weapon":
      return {
        kind,
        name: form.name!,
        slot: form.slot as "primary" | "secondary",
        category: form.category as "physical" | "magic",
        tier: tierOf(form.tier!),
        trait: form.trait as Extract<NewItemArg, { kind: "weapon" }>["trait"],
        range: form.range as Extract<NewItemArg, { kind: "weapon" }>["range"],
        damage: form.damage!,
        damageType: form.damageType as "physical" | "magic" | "either",
        burden: form.burden as "one-handed" | "two-handed" | "barehanded",
        feature: featureOf(form),
      };
    case "armor":
      return { kind, name: form.name!, tier: tierOf(form.tier!), baseThresholds: { major: wholeNumber(form.major!), severe: wholeNumber(form.severe!) }, baseScore: wholeNumber(form.baseScore!), feature: featureOf(form) };
    case "loot":
      return { kind, name: form.name!, lootKind: form.lootKind as "item" | "consumable", text: form.text! };
  }
}

function Select({ label, value, options, readOnly, onChange }: { label: string; value: string; options: readonly { id: string; label: string }[]; readOnly: boolean; onChange: (v: string) => void }) {
  return (
    <label className={labelClass}>
      {label}
      <select className={field} value={value} disabled={readOnly} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function NumberInput({ label, value, min, max, readOnly, onChange }: { label: string; value: string; min: number; max: number; readOnly: boolean; onChange: (v: string) => void }) {
  return (
    <label className={labelClass}>
      {label}
      <input className={field} type="number" inputMode="numeric" min={min} max={max} step={1} value={value} readOnly={readOnly} required onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** Every printed field of one kind (the feature line of weapons and armor included). */
function PrintedFields({ kind, value, onChange, readOnly = false }: { kind: HomebrewItemKind; value: Form; onChange: (patch: Form) => void; readOnly?: boolean }) {
  const set = (key: string) => (v: string) => onChange({ [key]: v });
  const damageProblem = kind === "weapon" ? weaponDamageProblem(value.damage ?? "") : null;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className={`${labelClass} sm:col-span-2`}>
        Name
        <input className={field} value={value.name} readOnly={readOnly} required onChange={(e) => set("name")(e.target.value)} />
      </label>
      {kind === "weapon" ? (
        <>
          <Select label="Slot" value={value.slot!} options={SLOTS} readOnly={readOnly} onChange={set("slot")} />
          <Select label="Tier" value={value.tier!} options={TIERS} readOnly={readOnly} onChange={set("tier")} />
          <Select label="Category" value={value.category!} options={CATEGORIES} readOnly={readOnly} onChange={set("category")} />
          <Select label="Trait" value={value.trait!} options={TRAITS} readOnly={readOnly} onChange={set("trait")} />
          <Select label="Range" value={value.range!} options={RANGES} readOnly={readOnly} onChange={set("range")} />
          <Select label="Burden" value={value.burden!} options={BURDENS} readOnly={readOnly} onChange={set("burden")} />
          <label className={labelClass}>
            Damage
            <input
              className={field}
              value={value.damage}
              readOnly={readOnly}
              required
              aria-invalid={damageProblem !== null}
              aria-describedby={damageProblem ? "hb-item-damage-problem" : undefined}
              onChange={(e) => set("damage")(e.target.value)}
            />
            {damageProblem ? (
              <span id="hb-item-damage-problem" className="text-[13px] text-[#f0a8a0]">
                {damageProblem}
              </span>
            ) : null}
          </label>
          <Select label="Damage type" value={value.damageType!} options={DAMAGE_TYPES} readOnly={readOnly} onChange={set("damageType")} />
        </>
      ) : null}
      {kind === "armor" ? (
        <>
          <Select label="Tier" value={value.tier!} options={TIERS} readOnly={readOnly} onChange={set("tier")} />
          <NumberInput label="Base Armor Score" value={value.baseScore!} min={0} max={12} readOnly={readOnly} onChange={set("baseScore")} />
          <NumberInput label="Major threshold" value={value.major!} min={1} max={99} readOnly={readOnly} onChange={set("major")} />
          <NumberInput label="Severe threshold" value={value.severe!} min={1} max={99} readOnly={readOnly} onChange={set("severe")} />
        </>
      ) : null}
      {kind === "loot" ? (
        <>
          <Select label="Kind" value={value.lootKind!} options={LOOT_KINDS} readOnly={readOnly} onChange={set("lootKind")} />
          <label className={`${labelClass} sm:col-span-2`}>
            Text
            <textarea className={field} rows={4} value={value.text} readOnly={readOnly} required onChange={(e) => set("text")(e.target.value)} />
          </label>
        </>
      ) : (
        <>
          <label className={labelClass}>
            Feature name
            <input className={field} value={value.featureName} readOnly={readOnly} onChange={(e) => set("featureName")(e.target.value)} />
          </label>
          <label className={`${labelClass} sm:col-span-2`}>
            Feature text
            <textarea className={field} rows={3} value={value.featureText} readOnly={readOnly} onChange={(e) => set("featureText")(e.target.value)} />
          </label>
        </>
      )}
    </div>
  );
}

/** An item from scratch: every printed field of its kind. It sits beside the book and has no effects until given some. */
export function NewItem({ campaignId, onCreated }: { campaignId: Id<"campaigns">; onCreated: (id: Id<"homebrewItems">) => void }) {
  const create = useIntent(api.homebrewItems.createNew);
  const [kind, setKind] = useState<HomebrewItemKind>("weapon");
  const [edits, setEdits] = useState<Form>({});
  const form = { ...BLANK[kind], ...edits };
  const complete = form.name!.trim() !== "" && (kind !== "loot" || form.text!.trim() !== "");

  async function make() {
    const made = await create.fire({ campaignId, item: itemOf(kind, form) });
    if (made) {
      setEdits({});
      onCreated(made.entryId);
    }
  }

  return (
    <section className={panel} aria-labelledby="hb-new-item-title">
      <h2 id="hb-new-item-title" className="m-0 text-[18px] font-semibold text-parchment">
        New item
      </h2>
      <KindPicker
        kind={kind}
        label="Kind of new item"
        onChange={(k) => {
          setKind(k);
          setEdits({});
        }}
      />
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <PrintedFields kind={kind} value={form} onChange={(patch) => setEdits((e) => ({ ...e, ...patch }))} />
        <BrandButton type="submit" variant="confirm" size="sm" className="self-start" disabled={!complete || create.pending}>
          Create item
        </BrandButton>
      </form>
      <Alert message={create.error} />
    </section>
  );
}

/** One item's editor: finds the entry in the GM's item list (live) and shows it. */
export function ItemEditor({ campaignId, entryId, readOnly }: { campaignId: Id<"campaigns">; entryId: Id<"homebrewItems">; readOnly: boolean }) {
  const data = useQuery(api.homebrewItems.list, { campaignId });
  if (data === undefined) {
    return (
      <p role="status" className="m-0 text-[#c9d2cf]">
        Loading the item…
      </p>
    );
  }
  const entry = data.items.find((i) => i._id === entryId);
  if (entry === undefined) return <p className="m-0 text-[#c9d2cf]">This item is no longer in the campaign.</p>;
  return <Editor campaignId={campaignId} entry={entry} readOnly={readOnly} />;
}

/** The changes "Save item details" sends for the edited form keys, in order (thresholds and the feature line as one each). */
function changesOf(form: Form, keys: readonly string[]): Change[] {
  const out: Change[] = [];
  const done = new Set<string>();
  for (const key of keys) {
    if (key === "major" || key === "severe") {
      if (done.has("thresholds")) continue;
      done.add("thresholds");
      out.push({ field: "baseThresholds", value: { major: wholeNumber(form.major!), severe: wholeNumber(form.severe!) } });
    } else if (key === "featureName" || key === "featureText") {
      if (done.has("feature")) continue;
      done.add("feature");
      out.push({ field: "feature", value: featureOf(form) });
    } else if (key === "tier") out.push({ field: "tier", value: tierOf(form.tier!) });
    else if (key === "baseScore") out.push({ field: "baseScore", value: wholeNumber(form.baseScore!) });
    else out.push({ field: key, value: form[key] } as Change);
  }
  return out;
}

/**
 * The editor. Unsaved values are overrides over the live entry (`edits`; the effect editor keeps its own draft),
 * cleared once saved. Keyed by the caller on the entry's id (never on its content).
 */
function Editor({ campaignId, entry, readOnly }: { campaignId: Id<"campaigns">; entry: Entry; readOnly: boolean }) {
  const update = useWrite(api.homebrewItems.update);
  const setMode = useWrite(api.homebrewItems.setMode);
  const archive = useWrite(api.homebrewItems.archive);
  const restore = useWrite(api.homebrewItems.restore);
  const [edits, setEdits] = useState<Form>({});
  const archived = entry.archivedAt !== undefined;
  const base = { campaignId, entryId: entry._id, version: entry.version };
  const busy = update.pending || setMode.pending || archive.pending || restore.pending;
  const error = update.error ?? setMode.error ?? archive.error ?? restore.error;
  const saved = formOf(entry);
  const form = { ...saved, ...edits };
  const changed = Object.keys(edits).filter((k) => edits[k] !== saved[k]);
  const noun = ITEM_KINDS.find((k) => k.id === entry.kind)!.noun;
  const note = entry.kind === "loot" ? null : printedBonusNote(entry.feature?.text, entry);

  /** Sends each changed field in turn, each based on the version the previous one wrote. */
  async function saveDetails() {
    let version = entry.version;
    for (const change of changesOf(form, changed)) {
      const out = await update.fire({ campaignId, entryId: entry._id, version, change });
      if (out === null) return;
      version = out.version;
    }
    setEdits({});
  }

  async function saveEffects(value: string): Promise<boolean> {
    return (await update.fire({ ...base, change: { field: "effects", value } })) !== null;
  }

  return (
    <section className={panel} aria-labelledby="hb-item-edit-title" data-testid="homebrew-item-editor">
      <h2 id="hb-item-edit-title" className="m-0 text-[20px] font-semibold text-parchment">
        {entry.name}
      </h2>
      <p className="m-0 text-[14px] text-[#c9d2cf]">
        {archived ? "Archived: characters who hold it keep it." : entry.basedOn === undefined ? `New ${noun}, beside the book` : MODE_LABEL[entry.mode]} · Version {entry.version}
      </p>
      {readOnly ? null : (
        <div className="flex flex-wrap gap-2">
          {entry.basedOn === undefined
            ? null
            : (["replace", "beside"] as const).map((m) => (
                <BrandButton key={m} variant="neutral" size="sm" aria-pressed={entry.mode === m} disabled={busy || entry.mode === m} onClick={() => void setMode.fire({ ...base, mode: m })}>
                  {m === "replace" ? "Replace the original" : "Sit beside it"}
                </BrandButton>
              ))}
          {archived ? (
            <BrandButton variant="neutral" size="sm" disabled={busy} onClick={() => void restore.fire(base)}>
              Restore
            </BrandButton>
          ) : (
            <BrandButton variant="danger" size="sm" disabled={busy} onClick={() => void archive.fire(base)}>
              Archive
            </BrandButton>
          )}
        </div>
      )}
      <Alert message={error} />
      <Holders campaignId={campaignId} entryId={entry._id} />
      <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
        <legend className="mb-2 p-0 text-[16px] font-semibold text-parchment">Item details</legend>
        <PrintedFields kind={entry.kind} value={form} readOnly={readOnly} onChange={(patch) => setEdits((e) => ({ ...e, ...patch }))} />
        {readOnly ? null : (
          <BrandButton variant="confirm" size="sm" className="self-start" disabled={busy || changed.length === 0} onClick={() => void saveDetails()}>
            Save item details
          </BrandButton>
        )}
      </fieldset>
      {note ? (
        <p className="m-0 rounded-lg border border-[#e0b96a]/40 px-3 py-2 text-[14px] text-[#f2d79b]" data-testid="homebrew-item-bonus-note">
          {note}
        </p>
      ) : null}
      {entry.effects === undefined ? <p className="m-0 text-[13px] text-[#9fb0ab]">No effects: the item shows its text and runs nothing.</p> : null}
      <ItemEffectsPanel text={entry.effects} itemId={homebrewId(entry.key)} readOnly={readOnly} busy={busy} onSave={saveEffects} />
      <Versions campaignId={campaignId} entry={entry} readOnly={readOnly} />
    </section>
  );
}

/** Which characters equip or carry the item (under its own id, or its original's while it replaces it). */
function Holders({ campaignId, entryId }: { campaignId: Id<"campaigns">; entryId: Id<"homebrewItems"> }) {
  const holders = useQuery(api.homebrewItems.holders, { campaignId, entryId });
  return (
    <p className="m-0 text-[14px] text-[#c9d2cf]" data-testid="homebrew-item-holders">
      {holders === undefined
        ? "Looking for characters who hold it…"
        : holders.length === 0
          ? "No character holds this item."
          : `Held by ${holders.map((h) => h.name).join(", ")}.`}
    </p>
  );
}

const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The last 10 versions; Restore brings one back as a new version (the current one is kept too). */
function Versions({ campaignId, entry, readOnly }: { campaignId: Id<"campaigns">; entry: Entry; readOnly: boolean }) {
  const revisions = useQuery(api.homebrewItems.revisions, { campaignId, entryId: entry._id });
  const restore = useWrite(api.homebrewItems.restoreVersion);
  return (
    <section className="flex flex-col gap-2" aria-labelledby="hb-item-versions-title">
      <h3 id="hb-item-versions-title" className="m-0 text-[16px] font-semibold text-parchment">
        Earlier versions
      </h3>
      {revisions === undefined ? (
        <p role="status" className="m-0 text-[14px] text-[#c9d2cf]">
          Loading versions…
        </p>
      ) : revisions.length === 0 ? (
        <p className="m-0 text-[14px] text-[#c9d2cf]">No earlier versions yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Earlier versions">
          {revisions.map((r) => (
            <li key={r.version} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 px-3 py-2 text-[14px]">
              <span>
                Version {r.version} · {when(r.createdAt)} · {r.name}, {r.detail}
                {r.hasEffects ? "" : ", no effects"}
              </span>
              {readOnly ? null : (
                <BrandButton
                  variant="neutral"
                  size="sm"
                  disabled={restore.pending}
                  aria-label={`Restore version ${r.version}`}
                  onClick={() => void restore.fire({ campaignId, entryId: entry._id, version: entry.version, revision: r.version })}
                >
                  Restore
                </BrandButton>
              )}
            </li>
          ))}
        </ul>
      )}
      <Alert message={restore.error} />
    </section>
  );
}
