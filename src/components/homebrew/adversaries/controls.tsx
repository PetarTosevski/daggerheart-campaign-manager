"use client";

// What the GM does with a whole homebrew adversary (plan homebrew HB16): set it to replace its original in the campaign
// or beside it, archive and restore it, and turn a block made before homebrew into a homebrew one. Each write names the
// version it was based on (HOMEBREW_CHANGED from a stale screen). Shown on the Adversaries tab's custom stat block (`ink`)
// and in the Homebrew library.

import { useMutation } from "convex/react";
import { useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";
import type { HomebrewMode } from "@/lib/homebrew/types";
import { ADVERSARY_INDEX } from "@/lib/srd/adversary-index";

import { api } from "../../../../convex/_generated/api";
import type { CampaignBlock } from "./use-campaign-adversaries";

const originalName = (basedOn: string) => ADVERSARY_INDEX.find((a) => a.id === basedOn)?.name ?? "its original";

/** "Homebrew, replaces Bear in this campaign", "Homebrew, beside Bear", "Homebrew, archived"; null for a block made before homebrew. */
function homebrewLine(row: Pick<CampaignBlock, "mode" | "basedOn" | "archivedAt">): string | null {
  if (row.mode === undefined) return null;
  if (row.archivedAt !== undefined) return "Homebrew, archived: encounters that have it keep it";
  if (row.basedOn === undefined) return "Homebrew, beside the book";
  return row.mode === "replace" ? `Homebrew, replaces ${originalName(row.basedOn)} in this campaign` : `Homebrew, beside ${originalName(row.basedOn)}`;
}

/** `on`: the campaign's homebrew switch; off, only the line shows (the server refuses the writes). */
export function HomebrewControls({ row, on, ink = false }: { row: CampaignBlock; on: boolean; ink?: boolean }) {
  const setMode = useMutation(api.customAdversaries.setMode);
  const archive = useMutation(api.customAdversaries.archive);
  const restore = useMutation(api.customAdversaries.restore);
  const makeHomebrew = useMutation(api.customAdversaries.makeHomebrew);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const target = { campaignId: row.campaignId, customId: row._id };
  const based = { ...target, version: row.version ?? 1 };

  async function run(write: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await write();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const line = homebrewLine(row);
  const size = ink ? undefined : "sm";
  if (line === null && !on) return null;
  return (
    <div className="flex basis-full flex-col gap-2" role="group" aria-label={`Homebrew: ${row.name}`}>
      {/* On parchment in the stat block's ink, on glass in the page's. */}
      <p className={ink ? "adc-orig" : "m-0 text-[14px] text-[#c9d2cf]"}>{line ?? "Made before homebrew: it runs no effects and cannot replace its original."}</p>
      {!on ? null : row.mode === undefined ? (
        <div className="flex flex-wrap gap-2">
          <BrandButton variant="neutral" size={size} ink={ink} disabled={busy} onClick={() => void run(() => makeHomebrew(target))}>
            Make it homebrew
          </BrandButton>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {row.basedOn === undefined || row.archivedAt !== undefined
            ? null
            : (["replace", "beside"] as const satisfies readonly HomebrewMode[]).map((mode) => (
                <BrandButton
                  key={mode}
                  variant="neutral"
                  size={size}
                  ink={ink}
                  aria-pressed={row.mode === mode}
                  disabled={busy || row.mode === mode}
                  onClick={() => void run(() => setMode({ ...based, mode }))}
                >
                  {mode === "replace" ? "Replace the original" : "Sit beside it"}
                </BrandButton>
              ))}
          {row.archivedAt === undefined ? (
            <BrandButton variant="danger" size={size} ink={ink} disabled={busy} onClick={() => void run(() => archive(based))}>
              Archive
            </BrandButton>
          ) : (
            <BrandButton variant="neutral" size={size} ink={ink} disabled={busy} onClick={() => void run(() => restore(based))}>
              Restore
            </BrandButton>
          )}
        </div>
      )}
      {error ? (
        <p role="alert" className={ink ? "adx-error" : "m-0 text-[14px] text-[#f0a8a0]"}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
