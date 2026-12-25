"use client";

// The Homebrew page's library (plan homebrew HB6): every homebrew entry of the campaign by type (domain cards,
// features, items, adversaries) with a name search, from `homebrew.library`. Domain cards and
// items open their editors (../cards, ../items); features and adversaries are listed here and get theirs from their
// own tracers (HB12b, HB16). GM and co-GM only (the server refuses players); the owner's read-only view hides every write.

import { useQuery } from "convex/react";
import { useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { SlotBoundary } from "@/components/party/session/boundary";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CardEditor, CopyCard, MODE_LABEL, NewCard, field, panel } from "../cards";
import { CopyItem, ItemEditor, NewItem } from "../items";

export type LibraryType = "card" | "feature" | "item" | "adversary";

export const LIBRARY_TYPES: readonly { id: LibraryType; label: string; empty: string }[] = [
  { id: "card", label: "Domain cards", empty: "No homebrew cards yet. Copy one or make a new one to start." },
  { id: "feature", label: "Features", empty: "No homebrew features yet." },
  { id: "item", label: "Items", empty: "No homebrew items yet." },
  { id: "adversary", label: "Adversaries", empty: "No homebrew adversaries yet." },
];

/** The library, with an error boundary around its live reads (rule 11). */
export function HomebrewLibrary({ campaignId, readOnly }: { campaignId: Id<"campaigns">; readOnly: boolean }) {
  return (
    <SlotBoundary
      fallback={
        <p role="alert" className="m-0 text-[16px] text-[#f0a8a0]">
          Homebrew could not load. Reload the page to try again.
        </p>
      }
    >
      <Library campaignId={campaignId} readOnly={readOnly} />
    </SlotBoundary>
  );
}

function Library({ campaignId, readOnly }: { campaignId: Id<"campaigns">; readOnly: boolean }) {
  const data = useQuery(api.homebrew.library, { campaignId });
  const [type, setType] = useState<LibraryType>("card");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  if (data === undefined) {
    return (
      <p role="status" className="m-0 text-[#c9d2cf]">
        Loading homebrew…
      </p>
    );
  }
  if (!data.enabled) return <p className="m-0 text-[16px] text-[#c9d2cf]">Homebrew is switched off for this campaign.</p>;

  const q = search.trim().toLowerCase();
  const ofType = data.entries.filter((e) => e.type === type);
  const shown = ofType.filter((e) => q === "" || e.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  const current = LIBRARY_TYPES.find((t) => t.id === type)!;
  const openEntry = selected === null ? undefined : data.entries.find((e) => e.entryId === selected && e.type === type);
  const open = openEntry?.type === "card" ? (selected as Id<"homebrewCards">) : null;
  const openItem = openEntry?.type === "item" ? (selected as Id<"homebrewItems">) : null;
  const pick = (id: string) => setSelected(id);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
      <div className="flex flex-col gap-6">
        <div role="group" aria-label="Homebrew types" className="flex flex-wrap gap-2">
          {LIBRARY_TYPES.map((t) => {
            const count = data.entries.filter((e) => e.type === t.id).length;
            return (
              <BrandButton key={t.id} variant="neutral" size="sm" aria-pressed={type === t.id} onClick={() => setType(t.id)}>
                {t.label} ({count})
              </BrandButton>
            );
          })}
        </div>
        {type === "card" && !readOnly ? (
          <>
            <CopyCard campaignId={campaignId} onCopied={pick} />
            <NewCard campaignId={campaignId} onCreated={pick} />
          </>
        ) : null}
        {type === "item" && !readOnly ? (
          <>
            <CopyItem campaignId={campaignId} onCopied={pick} />
            <NewItem campaignId={campaignId} onCreated={pick} />
          </>
        ) : null}
        <section className={panel} aria-labelledby="hb-list-title">
          <h2 id="hb-list-title" className="m-0 text-[18px] font-semibold text-parchment">
            {current.label}
          </h2>
          <label className="flex flex-col gap-1 text-[14px] text-[#c9d2cf]">
            Search {current.label.toLowerCase()}
            <input type="search" className={field} value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          {ofType.length === 0 ? (
            <p className="m-0 text-[#c9d2cf]">{current.empty}</p>
          ) : shown.length === 0 ? (
            <p className="m-0 text-[#c9d2cf]">Nothing matches “{search.trim()}”.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label={`Homebrew ${current.label.toLowerCase()}`}>
              {shown.map((e) => {
                const status = e.archived ? "Archived" : e.basedOn === undefined ? "New" : MODE_LABEL[e.mode];
                return (
                  <li key={e.entryId}>
                    {type === "card" || type === "item" ? (
                      <BrandButton variant="neutral" size="sm" className="w-full" aria-pressed={e.entryId === (open ?? openItem)} onClick={() => pick(e.entryId)}>
                        {e.name}
                        <span className="text-[12px] opacity-80">
                          {" "}
                          · {e.detail} · {status}
                        </span>
                      </BrandButton>
                    ) : (
                      <p className="m-0 rounded-lg border border-white/10 px-3 py-2 text-[15px] text-[#e6ecea]">
                        {e.name}
                        <span className="text-[12px] text-[#9fb0ab]">
                          {" "}
                          · {e.detail} · {status}
                        </span>
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {type !== "card" && type !== "item" && ofType.length > 0 ? <p className="m-0 text-[13px] text-[#9fb0ab]">Editing {current.label.toLowerCase()} here comes in a later update.</p> : null}
        </section>
      </div>
      {open !== null ? <CardEditor key={open} campaignId={campaignId} entryId={open} readOnly={readOnly} /> : null}
      {openItem !== null ? <ItemEditor key={openItem} campaignId={campaignId} entryId={openItem} readOnly={readOnly} /> : null}
    </div>
  );
}
