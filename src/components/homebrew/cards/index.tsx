"use client";

// The Homebrew page's domain cards (plan homebrew HB3, completed by HB6): copy an SRD card into the campaign, replacing
// the original there or beside it, or make one from scratch; change every printed field (name, domain, level, type,
// Recall Cost, text) and its effects (JSON text, checked on the server by HB2's validator; the full effect editor is
// HB11); switch the mode; archive and restore; bring back one of the last 10 versions; see who holds it. Each write
// names the version it was based on, so a stale screen gets HOMEBREW_CHANGED instead of overwriting someone else's
// edit, and sends one field (rule 12): "Save card details" sends each changed field in turn.
//
// Unsaved edits are kept as overrides over the live entry (never copied from it), so a restore or another GM's save
// shows at once wherever nothing is being typed.

import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReference } from "convex/server";
import { useMemo, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";
import type { HomebrewMode } from "@/lib/homebrew/types";
import { DOMAIN_CARDS, DOMAINS } from "@/lib/srd/domain-cards";
import type { DomainCardType, DomainId } from "@/lib/srd/types";
import { useIntent } from "@/lib/use-intent";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";

type Entry = Omit<Doc<"homebrewCards">, "campaignId">;

export const MODE_LABEL: Record<HomebrewMode, string> = { replace: "Replaces the original", beside: "Beside the original" };
const MATCHES_SHOWN = 8;
const TYPES: readonly { id: DomainCardType; label: string }[] = [
  { id: "ability", label: "Ability" },
  { id: "spell", label: "Spell" },
  { id: "grimoire", label: "Grimoire" },
];

export const panel = "flex flex-col gap-3 rounded-[14px] border border-white/10 bg-black/35 p-4 backdrop-blur-sm";
export const field = "w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-[15px] text-[#e6ecea]";
const labelClass = "flex flex-col gap-1 text-[14px] text-[#c9d2cf]";

const nameOf = (id: string | undefined) => (id === undefined ? undefined : DOMAIN_CARDS.find((c) => c.id === id)?.name);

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

/** Find an SRD card by name and copy it, replacing the original in this campaign or beside it. */
export function CopyCard({ campaignId, onCopied }: { campaignId: Id<"campaigns">; onCopied: (id: Id<"homebrewCards">) => void }) {
  const create = useIntent(api.homebrewCards.create);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<HomebrewMode>("replace");
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q === "" ? [] : DOMAIN_CARDS.filter((c) => c.name.toLowerCase().includes(q)).slice(0, MATCHES_SHOWN);
  }, [search]);

  async function copy(basedOn: string) {
    const made = await create.fire({ campaignId, basedOn, mode });
    if (made) {
      setSearch("");
      onCopied(made.entryId);
    }
  }

  return (
    <section className={panel} aria-labelledby="hb-copy-title">
      <h2 id="hb-copy-title" className="m-0 text-[18px] font-semibold text-parchment">
        Copy a domain card
      </h2>
      <label className={labelClass}>
        Find a card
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
        <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Matching cards">
          {matches.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 text-[15px]">
              <span>
                {c.name} <span className="text-[12px] text-[#9fb0ab]">Level {c.level}</span>
              </span>
              <BrandButton variant="confirm" size="sm" disabled={create.pending} aria-label={`Copy ${c.name}`} onClick={() => void copy(c.id)}>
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

/** The printed fields of a card, as the forms edit them (numbers as typed text). */
type Printed = { name: string; domain: DomainId; level: string; type: DomainCardType; recallCost: string };
const BLANK: Printed = { name: "", domain: "arcana", level: "1", type: "ability", recallCost: "0" };

/** Name, domain, level, type and Recall Cost inputs. */
function PrintedFields({ value, onChange, readOnly = false }: { value: Printed; onChange: (patch: Partial<Printed>) => void; readOnly?: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className={`${labelClass} sm:col-span-2`}>
        Name
        <input className={field} value={value.name} readOnly={readOnly} required onChange={(e) => onChange({ name: e.target.value })} />
      </label>
      <label className={labelClass}>
        Domain
        <select className={field} value={value.domain} disabled={readOnly} onChange={(e) => onChange({ domain: e.target.value as DomainId })}>
          {DOMAINS.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <label className={labelClass}>
        Type
        <select className={field} value={value.type} disabled={readOnly} onChange={(e) => onChange({ type: e.target.value as DomainCardType })}>
          {TYPES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <label className={labelClass}>
        Level
        <input className={field} type="number" inputMode="numeric" min={1} max={10} step={1} value={value.level} readOnly={readOnly} required onChange={(e) => onChange({ level: e.target.value })} />
      </label>
      <label className={labelClass}>
        Recall Cost
        <input className={field} type="number" inputMode="numeric" min={0} max={10} step={1} value={value.recallCost} readOnly={readOnly} required onChange={(e) => onChange({ recallCost: e.target.value })} />
      </label>
    </div>
  );
}

/** A whole number from typed text, or NaN (the server names the allowed range). */
const wholeNumber = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));

/**
 * A card from scratch: name, domain, level, type, Recall Cost and text are all needed. It sits beside the book (there
 * is no original) and has no effect data: it shows its text and counts as out of combat.
 */
export function NewCard({ campaignId, onCreated }: { campaignId: Id<"campaigns">; onCreated: (id: Id<"homebrewCards">) => void }) {
  const create = useIntent(api.homebrewCards.createNew);
  const [printed, setPrinted] = useState<Printed>(BLANK);
  const [text, setText] = useState("");
  const complete = printed.name.trim() !== "" && text.trim() !== "" && printed.level.trim() !== "" && printed.recallCost.trim() !== "";

  async function make() {
    const made = await create.fire({
      campaignId,
      name: printed.name,
      domain: printed.domain,
      level: wholeNumber(printed.level),
      type: printed.type,
      recallCost: wholeNumber(printed.recallCost),
      text,
    });
    if (made) {
      setPrinted(BLANK);
      setText("");
      onCreated(made.entryId);
    }
  }

  return (
    <section className={panel} aria-labelledby="hb-new-title">
      <h2 id="hb-new-title" className="m-0 text-[18px] font-semibold text-parchment">
        New domain card
      </h2>
      <p className="m-0 text-[14px] text-[#c9d2cf]">A new card sits beside the book&apos;s. Without effects it shows its text and is used out of combat.</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <PrintedFields value={printed} onChange={(patch) => setPrinted((p) => ({ ...p, ...patch }))} />
        <label className={labelClass}>
          Text
          <textarea className={field} rows={4} value={text} required onChange={(e) => setText(e.target.value)} />
        </label>
        <BrandButton type="submit" variant="confirm" size="sm" className="self-start" disabled={!complete || create.pending}>
          Create card
        </BrandButton>
      </form>
      <Alert message={create.error} />
    </section>
  );
}

/** The effects text as the editor shows it: indented JSON (the stored text is compact). */
function pretty(text: string | undefined): string {
  if (text === undefined) return "";
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** Compact JSON when the text parses (smaller rows); the text as typed otherwise, for the server to name the problem. */
function compact(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return text;
  }
}

const printedOf = (entry: Entry): Printed => ({ name: entry.name, domain: entry.domain, level: String(entry.level), type: entry.type, recallCost: String(entry.recallCost) });

/** One card's editor: finds the entry in the GM's card list (live) and shows it. */
export function CardEditor({ campaignId, entryId, readOnly }: { campaignId: Id<"campaigns">; entryId: Id<"homebrewCards">; readOnly: boolean }) {
  const data = useQuery(api.homebrewCards.list, { campaignId });
  if (data === undefined) {
    return (
      <p role="status" className="m-0 text-[#c9d2cf]">
        Loading the card…
      </p>
    );
  }
  const entry = data.cards.find((c) => c._id === entryId);
  if (entry === undefined) return <p className="m-0 text-[#c9d2cf]">This card is no longer in the campaign.</p>;
  return <Editor campaignId={campaignId} entry={entry} readOnly={readOnly} />;
}

/**
 * The editor. Unsaved values are overrides over the live entry (`edits`, `text`, `effects`: null = not edited), cleared
 * once saved. Keyed by the caller on the entry's id (never on its content).
 */
function Editor({ campaignId, entry, readOnly }: { campaignId: Id<"campaigns">; entry: Entry; readOnly: boolean }) {
  const update = useWrite(api.homebrewCards.update);
  const setMode = useWrite(api.homebrewCards.setMode);
  const archive = useWrite(api.homebrewCards.archive);
  const restore = useWrite(api.homebrewCards.restore);
  const [edits, setEdits] = useState<Partial<Printed>>({});
  const [text, setText] = useState<string | null>(null);
  const [effects, setEffects] = useState<string | null>(null);
  const archived = entry.archivedAt !== undefined;
  const original = nameOf(entry.basedOn);
  const base = { campaignId, entryId: entry._id, version: entry.version };
  const busy = update.pending || setMode.pending || archive.pending || restore.pending;
  const error = update.error ?? setMode.error ?? archive.error ?? restore.error;
  const saved = printedOf(entry);
  const printed = { ...saved, ...edits };
  const changed = (Object.keys(edits) as (keyof Printed)[]).filter((k) => edits[k] !== saved[k]);

  /** Sends each changed printed field in turn, each based on the version the previous one wrote. */
  async function saveDetails() {
    let version = entry.version;
    for (const key of changed) {
      const value = printed[key];
      const change =
        key === "level" || key === "recallCost"
          ? { field: key, value: wholeNumber(value) }
          : key === "domain"
            ? { field: key, value: value as DomainId }
            : key === "type"
              ? { field: key, value: value as DomainCardType }
              : { field: key, value };
      const out = await update.fire({ campaignId, entryId: entry._id, version, change });
      if (out === null) return;
      version = out.version;
      setEdits((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== key)) as Partial<Printed>);
    }
  }

  async function saveText(value: string) {
    if ((await update.fire({ ...base, change: { field: "text", value } })) !== null) setText(null);
  }

  async function saveEffects(value: string) {
    if ((await update.fire({ ...base, change: { field: "effects", value: compact(value) } })) !== null) setEffects(null);
  }

  return (
    <section className={panel} aria-labelledby="hb-edit-title" data-testid="homebrew-card-editor">
      <h2 id="hb-edit-title" className="m-0 text-[20px] font-semibold text-parchment">
        {entry.name}
      </h2>
      <p className="m-0 text-[14px] text-[#c9d2cf]">
        {archived ? "Archived: characters who hold it keep it." : entry.basedOn === undefined ? "New card, beside the book" : MODE_LABEL[entry.mode]}
        {original ? ` (${original})` : ""} · Version {entry.version}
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
        <legend className="mb-2 p-0 text-[16px] font-semibold text-parchment">Card details</legend>
        <PrintedFields value={printed} readOnly={readOnly} onChange={(patch) => setEdits((e) => ({ ...e, ...patch }))} />
        {readOnly ? null : (
          <BrandButton variant="confirm" size="sm" className="self-start" disabled={busy || changed.length === 0} onClick={() => void saveDetails()}>
            Save card details
          </BrandButton>
        )}
      </fieldset>
      <label className={labelClass}>
        Card text
        <textarea className={field} rows={6} value={text ?? entry.text} readOnly={readOnly} onChange={(e) => setText(e.target.value)} />
      </label>
      {readOnly ? null : (
        <BrandButton variant="confirm" size="sm" className="self-start" disabled={busy || text === null || text === entry.text} onClick={() => text !== null && void saveText(text)}>
          Save text
        </BrandButton>
      )}
      <label className={labelClass}>
        Effects (JSON)
        <textarea
          className={`${field} font-mono text-[13px]`}
          rows={16}
          spellCheck={false}
          value={effects ?? pretty(entry.effects)}
          readOnly={readOnly}
          onChange={(e) => setEffects(e.target.value)}
        />
      </label>
      {entry.effects === undefined && effects === null ? (
        <p className="m-0 text-[13px] text-[#9fb0ab]">No effects: the card shows its text and is used out of combat.</p>
      ) : null}
      {readOnly ? null : (
        <BrandButton
          variant="confirm"
          size="sm"
          className="self-start"
          disabled={busy || effects === null || effects.trim() === ""}
          onClick={() => effects !== null && void saveEffects(effects)}
        >
          Save effects
        </BrandButton>
      )}
      <Versions campaignId={campaignId} entry={entry} readOnly={readOnly} />
    </section>
  );
}

/** Which characters hold the card (under its own id, or its original's while it replaces it). */
function Holders({ campaignId, entryId }: { campaignId: Id<"campaigns">; entryId: Id<"homebrewCards"> }) {
  const holders = useQuery(api.homebrewCards.holders, { campaignId, entryId });
  return (
    <p className="m-0 text-[14px] text-[#c9d2cf]" data-testid="homebrew-card-holders">
      {holders === undefined
        ? "Looking for characters who hold it…"
        : holders.length === 0
          ? "No character holds this card."
          : `Held by ${holders.map((h) => h.name).join(", ")}.`}
    </p>
  );
}

const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The last 10 versions; Restore brings one back as a new version (the current one is kept too). */
function Versions({ campaignId, entry, readOnly }: { campaignId: Id<"campaigns">; entry: Entry; readOnly: boolean }) {
  const revisions = useQuery(api.homebrewCards.revisions, { campaignId, entryId: entry._id });
  const restore = useWrite(api.homebrewCards.restoreVersion);
  return (
    <section className="flex flex-col gap-2" aria-labelledby="hb-versions-title">
      <h3 id="hb-versions-title" className="m-0 text-[16px] font-semibold text-parchment">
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
                Version {r.version} · {when(r.createdAt)} · {r.name}, level {r.level}, Recall {r.recallCost}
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
