"use client";

// The Homebrew page's features (plan homebrew HB12; Q1 a): copy an SRD class (Hope included), subclass, ancestry or
// community feature into the campaign, replacing the original there (every holder's sheet changes at once) or beside
// it, or make one from scratch; change its name, text and effects (HB11's forms with the `feature` root, loaded with
// next/dynamic); switch the mode; archive and restore; bring back one of the last 10 versions; see who holds it. A
// beside or new feature is given to characters from here or from their sheet (./grants.tsx). Each write names the
// version it was based on (HOMEBREW_CHANGED on a stale screen) and sends one field (rule 12).
//
// Unsaved edits are overrides over the live entry (never copied from it), so another GM's save shows at once.

import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReference } from "convex/server";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";
import { featureId as srdFeatureId } from "@/lib/domain/feature-effects/ids";
import type { BesideFeatureSource } from "@/lib/homebrew/ids";
import type { HomebrewFeatureSource, HomebrewMode } from "@/lib/homebrew/types";
import { CLASSES } from "@/lib/srd/classes";
import { ANCESTRIES, COMMUNITIES } from "@/lib/srd/heritage";
import { SUBCLASSES } from "@/lib/srd/subclasses";
import { useIntent } from "@/lib/use-intent";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BUILT_IN_FEATURES } from "./built-in";
import { GiveToParty } from "./grants";

type Entry = NonNullable<ReturnType<typeof useFeatureList>>["features"][number];

const MODE_LABEL: Record<HomebrewMode, string> = { replace: "Replaces the original", beside: "Beside the original" };
const MATCHES_SHOWN = 8;

export const SOURCE_LABEL: Record<HomebrewFeatureSource, string> = {
  hope: "Hope feature",
  class: "Class feature",
  subclass: "Subclass feature",
  ancestry: "Ancestry feature",
  community: "Community feature",
};
const NEW_SOURCES: readonly BesideFeatureSource[] = ["class", "subclass", "ancestry", "community"];

const panel = "flex flex-col gap-3 rounded-[14px] border border-white/10 bg-black/35 p-4 backdrop-blur-sm";
const field = "w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-[15px] text-[#e6ecea]";
const labelClass = "flex flex-col gap-1 text-[14px] text-[#c9d2cf]";

function EffectsLoading() {
  return (
    <p role="status" className="m-0 text-[14px] text-[#c9d2cf]">
      Loading the effect editor…
    </p>
  );
}

// The effect editor carries the descriptor and zod; it loads when a feature opens, never with the page.
const FeatureEffectsPanel = dynamic(() => import("./effects").then((m) => m.FeatureEffectsPanel), { loading: EffectsLoading });

/** One SRD feature a GM can copy. */
interface SrdFeature {
  id: string;
  name: string;
  source: HomebrewFeatureSource;
  /** "Bard", "Troubadour", "Simiah", … */
  of: string;
}

let srdList: readonly SrdFeature[] | undefined;

/** Every SRD feature homebrew covers (built on first use). */
function srdFeatures(): readonly SrdFeature[] {
  if (srdList !== undefined) return srdList;
  const out: SrdFeature[] = [];
  for (const c of CLASSES) {
    out.push({ id: srdFeatureId("hope", c.id), name: c.hopeFeature.name, source: "hope", of: c.name });
    for (const f of c.classFeatures) out.push({ id: srdFeatureId("class", c.id, f.name), name: f.name, source: "class", of: c.name });
  }
  for (const s of SUBCLASSES) {
    for (const f of [...s.foundation, ...s.specialization, ...s.mastery]) out.push({ id: srdFeatureId("subclass", s.id, f.name), name: f.name, source: "subclass", of: s.name });
  }
  for (const a of ANCESTRIES) for (const f of a.features) out.push({ id: srdFeatureId("ancestry", a.id, f.name), name: f.name, source: "ancestry", of: a.name });
  for (const c of COMMUNITIES) out.push({ id: srdFeatureId("community", c.id, c.feature.name), name: c.feature.name, source: "community", of: c.name });
  srdList = out.filter((f, i) => out.findIndex((g) => g.id === f.id) === i);
  return srdList;
}

const srdName = (id: string | undefined) => (id === undefined ? undefined : srdFeatures().find((f) => f.id === id));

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

function useFeatureList(campaignId: Id<"campaigns">) {
  return useQuery(api.homebrewFeatures.list, { campaignId });
}

