import { useQuery } from "convex/react";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { buildOverlay, NO_HOMEBREW, type HomebrewOverlay } from "../../../../../src/lib/homebrew/overlay";
import type { HomebrewAdversaryRow } from "../../../../../src/lib/homebrew/types";
import { api, type Id } from "../../convex";

import type { CustomAdversary } from "./types";

/**
 * The campaign's own stat blocks on the GM's Adversaries screen (plan homebrew HB19): one `customAdversaries.list` for
 * the catalogue, the custom list, the environments and the builder's picker. `homebrew.content` never holds adversaries
 * (they are the GM's), so the overlay their stat blocks resolve through is built from this GM-only list.
 */
type CampaignBlocks = { customs: readonly CustomAdversary[] | undefined; overlay: HomebrewOverlay };

const NO_BLOCKS: CampaignBlocks = { customs: undefined, overlay: NO_HOMEBREW };

/** null outside the Adversaries screen (the encounter route shows a tracker alone). */
const CampaignBlocksContext = createContext<CampaignBlocks | null>(null);

/** The overlay of the homebrew blocks among `customs`; a block made before homebrew (no mode) is not one. */
export function adversaryOverlay(customs: readonly CustomAdversary[] | undefined): HomebrewOverlay {
  const adversaries = (customs ?? []).flatMap((row): HomebrewAdversaryRow[] =>
    row.key === undefined || row.mode === undefined
      ? []
      : [{ ...row, key: row.key, mode: row.mode, schemaVersion: row.schemaVersion ?? 1, version: row.version ?? 1 }],
  );
  return adversaries.length === 0 ? NO_HOMEBREW : buildOverlay({ cards: [], features: [], items: [], adversaries });
}

export function CampaignBlocksProvider({ campaignId, children }: { campaignId: Id<"campaigns">; children: ReactNode }) {
  const customs = useQuery(api.customAdversaries.list, { campaignId });
  const value = useMemo(() => ({ customs, overlay: adversaryOverlay(customs) }), [customs]);
  return <CampaignBlocksContext.Provider value={value}>{children}</CampaignBlocksContext.Provider>;
}

export function useCampaignBlocks(): CampaignBlocks {
  return useContext(CampaignBlocksContext) ?? NO_BLOCKS;
}

/** The homebrew blocks' overlay: the screen's when it holds one, else read here once `needed`. */
export function useAdversaryOverlay(campaignId: Id<"campaigns">, needed: boolean): HomebrewOverlay {
  const shared = useContext(CampaignBlocksContext);
  const rows = useQuery(api.customAdversaries.list, shared === null && needed ? { campaignId } : "skip");
  const own = useMemo(() => adversaryOverlay(rows), [rows]);
  return shared?.overlay ?? own;
}

/** What a campaign's block is called beside its name (docs/glossary.md, "Homebrew"). */
export function customLabel(custom: Pick<CustomAdversary, "mode" | "archivedAt">): string {
  return `${custom.mode === undefined ? "Custom" : "Homebrew"}${custom.archivedAt === undefined ? "" : " · Archived"}`;
}
