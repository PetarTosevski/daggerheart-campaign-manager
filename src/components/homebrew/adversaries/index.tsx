"use client";

// The Homebrew library's adversaries (plan homebrew HB16), in the shape of ../cards and ../items: copy an SRD adversary,
// make one from scratch, and one entry's editor (its stat block, replace / beside, archive, restore, Edit). The editing
// itself is the Adversaries tab's dialog (src/components/adversaries/custom), loaded on the click that opens it with an
// error and a retry, so the library's page never carries the SRD table. HB12b mounts these: docs/tasks/TASK-HB16.md.

// The stat block and the editor are drawn on the Adversaries page's `.adv-root` tokens.
import "@/app/(gm)/campaigns/[campaignId]/adversaries/adversaries.css";
import "@/components/adversaries/catalogue/catalogue.css";
import "@/components/adversaries/custom/custom.css";

import { useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { EditAdversary, statBlockOf } from "@/components/adversaries/custom";
import { useEditorOpener } from "@/components/adversaries/custom/editor-opener";
import { StatBlock } from "@/components/adversaries/catalogue/stat-block";
import { BrandButton } from "@/components/brand/buttons";
import { adversariesFor } from "@/lib/domain/adversaries";
import { ADVERSARY_INDEX } from "@/lib/srd/adversary-index";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { HomebrewControls } from "./controls";
import { useHomebrewOn } from "./use-campaign-adversaries";

const MATCHES_SHOWN = 8;
const panel = "flex flex-col gap-3 rounded-[14px] border border-white/10 bg-black/35 p-4 backdrop-blur-sm";
const field = "min-h-11 w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-[15px] text-[#e6ecea]";

/** Find an SRD adversary this campaign can use and copy it: the editor opens on the copy, with replace / beside. */
export function CopyAdversary({ campaignId, onCopied }: { campaignId: Id<"campaigns">; onCopied: (id: Id<"customAdversaries">) => void }) {
  const campaign = useQuery(api.campaigns.get, { campaignId });
  const [search, setSearch] = useState("");
  const { open, notice, editor } = useEditorOpener({
    campaignId,
    onSaved: (id) => {
      setSearch("");
      onCopied(id);
    },
  });
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q === "" || !campaign) return [];
    return adversariesFor(ADVERSARY_INDEX, { hopeAndFear: campaign.options.hopeAndFear, frameId: campaign.frameId })
      .filter((a) => a.name.toLowerCase().includes(q))
      .slice(0, MATCHES_SHOWN);
  }, [search, campaign]);

  return (
    <section className={panel} aria-labelledby="hb-adv-copy-title">
      <h2 id="hb-adv-copy-title" className="m-0 text-[18px] font-semibold text-parchment">
        Copy an adversary
      </h2>
      <label className="flex flex-col gap-1 text-[14px] text-[#c9d2cf]">
        Find an adversary
        <input type="search" className={field} value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      {matches.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Matching adversaries">
          {matches.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 text-[15px]">
              <span>
                {a.name}{" "}
                <span className="text-[12px] text-[#9fb0ab]">
                  Tier {a.tier} {a.type}
                </span>
              </span>
              <BrandButton
                variant="confirm"
                size="sm"
                aria-label={`Copy ${a.name}`}
                onClick={(event) =>
                  open(event, ({ ADVERSARIES, fromSrd }) => {
                    const def = ADVERSARIES.find((d) => d.id === a.id);
                    if (!def) return null;
                    const { basedOn, ...initial } = fromSrd(def);
                    return { mode: "new", initial, basedOn };
                  })
                }
              >
                Copy
              </BrandButton>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="adv-root contents">
        {notice}
        {editor}
      </div>
    </section>
  );
}

/** A new adversary from the improvised statistics by tier (CB p.208). */
export function NewAdversary({ campaignId, onCreated }: { campaignId: Id<"campaigns">; onCreated: (id: Id<"customAdversaries">) => void }) {
  const { open, notice, editor } = useEditorOpener({ campaignId, onSaved: onCreated });
  return (
    <section className={panel} aria-labelledby="hb-adv-new-title">
      <h2 id="hb-adv-new-title" className="m-0 text-[18px] font-semibold text-parchment">
        New adversary
      </h2>
      <p className="m-0 text-[14px] text-[#c9d2cf]">Starts from the improvised statistics by tier (Core Rulebook p. 208) and sits beside the book’s.</p>
      <BrandButton
        variant="confirm"
        size="sm"
        className="self-start"
        onClick={(event) => open(event, ({ blank }) => ({ mode: "new", initial: blank(1, "Standard"), blank: true }))}
      >
        Create adversary
      </BrandButton>
      <div className="adv-root contents">
        {notice}
        {editor}
      </div>
    </section>
  );
}

/** One homebrew adversary: its version, its mode and archive, and its stat block with Edit. `entryId` is `homebrew.library`'s. */
export function AdversaryEditor({ campaignId, entryId, readOnly }: { campaignId: Id<"campaigns">; entryId: string; readOnly: boolean }) {
  const rows = useQuery(api.customAdversaries.list, { campaignId });
  const on = useHomebrewOn(campaignId);
  if (rows === undefined) {
    return (
      <p role="status" className="m-0 text-[#c9d2cf]">
        Loading the adversary…
      </p>
    );
  }
  const row = rows.find((r) => r._id === entryId);
  if (row === undefined) return <p className="m-0 text-[#c9d2cf]">This adversary is no longer in the campaign.</p>;
  return (
    <section className={panel} aria-labelledby="hb-adv-edit-title" data-testid="homebrew-adversary-editor">
      <h2 id="hb-adv-edit-title" className="m-0 text-[20px] font-semibold text-parchment">
        {row.name}
      </h2>
      <p className="m-0 text-[14px] text-[#c9d2cf]">Version {row.version ?? 1}</p>
      <HomebrewControls row={row} on={on && !readOnly} />
      <div className="adv-root rounded-[6px]">
        <StatBlock adversary={statBlockOf(row)} actions={readOnly ? null : <EditAdversary row={row} />} />
      </div>
    </section>
  );
}