/** Find an SRD feature by name (or by its class, subclass, ancestry or community) and copy it. */
export function CopyFeature({ campaignId, onCopied }: { campaignId: Id<"campaigns">; onCopied: (id: Id<"homebrewFeatures">) => void }) {
  const create = useIntent(api.homebrewFeatures.create);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<HomebrewMode>("replace");
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q === "" ? [] : srdFeatures().filter((f) => f.name.toLowerCase().includes(q) || f.of.toLowerCase().includes(q)).slice(0, MATCHES_SHOWN);
  }, [search]);

  async function copy(basedOn: string) {
    const made = await create.fire({ campaignId, basedOn, mode });
    if (made) {
      setSearch("");
      onCopied(made.entryId);
    }
  }

  return (
    <section className={panel} aria-labelledby="hb-fcopy-title">
      <h2 id="hb-fcopy-title" className="m-0 text-[18px] font-semibold text-parchment">
        Copy a feature
      </h2>
      <label className={labelClass}>
        Find a feature
        <input type="search" className={field} value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <div role="group" aria-label="The copy" className="flex flex-wrap gap-2">
        {(["replace", "beside"] as const).map((m) => (
          <BrandButton key={m} variant="neutral" size="sm" aria-pressed={mode === m} onClick={() => setMode(m)}>
            {m === "replace" ? "Replaces the original" : "Sits beside it"}
          </BrandButton>
        ))}
      </div>
      {mode === "beside" ? <p className="m-0 text-[13px] text-[#9fb0ab]">A Hope feature can only be replaced. A copy beside the book is given to characters by hand.</p> : null}
      {matches.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Matching features">
          {matches.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2 text-[15px]">
              <span>
                {f.name}{" "}
                <span className="text-[12px] text-[#9fb0ab]">
                  {SOURCE_LABEL[f.source]} · {f.of}
                </span>
              </span>
              <BrandButton
                variant="confirm"
                size="sm"
                disabled={create.pending || (mode === "beside" && f.source === "hope")}
                aria-label={`Copy ${f.name} (${f.of})`}
                onClick={() => void copy(f.id)}
              >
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

/** A feature from scratch: its kind, name and text. It sits beside the book and is given to characters by hand. */
export function NewFeature({ campaignId, onCreated }: { campaignId: Id<"campaigns">; onCreated: (id: Id<"homebrewFeatures">) => void }) {
  const create = useIntent(api.homebrewFeatures.createNew);
  const [source, setSource] = useState<BesideFeatureSource>("class");
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const complete = name.trim() !== "" && text.trim() !== "";

  async function make() {
    const made = await create.fire({ campaignId, source, name, text });
    if (made) {
      setName("");
      setText("");
      onCreated(made.entryId);
    }
  }

  return (
    <section className={panel} aria-labelledby="hb-fnew-title">
      <h2 id="hb-fnew-title" className="m-0 text-[18px] font-semibold text-parchment">
        New feature
      </h2>
      <p className="m-0 text-[14px] text-[#c9d2cf]">A new feature sits beside the book&apos;s. Give it to characters once it is made. Without effects it shows its text.</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <label className={labelClass}>
          Kind
          <select className={field} value={source} onChange={(e) => setSource(e.target.value as BesideFeatureSource)}>
            {NEW_SOURCES.map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          Name
          <input className={field} value={name} required onChange={(e) => setName(e.target.value)} />
        </label>
        <label className={labelClass}>
          Text
          <textarea className={field} rows={4} value={text} required onChange={(e) => setText(e.target.value)} />
        </label>
        <BrandButton type="submit" variant="confirm" size="sm" className="self-start" disabled={!complete || create.pending}>
          Create feature
        </BrandButton>
      </form>
      <Alert message={create.error} />
    </section>
  );
}

/** One feature's editor: finds the entry in the GM's feature list (live) and shows it. */
export function FeatureEditor({ campaignId, entryId, readOnly }: { campaignId: Id<"campaigns">; entryId: Id<"homebrewFeatures">; readOnly: boolean }) {
  const data = useFeatureList(campaignId);
  if (data === undefined) {
    return (
      <p role="status" className="m-0 text-[#c9d2cf]">
        Loading the feature…
      </p>
    );
  }
  const entry = data.features.find((f) => f._id === entryId);
  if (entry === undefined) return <p className="m-0 text-[#c9d2cf]">This feature is no longer in the campaign.</p>;
  return <Editor campaignId={campaignId} entry={entry} readOnly={readOnly} />;
}

/** The editor. `name` / `text` are overrides over the live entry (null = not edited), cleared once saved. */
function Editor({ campaignId, entry, readOnly }: { campaignId: Id<"campaigns">; entry: Entry; readOnly: boolean }) {
  const update = useWrite(api.homebrewFeatures.update);
  const setMode = useWrite(api.homebrewFeatures.setMode);
  const archive = useWrite(api.homebrewFeatures.archive);
  const restore = useWrite(api.homebrewFeatures.restore);
  const [name, setName] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const archived = entry.archivedAt !== undefined;
  const original = srdName(entry.basedOn);
  const builtIn = entry.basedOn === undefined ? undefined : BUILT_IN_FEATURES.get(entry.basedOn);
  const base = { campaignId, entryId: entry._id, version: entry.version };
  const busy = update.pending || setMode.pending || archive.pending || restore.pending;
  const error = update.error ?? setMode.error ?? archive.error ?? restore.error;
  const modes = entry.basedOn === undefined ? [] : entry.source === "hope" ? (["replace"] as const) : (["replace", "beside"] as const);

  async function save(fieldName: "name" | "text", value: string, clear: () => void) {
    if ((await update.fire({ ...base, change: { field: fieldName, value } })) !== null) clear();
  }

  async function saveEffects(value: string): Promise<boolean> {
    return (await update.fire({ ...base, change: { field: "effects", value } })) !== null;
  }

  return (
    <section className={panel} aria-labelledby="hb-fedit-title" data-testid="homebrew-feature-editor">
      <h2 id="hb-fedit-title" className="m-0 text-[20px] font-semibold text-parchment">
        {entry.name}
      </h2>
      <p className="m-0 text-[14px] text-[#c9d2cf]">
        {SOURCE_LABEL[entry.source]} ·{" "}
        {archived ? "Archived: characters who were given it keep it." : entry.basedOn === undefined ? "New feature, beside the book" : MODE_LABEL[entry.mode]}
        {original ? ` (${original.name}, ${original.of})` : ""} · Version {entry.version}
      </p>
      {builtIn !== undefined ? <p className="m-0 text-[14px] text-[#e8c987]">Runs on built-in code: {builtIn}.</p> : null}
      {readOnly ? null : (
        <div className="flex flex-wrap gap-2">
          {modes.map((m) => (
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
      {entry.mode === "beside" && entry.featureId !== null && !archived && !readOnly ? <GiveToParty campaignId={campaignId} featureId={entry.featureId} name={entry.name} /> : null}
      <label className={labelClass}>
        Feature name
        <input className={field} value={name ?? entry.name} readOnly={readOnly} onChange={(e) => setName(e.target.value)} />
      </label>
      {readOnly ? null : (
        <BrandButton
          variant="confirm"
          size="sm"
          className="self-start"
          disabled={busy || name === null || name === entry.name}
          onClick={() => name !== null && void save("name", name, () => setName(null))}
        >
          Save name
        </BrandButton>
      )}
      <label className={labelClass}>
        Feature text
        <textarea className={field} rows={6} value={text ?? entry.text} readOnly={readOnly} onChange={(e) => setText(e.target.value)} />
      </label>
      {readOnly ? null : (
        <BrandButton
          variant="confirm"
          size="sm"
          className="self-start"
          disabled={busy || text === null || text === entry.text}
          onClick={() => text !== null && void save("text", text, () => setText(null))}
        >
          Save text
        </BrandButton>
      )}
      {entry.effects === undefined ? <p className="m-0 text-[13px] text-[#9fb0ab]">No effects: the feature shows its text and runs nothing.</p> : null}
      <FeatureEffectsPanel
        text={entry.effects}
        featureId={entry.basedOn ?? entry.featureId ?? ""}
        builtIn={builtIn}
        replacing={entry.mode === "replace" && !archived}
        readOnly={readOnly}
        busy={busy}
        onSave={saveEffects}
      />
      <Versions campaignId={campaignId} entry={entry} readOnly={readOnly} />
    </section>
  );
}

/** Who holds the feature: the characters it was given, and the holders of the original while it replaces it. */
function Holders({ campaignId, entryId }: { campaignId: Id<"campaigns">; entryId: Id<"homebrewFeatures"> }) {
  const holders = useQuery(api.homebrewFeatures.holders, { campaignId, entryId });
  return (
    <p className="m-0 text-[14px] text-[#c9d2cf]" data-testid="homebrew-feature-holders">
      {holders === undefined
        ? "Looking for characters who hold it…"
        : holders.length === 0
          ? "No character holds this feature."
          : `Held by ${holders.map((h) => `${h.name}${h.given ? " (given)" : ""}`).join(", ")}.`}
    </p>
  );
}

const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The last 10 versions; Restore brings one back as a new version (the current one is kept too). */
function Versions({ campaignId, entry, readOnly }: { campaignId: Id<"campaigns">; entry: Entry; readOnly: boolean }) {
  const revisions = useQuery(api.homebrewFeatures.revisions, { campaignId, entryId: entry._id });
  const restore = useWrite(api.homebrewFeatures.restoreVersion);
  return (
    <section className="flex flex-col gap-2" aria-labelledby="hb-fversions-title">
      <h3 id="hb-fversions-title" className="m-0 text-[16px] font-semibold text-parchment">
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
                Version {r.version} · {when(r.createdAt)} · {r.name}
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
