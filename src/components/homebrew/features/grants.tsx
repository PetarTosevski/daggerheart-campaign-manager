"use client";

// Giving homebrew features (plan homebrew HB12; Q1 a): the GM gives a beside or new feature to chosen characters and
// takes it back. Each is a GM intent (`homebrewFeatures.give` / `take`, keyed per click) with one undoable feed row.
//
// - `GiveToParty`: on a feature's editor, every party member with Give / Take back.
// - `SheetHomebrewFeatures`: on a character's Class Features box, the features the GM gave (name and text as the
//   campaign has them, marked Homebrew), with Take back and a Give picker for the GM.
//
// Imports no SRD list beyond the feature resolver the sheet already carries.

import { useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { useHomebrewOverlay } from "@/components/homebrew/provider";
import { homebrewFeatureId, isBesideFeatureSource } from "@/lib/homebrew/ids";
import { resolveFeature } from "@/lib/homebrew/resolve/feature";
import { useIntent } from "@/lib/use-intent";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

function Alert({ message }: { message: string | null | undefined }) {
  return message ? (
    <p role="alert" className="m-0 text-[14px] text-[#f0a8a0]">
      {message}
    </p>
  ) : null;
}

/** Give / take back one feature for each character of the party. */
export function GiveToParty({ campaignId, featureId, name }: { campaignId: Id<"campaigns">; featureId: string; name: string }) {
  const party = useQuery(api.charactersReads.listByCampaign, { campaignId });
  const give = useIntent(api.homebrewFeatures.give);
  const take = useIntent(api.homebrewFeatures.take);
  const busy = give.pending || take.pending;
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
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Characters">
          {party.map((c) => {
            const has = (c.sheet.homebrewFeatures ?? []).includes(featureId);
            return (
              <li key={c._id} className="flex flex-wrap items-center justify-between gap-2 text-[15px]">
                <span>
                  {c.sheet.name}
                  {has ? <span className="text-[12px] text-[#9fb0ab]"> · has it</span> : null}
                </span>
                {has ? (
                  <BrandButton variant="neutral" size="sm" disabled={busy} aria-label={`Take ${name} back from ${c.sheet.name}`} onClick={() => void take.fire({ campaignId, characterId: c._id, featureId })}>
                    Take back
                  </BrandButton>
                ) : (
                  <BrandButton variant="confirm" size="sm" disabled={busy} aria-label={`Give ${name} to ${c.sheet.name}`} onClick={() => void give.fire({ campaignId, characterId: c._id, featureId })}>
                    Give
                  </BrandButton>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Alert message={give.error ?? take.error} />
    </section>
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
  const [pick, setPick] = useState("");
  const busy = give.pending || take.pending;
  const held = given.flatMap((id) => {
    const f = resolveFeature(overlay, id);
    return f ? [{ id, name: f.name, text: f.text }] : [];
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

  if (held.length === 0 && (!isGm || offered.length === 0)) return null;
  return (
    <section className="flex flex-col gap-2" aria-label="Homebrew features" data-testid="sheet-homebrew-features">
      <h4 className="sh-lbl m-0">Homebrew features</h4>
      {held.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {held.map((f) => (
            <li key={f.id} className="flex flex-col gap-1" data-homebrew="true">
              <p className="cs-small m-0 whitespace-pre-line">
                <strong className="font-display text-[14px]">{f.name}</strong> <span className="text-[12px] opacity-80">· Homebrew</span>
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
            <select className="min-h-11 rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-[15px]" value={chosen} onChange={(e) => setPick(e.target.value)}>
              <option value="">Choose a feature</option>
              {offered.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <BrandButton
            variant="confirm"
            size="sm"
            disabled={busy || chosen === ""}
            onClick={() =>
              void give.fire({ campaignId, characterId, featureId: chosen }).then((done) => {
                if (done !== undefined) setPick("");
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
