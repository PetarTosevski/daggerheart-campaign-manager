"use client";

// Giving homebrew features (plan homebrew HB12; Q1 a): the GM gives a beside or new feature to chosen characters and
// takes it back. Each is a GM intent (`homebrewFeatures.give` / `take`, keyed per click) with one undoable feed row.
//
// - `GiveToParty`: on a feature's editor, every party member with Give / Take back.
// - `SheetHomebrewFeatures`: on a character's Class Features box, the features the GM gave (name and text as the
//   campaign has them, marked Homebrew), with Take back and a Give picker for the GM.
//
// Either way the GM may let it take the place of one feature the character has (HB12b; `give`'s `replaces`): the select
// offers what the server accepts (`replaceableFeatures`), and the feature it replaced is back once it is taken back.

import { useQuery } from "convex/react";
import { useId, useMemo, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { useHomebrewOverlay } from "@/components/homebrew/provider";
import { replaceableFeatures } from "@/lib/domain/feature-effects/owned";
import { homebrewFeatureId, isBesideFeatureSource } from "@/lib/homebrew/ids";
import type { HomebrewOverlay } from "@/lib/homebrew/overlay";
import { resolveFeature } from "@/lib/homebrew/resolve/feature";
import { useIntent } from "@/lib/use-intent";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { CharacterView } from "../../../../convex/characters";

type Sheet = CharacterView["sheet"];

const selectClass = "min-h-11 rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-[15px]";

function Alert({ message }: { message: string | null | undefined }) {
  return message ? (
    <p role="alert" className="m-0 text-[14px] text-[#f0a8a0]">
      {message}
    </p>
  ) : null;
}

/** The features of the sheet a given one can take the place of, by name (a view without a rank holds the foundation). */
function replaceableOn(sheet: Sheet, overlay: HomebrewOverlay): { id: string; name: string }[] {
  const full = { ...sheet, subclassRank: sheet.subclassRank ?? "foundation", effects: sheet.effects ?? [], classState: sheet.classState ?? {} };
  return replaceableFeatures(full, { overlay })
    .map((f) => ({ id: f.featureId, name: f.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The name of the feature `given` takes the place of on this sheet, or undefined. */
function replacedName(sheet: Sheet | undefined, given: string, overlay: HomebrewOverlay): string | undefined {
  const pair = sheet?.homebrewReplaces?.find((p) => p.given === given);
  return pair === undefined ? undefined : (resolveFeature(overlay, pair.replaced)?.name ?? "another feature");
}

/** Picks the feature a given one takes the place of ("" = none: it is added beside the others). */
function PlaceSelect({ label, options, value, onChange }: { label: string; options: readonly { id: string; name: string }[]; value: string; onChange: (id: string) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1 text-[14px]">
      <label htmlFor={id}>{label}</label>
      <select id={id} className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">No feature (add it)</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Give / take back one feature for each character of the party. */
export function GiveToParty({ campaignId, featureId, name }: { campaignId: Id<"campaigns">; featureId: string; name: string }) {
  const party = useQuery(api.charactersReads.listByCampaign, { campaignId });
  return (
    <section className="flex flex-col gap-2" aria-labelledby="hb-give-title">
      <h3 id="hb-give-title" className="m-0 text-[16px] font-semibold text-parchment">
        Give to characters
      </h3>
      {party === undefined ? (
        <p role="status" className="m-0 text-[14px] text-[#c9d2cf]">
          Loading the party…
        </p>
      ) : party.length === 0 ? (
        <p className="m-0 text-[14px] text-[#c9d2cf]">No characters yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0" aria-label="Characters">
          {party.map((c) => (
            <GiveRow key={c._id} campaignId={campaignId} characterId={c._id} sheet={c.sheet} featureId={featureId} name={name} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** One character: Take back while they have the feature, else what it takes the place of and Give. */
function GiveRow({ campaignId, characterId, sheet, featureId, name }: { campaignId: Id<"campaigns">; characterId: Id<"characters">; sheet: Sheet; featureId: string; name: string }) {
  const overlay = useHomebrewOverlay();
  const give = useIntent(api.homebrewFeatures.give);
  const take = useIntent(api.homebrewFeatures.take);
  const [place, setPlace] = useState("");
  const busy = give.pending || take.pending;
  const has = (sheet.homebrewFeatures ?? []).includes(featureId);
  const options = useMemo(() => (has ? [] : replaceableOn(sheet, overlay)), [has, sheet, overlay]);
  const replaces = options.some((o) => o.id === place) ? place : "";
  const instead = has ? replacedName(sheet, featureId, overlay) : undefined;
  return (
    <li className="flex flex-col gap-2 text-[15px]">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <span className="self-center">
          {sheet.name}
          {has ? <span className="text-[12px] text-[#9fb0ab]"> · has it{instead === undefined ? "" : `, in place of ${instead}`}</span> : null}
        </span>
        {has ? (
          <BrandButton variant="neutral" size="sm" disabled={busy} aria-label={`Take ${name} back from ${sheet.name}`} onClick={() => void take.fire({ campaignId, characterId, featureId })}>
            Take back
          </BrandButton>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <PlaceSelect label={`Takes the place of (${sheet.name})`} options={options} value={replaces} onChange={setPlace} />
            <BrandButton
              variant="confirm"
              size="sm"
              disabled={busy}
              aria-label={`Give ${name} to ${sheet.name}`}
              onClick={() =>
                void give.fire({ campaignId, characterId, featureId, ...(replaces === "" ? {} : { replaces }) }).then((done) => {
                  if (done !== undefined) setPlace("");
                })
              }
            >
              Give
            </BrandButton>
          </div>
        )}
      </div>
      <Alert message={give.error ?? take.error} />
    </li>
  );
}

/**
 * The homebrew features given to one character, as the campaign has them now (an edit shows at once), marked Homebrew.
 * The GM takes one back or gives another live beside / new feature of the campaign.
 */
export function SheetHomebrewFeatures({
  campaignId,
  characterId,
  given,
  isGm,
}: {
  campaignId: Id<"campaigns">;
  characterId: Id<"characters">;
  given: readonly string[];
  isGm: boolean;
}) {
  const overlay = useHomebrewOverlay();
  const give = useIntent(api.homebrewFeatures.give);
  const take = useIntent(api.homebrewFeatures.take);
  // The sheet page reads the same query: this adds no request.
  const sheet = useQuery(api.charactersReads.get, { characterId })?.sheet;
  const [pick, setPick] = useState("");
  const [place, setPlace] = useState("");
  const busy = give.pending || take.pending;
  const held = given.flatMap((id) => {
    const f = resolveFeature(overlay, id);
    return f ? [{ id, name: f.name, text: f.text, instead: replacedName(sheet, id, overlay) }] : [];
  });
  /** Live beside or new features the character was not given yet, by their own id. */
  const offered = useMemo(() => {
    const out = new Map<string, string>();
    for (const row of overlay.features.values()) {
      if (row.mode !== "beside" || row.archivedAt !== undefined || !isBesideFeatureSource(row.source)) continue;
      const id = homebrewFeatureId(row.source, row.key);
      if (!given.includes(id)) out.set(id, row.name);
    }
    return [...out].sort((a, b) => a[1].localeCompare(b[1]));
  }, [overlay, given]);
  const chosen = offered.some(([id]) => id === pick) ? pick : "";
  const places = useMemo(() => (isGm && sheet !== undefined ? replaceableOn(sheet, overlay) : []), [isGm, sheet, overlay]);
  const replaces = places.some((p) => p.id === place) ? place : "";

  if (held.length === 0 && (!isGm || offered.length === 0)) return null;
  return (
    <section className="flex flex-col gap-2" aria-label="Homebrew features" data-testid="sheet-homebrew-features">
      <h4 className="sh-lbl m-0">Homebrew features</h4>
      {held.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {held.map((f) => (
            <li key={f.id} className="flex flex-col gap-1" data-homebrew="true">
              <p className="cs-small m-0 whitespace-pre-line">
                <strong className="font-display text-[14px]">{f.name}</strong> <span className="text-[12px] opacity-80">· Homebrew{f.instead === undefined ? "" : ` · in place of ${f.instead}`}</span>
                {f.text ? `: ${f.text}` : ""}
              </p>
              {isGm ? (
                <BrandButton
                  variant="neutral"
                  size="sm"
                  className="self-start"
                  disabled={busy}
                  aria-label={`Take back ${f.name}`}
                  onClick={() => void take.fire({ campaignId, characterId, featureId: f.id })}
                >
                  Take back
                </BrandButton>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {isGm && offered.length > 0 ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[14px]">
            Give a homebrew feature
            <select className={selectClass} value={chosen} onChange={(e) => setPick(e.target.value)}>
              <option value="">Choose a feature</option>
              {offered.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <PlaceSelect label="Takes the place of" options={places} value={replaces} onChange={setPlace} />
          <BrandButton
            variant="confirm"
            size="sm"
            disabled={busy || chosen === ""}
            onClick={() =>
              void give.fire({ campaignId, characterId, featureId: chosen, ...(replaces === "" ? {} : { replaces }) }).then((done) => {
                if (done === undefined) return;
                setPick("");
                setPlace("");
              })
            }
          >
            Give
          </BrandButton>
        </div>
      ) : null}
      <Alert message={give.error ?? take.error} />
    </section>
  );
}
