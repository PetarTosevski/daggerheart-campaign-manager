"use client";

// Journey to Horizon, GM: the sanctuary and settlement-name dice tables (HF pp.174-175; dcm-bxp.17 Q8), in a marker's
// editor. The sanctuary roll lands in the marker's notes; a rolled name is applied on the GM's click.
import { useState } from "react";

import { api } from "../../../../../../convex/_generated/api";
import type { Id } from "../../../../../../convex/_generated/dataModel";
import { BrandButton } from "@/components/brand/buttons";
import { useIntent } from "@/lib/use-intent";
import { SANCTUARY_TYPE, type MapToken } from "@/lib/world/map-state";

import type { MapActions } from "./map-actions";

const d100 = (n: number) => (n === 100 ? "00" : String(n).padStart(2, "0"));

export function SanctuaryTools({ campaignId, token, actions }: { campaignId: Id<"campaigns">; token: MapToken; actions: MapActions }) {
  const sanctuary = useIntent(api.trackers.horizon.generateSanctuary);
  const name = useIntent(api.trackers.horizon.rollSettlementName);
  const [rolled, setRolled] = useState<{ rolls: number[]; elements: string[][]; names: string[] } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const error = sanctuary.error ?? name.error;

  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-dashed border-[#33444a] p-2.5" data-testid="sanctuary-tools">
      <span className="text-[12px] tracking-[0.1em] text-[#9fb2b6] uppercase">Dice tables (HF 174–175)</span>
      <div className="flex flex-wrap gap-2">
        <BrandButton
          variant="neutral"
          size="sm"
          disabled={name.pending}
          onClick={async () => {
            const r = await name.fire({ campaignId });
            if (r) setRolled(r);
          }}
        >
          Roll a name (d100 × 2)
        </BrandButton>
        {token.type === SANCTUARY_TYPE ? (
          <BrandButton
            variant="neutral"
            size="sm"
            disabled={sanctuary.pending}
            onClick={async () => {
              const r = await sanctuary.fire({ campaignId, tokenId: token.id });
              if (r) setNotice("Sanctuary rolled: the results are in the notes.");
            }}
          >
            Roll this sanctuary
          </BrandButton>
        ) : null}
      </div>
      {rolled ? (
        <div className="flex flex-col gap-1.5 text-[12px] text-[#c8d3d0]" data-testid="name-roll">
          <span>
            {d100(rolled.rolls[0]!)}: {rolled.elements[0]!.join(", ")} · {d100(rolled.rolls[1]!)}: {rolled.elements[1]!.join(", ")}
          </span>
          <div className="flex flex-wrap gap-2">
            {[...new Set(rolled.names)].map((n) => (
              <BrandButton
                key={n}
                variant="confirm"
                size="sm"
                onClick={async () => {
                  await actions.updateToken(token.id, { name: n });
                  setRolled(null);
                }}
              >
                Name it {n}
              </BrandButton>
            ))}
          </div>
        </div>
      ) : null}
      <p role="status" className="m-0 text-[13px] text-[#f3dfb0] empty:hidden">
        {notice}
      </p>
      <p aria-live="polite" className="m-0 text-[13px] text-danger empty:hidden">
        {error}
      </p>
    </div>
  );
}
