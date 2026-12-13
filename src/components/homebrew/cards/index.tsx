"use client";

// The Homebrew page's domain cards (plan homebrew HB3, the slice): copy an SRD card into the campaign, replacing the
// original there or beside it; change its printed text and its effects (JSON text, checked on the server by HB2's
// validator; the full effect editor is HB11); switch the mode; archive and restore. Each write names the version it was
// based on, so a stale screen gets HOMEBREW_CHANGED instead of overwriting someone else's edit. The library with every
// type, search and versions is HB6.

import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReference } from "convex/server";
import { useMemo, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";
import { DOMAIN_CARDS } from "@/lib/srd/domain-cards";
import type { HomebrewMode } from "@/lib/homebrew/types";
import { useIntent } from "@/lib/use-intent";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";

type Entry = Omit<Doc<"homebrewCards">, "campaignId">;

const MODE_LABEL: Record<HomebrewMode, string> = { replace: "Replaces the original", beside: "Beside the original" };
const MATCHES_SHOWN = 8;

const panel = "flex flex-col gap-3 rounded-[14px] border border-white/10 bg-black/35 p-4 backdrop-blur-sm";
const field = "w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-[15px] text-[#e6ecea]";

const nameOf = (id: string | undefined) => (id === undefined ? undefined : DOMAIN_CARDS.find((c) => c.id === id)?.name);

/** A GM write (not keyed: it names the version it was based on) with its error kept for an alert. */
function useWrite<M extends FunctionReference<"mutation">>(mutation: M) {
  const run = useMutation(mutation);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function fire(args: FunctionArgs<M>): Promise<boolean> {
    setError(null);
    setPending(true);
    try {
      await (run as unknown as (a: FunctionArgs<M>) => Promise<unknown>)(args);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setPending(false);
    }
  }
  return { fire, error, pending };
}

export function HomebrewCards({ campaignId, readOnly }: { campaignId: Id<"campaigns">; readOnly: boolean }) {
  const data = useQuery(api.homebrewCards.list, { campaignId });
  const [selected, setSelected] = useState<Id<"homebrewCards"> | null>(null);
  if (data === undefined) {
    return (
      <p role="status" className="m-0 text-[#c9d2cf]">
        Loading homebrew…
      </p>
    );
  }
  if (!data.enabled) return <p className="m-0 text-[16px] text-[#c9d2cf]">Homebrew is switched off for this campaign.</p>;
  const entry = data.cards.find((c) => c._id === selected);
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
      <div className="flex flex-col gap-6">
        {readOnly ? null : <CopyCard campaignId={campaignId} onCopied={setSelected} />}
        <section className={panel} aria-labelledby="hb-cards-title">
          <h2 id="hb-cards-title" className="m-0 text-[18px] font-semibold text-parchment">
            Domain cards
          </h2>
          {data.cards.length === 0 ? (
            <p className="m-0 text-[#c9d2cf]">No homebrew cards yet. Copy one to start.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Homebrew cards">
              {data.cards.map((c) => (
                <li key={c._id}>
                  <BrandButton variant="neutral" size="sm" className="w-full" aria-pressed={c._id === selected} onClick={() => setSelected(c._id)}>
                    {c.name}
                    <span className="text-[12px] opacity-80">
                      {" "}
                      · {c.archivedAt !== undefined ? "Archived" : MODE_LABEL[c.mode]}
                    </span>
                  </BrandButton>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {entry ? <CardEditor key={entry._id} campaignId={campaignId} entry={entry} readOnly={readOnly} /> : null}
    </div>
  );
}

/** Find an SRD card by name and copy it, replacing the original in this campaign or beside it. */
function CopyCard({ campaignId, onCopied }: { campaignId: Id<"campaigns">; onCopied: (id: Id<"homebrewCards">) => void }) {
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
      <label className="flex flex-col gap-1 text-[14px] text-[#c9d2cf]">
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
      {create.error ? (
        <p role="alert" className="m-0 text-[14px] text-[#f0a8a0]">
          {create.error}
        </p>
      ) : null}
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

/**
 * One card's editor. The drafts start from the entry when it is opened (keyed on the entry's id, never on its content);
 * a save sends one field with the version it was based on.
 */
function CardEditor({ campaignId, entry, readOnly }: { campaignId: Id<"campaigns">; entry: Entry; readOnly: boolean }) {
  const update = useWrite(api.homebrewCards.update);
  const setMode = useWrite(api.homebrewCards.setMode);
  const archive = useWrite(api.homebrewCards.archive);
  const restore = useWrite(api.homebrewCards.restore);
  const [text, setText] = useState(entry.text);
  const [effects, setEffects] = useState(pretty(entry.effects));
  const archived = entry.archivedAt !== undefined;
  const original = nameOf(entry.basedOn);
  const base = { campaignId, entryId: entry._id, version: entry.version };
  const busy = update.pending || setMode.pending || archive.pending || restore.pending;
  const error = update.error ?? setMode.error ?? archive.error ?? restore.error;

  return (
    <section className={panel} aria-labelledby="hb-edit-title" data-testid="homebrew-card-editor">
      <h2 id="hb-edit-title" className="m-0 text-[20px] font-semibold text-parchment">
        {entry.name}
      </h2>
      <p className="m-0 text-[14px] text-[#c9d2cf]">
        {archived ? "Archived: characters who hold it keep it." : MODE_LABEL[entry.mode]}
        {original ? ` (${original})` : ""} · Version {entry.version}
      </p>
      {readOnly ? null : (
        <div className="flex flex-wrap gap-2">
          {(["replace", "beside"] as const).map((m) => (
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
      <label className="flex flex-col gap-1 text-[14px] text-[#c9d2cf]">
        Card text
        <textarea className={field} rows={6} value={text} readOnly={readOnly} onChange={(e) => setText(e.target.value)} />
      </label>
      {readOnly ? null : (
        <BrandButton variant="confirm" size="sm" className="self-start" disabled={busy || text === entry.text} onClick={() => void update.fire({ ...base, change: { field: "text", value: text } })}>
          Save text
        </BrandButton>
      )}
      <label className="flex flex-col gap-1 text-[14px] text-[#c9d2cf]">
        Effects (JSON)
        <textarea className={`${field} font-mono text-[13px]`} rows={16} spellCheck={false} value={effects} readOnly={readOnly} onChange={(e) => setEffects(e.target.value)} />
      </label>
      {readOnly ? null : (
        <BrandButton variant="confirm" size="sm" className="self-start" disabled={busy || effects.trim() === ""} onClick={() => void update.fire({ ...base, change: { field: "effects", value: compact(effects) } })}>
          Save effects
        </BrandButton>
      )}
      {error ? (
        <p role="alert" className="m-0 text-[14px] text-[#f0a8a0]">
          {error}
        </p>
      ) : null}
    </section>
  );
}
